import { effectScope, nextTick, ref, shallowRef } from "vue";
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { Instance } from "shared";

const mocks = vi.hoisted(() => ({
  rename: vi.fn(),
}));

vi.mock("@/queries/domains/useInstances", () => ({
  useRenameInstance: () => ({ mutateAsync: mocks.rename }),
}));

vi.mock("@/composables", () => ({
  useNotify: () => ({ success: vi.fn(), error: vi.fn() }),
}));

import { useLabelEditor } from "./useLabelEditor";

const makeInstance = (id: string, label?: string): Instance => ({
  id,
  ownerId: "owner-1",
  createdAt: 1,
  label,
  webhookIds: [],
  public: false,
  locked: false,
  routes: [],
  raw: "HTTP/1.1 200 OK\r\n\r\n",
});

describe("useLabelEditor", () => {
  beforeEach(() => {
    mocks.rename.mockReset();
  });

  test("does not carry an unsaved name over to another instance", async () => {
    const instance = ref(makeInstance("first", "First"));
    const scope = effectScope();
    const editor = scope.run(() =>
      useLabelEditor(instance, ref(true), shallowRef(null)),
    );
    if (editor === undefined) throw new Error("editor not created");

    editor.startEditingLabel();
    editor.editLabel.value = "Renamed first";
    instance.value = makeInstance("second", "Second");
    await nextTick();
    await editor.saveLabel();

    expect(editor.isEditingLabel.value).toBe(false);
    expect(mocks.rename).not.toHaveBeenCalled();
    scope.stop();
  });
});
