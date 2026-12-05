import type { Instance } from "shared";
import { effectScope, ref } from "vue";
import { beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  deleteInstance: vi.fn(),
  push: vi.fn(),
  error: vi.fn(),
  confirm: vi.fn(),
}));

vi.mock("vue-router", () => ({ useRouter: () => ({ push: mocks.push }) }));

vi.mock("@/composables", () => ({
  useNotify: () => ({ success: vi.fn(), error: mocks.error }),
  useConfirmInline: () => mocks.confirm,
}));

vi.mock("@/queries/domains/useInstances", async () => {
  const { ref } = await import("vue");
  const mutation =
    (mutateAsync = vi.fn()) =>
    () => ({
      mutateAsync,
      isPending: ref(false),
    });
  return {
    useDeleteInstance: mutation(mocks.deleteInstance),
    useCloneInstance: mutation(),
    useClearLogs: mutation(),
    useExtendInstance: mutation(),
    useSetInstanceLocked: mutation(),
    useSetInstancePublic: mutation(),
  };
});

import { useInstanceActions } from "./useInstanceActions";

const makeInstance = (locked = false): Instance => ({
  id: "instance-1",
  ownerId: "owner-1",
  createdAt: 1,
  webhookIds: [],
  public: false,
  locked,
  routes: [],
  raw: "HTTP/1.1 200 OK\r\n\r\n",
});

const setup = (instance: Instance, canManage = true) => {
  const onDeleted = vi.fn();
  const scope = effectScope();
  const actions = scope.run(() =>
    useInstanceActions(ref(instance), ref(canManage), onDeleted),
  );
  if (actions === undefined) throw new Error("not created");
  return { actions, onDeleted, scope };
};

describe("useInstanceActions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("discards edits and leaves after deleting", async () => {
    const { actions, onDeleted, scope } = setup(makeInstance());
    actions.handleDelete(new Event("click"));
    const [, options] = mocks.confirm.mock.calls[0] ?? [];
    await options.accept();

    expect(mocks.deleteInstance).toHaveBeenCalledWith("instance-1");
    expect(onDeleted).toHaveBeenCalledTimes(1);
    expect(mocks.push).toHaveBeenCalledWith("/");
    scope.stop();
  });

  test("refuses to delete a locked instance", () => {
    const { actions, scope } = setup(makeInstance(true));
    actions.handleDelete(new Event("click"));

    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.error).toHaveBeenCalledWith("Instance is locked");
    scope.stop();
  });

  test("does nothing without permission to manage the instance", () => {
    const { actions, scope } = setup(makeInstance(), false);
    actions.handleDelete(new Event("click"));
    actions.handleClearLogs(new Event("click"));

    expect(mocks.confirm).not.toHaveBeenCalled();
    scope.stop();
  });
});
