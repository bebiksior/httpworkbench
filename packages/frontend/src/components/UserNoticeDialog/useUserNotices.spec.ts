import type { UserNotice } from "shared";
import { effectScope, nextTick, ref } from "vue";
import { afterEach, expect, test, vi } from "vitest";
import { userNoticesApi } from "@/api/domains/userNotices";

const notifyError = vi.hoisted(() => vi.fn());

vi.mock("@/composables", () => ({
  useNotify: () => ({ error: notifyError }),
}));

import { useUserNotices } from "./useUserNotices";

const notice = (id: string): UserNotice => ({
  id,
  userId: "user-1",
  kind: "instance_removed_noise",
  instanceId: `inst-${id}`,
  createdAt: 1,
});

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

let scope = effectScope();

afterEach(() => {
  scope.stop();
  scope = effectScope();
  vi.restoreAllMocks();
  notifyError.mockReset();
});

const start = (active = ref(true)) => {
  const result = scope.run(() => useUserNotices(active));
  if (result === undefined) throw new Error("scope stopped");
  return result;
};

test("pending notices open the dialog", async () => {
  vi.spyOn(userNoticesApi, "getPending").mockResolvedValue([notice("n1")]);

  const { visible, notices } = start();
  await flush();

  expect(visible.value).toBe(true);
  expect(notices.value).toEqual([notice("n1")]);
});

test("dismissing acknowledges only the notices that were shown", async () => {
  vi.spyOn(userNoticesApi, "getPending").mockResolvedValue([
    notice("n1"),
    notice("n2"),
  ]);
  const acknowledge = vi
    .spyOn(userNoticesApi, "acknowledge")
    .mockResolvedValue();

  const { visible, notices, dismiss } = start();
  await flush();
  await dismiss();

  expect(acknowledge).toHaveBeenCalledWith(["n1", "n2"]);
  expect(visible.value).toBe(false);
  expect(notices.value).toEqual([]);
});

test("dismissing with nothing shown does not call the server", async () => {
  vi.spyOn(userNoticesApi, "getPending").mockResolvedValue([]);
  const acknowledge = vi.spyOn(userNoticesApi, "acknowledge");

  const { dismiss } = start();
  await flush();
  await dismiss();

  expect(acknowledge).not.toHaveBeenCalled();
});

test("a failed dismissal keeps the dialog open for retry", async () => {
  vi.spyOn(userNoticesApi, "getPending").mockResolvedValue([notice("n1")]);
  const failure = new Error("offline");
  const acknowledge = vi
    .spyOn(userNoticesApi, "acknowledge")
    .mockRejectedValueOnce(failure)
    .mockResolvedValueOnce();

  const { visible, notices, dismiss } = start();
  await flush();

  await expect(dismiss()).resolves.toBeUndefined();
  expect(notifyError).toHaveBeenCalledWith(
    "Failed to dismiss notices",
    failure,
  );
  expect(visible.value).toBe(true);
  expect(notices.value).toEqual([notice("n1")]);

  await dismiss();
  expect(acknowledge).toHaveBeenCalledTimes(2);
  expect(visible.value).toBe(false);
  expect(notices.value).toEqual([]);
});

test("repeat dismiss clicks while pending are ignored", async () => {
  vi.spyOn(userNoticesApi, "getPending").mockResolvedValue([notice("n1")]);
  let resolveAck: () => void = () => undefined;
  const acknowledge = vi.spyOn(userNoticesApi, "acknowledge").mockReturnValue(
    new Promise<void>((resolve) => {
      resolveAck = resolve;
    }),
  );

  const { visible, notices, isDismissing, dismiss } = start();
  await flush();

  const first = dismiss();
  const second = dismiss();
  expect(isDismissing.value).toBe(true);
  expect(acknowledge).toHaveBeenCalledTimes(1);

  resolveAck();
  await Promise.all([first, second]);

  expect(isDismissing.value).toBe(false);
  expect(visible.value).toBe(false);
  expect(notices.value).toEqual([]);
});

