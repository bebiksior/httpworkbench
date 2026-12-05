import { effectScope, nextTick, ref } from "vue";
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { SmtpLogRender } from "./smtpLogRender";

const pending = new Map<
  string,
  { resolve: (render: SmtpLogRender) => void; reject: (error: Error) => void }
>();

vi.mock("./smtpLogRender", () => ({
  loadSmtpLogRender: (logId: string) =>
    new Promise<SmtpLogRender>((resolve, reject) => {
      pending.set(logId, { resolve, reject });
    }),
}));

import { useSmtpLogRender } from "./useSmtpLogRender";

const rendered = (subject: string): SmtpLogRender => ({
  to: [],
  attachments: [],
  subject,
});

const flush = async () => {
  await nextTick();
  await Promise.resolve();
};

describe("useSmtpLogRender", () => {
  beforeEach(() => {
    pending.clear();
  });

  const setup = () => {
    const logId = ref("log-1");
    const raw = ref("first");
    const isRendering = ref(true);
    const scope = effectScope();
    const state = scope.run(() => useSmtpLogRender(logId, raw, isRendering));
    if (state === undefined) {
      throw new Error("render state was not created");
    }
    return { logId, raw, isRendering, scope, state };
  };

  test("clears the previous message as soon as the log changes", async () => {
    const { logId, raw, scope, state } = setup();
    pending.get("log-1")?.resolve(rendered("first"));
    await flush();
    expect(state.render.value?.subject).toBe("first");
    state.allowRemote.value = true;

    logId.value = "log-2";
    raw.value = "second";
    await nextTick();
    expect(state.render.value).toBeUndefined();
    expect(state.allowRemote.value).toBe(false);

    pending.get("log-2")?.resolve(rendered("second"));
    await flush();
    expect(state.render.value?.subject).toBe("second");
    scope.stop();
  });

  test("ignores a render that finishes after the log changed", async () => {
    const { logId, scope, state } = setup();
    logId.value = "log-2";
    await nextTick();

    pending.get("log-1")?.resolve(rendered("stale"));
    await flush();
    expect(state.render.value).toBeUndefined();

    pending.get("log-2")?.resolve(rendered("current"));
    await flush();
    expect(state.render.value?.subject).toBe("current");
    scope.stop();
  });

  test("clears a failure when the log changes", async () => {
    const { logId, scope, state } = setup();
    pending.get("log-1")?.reject(new Error("bad"));
    await flush();
    expect(state.renderFailed.value).toBe(true);

    logId.value = "log-2";
    await nextTick();
    expect(state.renderFailed.value).toBe(false);
    scope.stop();
  });

  test("renders only while the HTML view is shown", async () => {
    const { isRendering, scope } = setup();
    expect(pending.size).toBe(1);
    isRendering.value = false;
    await nextTick();
    pending.clear();
    isRendering.value = true;
    await nextTick();
    expect([...pending.keys()]).toEqual(["log-1"]);
    scope.stop();
  });
});