test("more than 1,000 pending notices are acknowledged in bounded batches and retain failed remainder", async () => {
  const many = Array.from({ length: 1_005 }, (_, index) => notice(`n${index}`));
  vi.spyOn(userNoticesApi, "getPending").mockResolvedValue(many);
  const failure = new Error("temporary failure");
  const acknowledge = vi
    .spyOn(userNoticesApi, "acknowledge")
    .mockResolvedValueOnce()
    .mockRejectedValueOnce(failure)
    .mockResolvedValueOnce();

  const { visible, notices, dismiss } = start();
  await flush();

  await dismiss();
  expect(acknowledge).toHaveBeenCalledTimes(2);
  expect(acknowledge.mock.calls[0]?.[0]).toHaveLength(1_000);
  expect(acknowledge.mock.calls[1]?.[0]).toHaveLength(5);
  expect(notifyError).toHaveBeenCalledWith(
    "Failed to dismiss notices",
    failure,
  );
  expect(visible.value).toBe(true);
  expect(notices.value).toEqual(many.slice(1_000));

  await dismiss();
  expect(acknowledge).toHaveBeenCalledTimes(3);
  expect(acknowledge.mock.calls[2]?.[0]).toEqual(
    many.slice(1_000).map((item) => item.id),
  );
  expect(visible.value).toBe(false);
  expect(notices.value).toEqual([]);
});

test("signing out during dismissal ignores stale completion and errors", async () => {
  vi.spyOn(userNoticesApi, "getPending")
    .mockResolvedValueOnce([notice("n1")])
    .mockResolvedValueOnce([notice("n2")]);
  let rejectFirstAck: (err: Error) => void = () => undefined;
  vi.spyOn(userNoticesApi, "acknowledge").mockReturnValueOnce(
    new Promise<void>((_resolve, reject) => {
      rejectFirstAck = reject;
    }),
  );

  const active = ref(true);
  const { visible, notices, isDismissing, dismiss } = start(active);
  await flush();

  const firstDismiss = dismiss();
  active.value = false;
  await nextTick();
  active.value = true;
  await flush();

  rejectFirstAck(new Error("stale"));
  await firstDismiss;

  expect(notifyError).not.toHaveBeenCalled();
  expect(isDismissing.value).toBe(false);
  expect(visible.value).toBe(true);
  expect(notices.value).toEqual([notice("n2")]);
});

test("disposing the scope stops further acknowledgement batches", async () => {
  const many = Array.from({ length: 1_001 }, (_, index) => notice(`n${index}`));
  vi.spyOn(userNoticesApi, "getPending").mockResolvedValue(many);
  let resolveFirstBatch: () => void = () => undefined;
  const acknowledge = vi.spyOn(userNoticesApi, "acknowledge").mockReturnValue(
    new Promise<void>((resolve) => {
      resolveFirstBatch = resolve;
    }),
  );

  const { dismiss } = start();
  await flush();

  const pending = dismiss();
  scope.stop();
  resolveFirstBatch();
  await pending;

  expect(acknowledge).toHaveBeenCalledTimes(1);
});

test("a failed load keeps the dialog closed instead of rejecting", async () => {
  vi.spyOn(userNoticesApi, "getPending").mockRejectedValue(new Error("down"));

  const { visible, notices } = start();
  await flush();

  expect(visible.value).toBe(false);
  expect(notices.value).toEqual([]);
});

test("notices that load after signing out are not shown", async () => {
  let resolve: (list: UserNotice[]) => void = () => undefined;
  vi.spyOn(userNoticesApi, "getPending").mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  const active = ref(true);

  const { visible, notices } = start(active);
  active.value = false;
  await nextTick();
  resolve([notice("n1")]);
  await flush();

  expect(visible.value).toBe(false);
  expect(notices.value).toEqual([]);
});
