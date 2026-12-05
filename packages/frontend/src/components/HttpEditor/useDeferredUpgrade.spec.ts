import { nextTick, shallowRef } from "vue";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { mountComposable } from "@/test/mountComposable";
import { useDeferredUpgrade } from "./useDeferredUpgrade";

type Observe = (
  entries: { target: unknown; isIntersecting: boolean }[],
) => void;
type SelectionState = { isCollapsed: boolean; inside: boolean };
let observe: Observe | undefined;
let selection: SelectionState = { isCollapsed: true, inside: false };
const selectionListeners = new Set<() => void>();

const element = {} as HTMLElement;

const mount = () => {
  const upgrade = vi.fn();
  const { app, result: state } = mountComposable(() =>
    useDeferredUpgrade(shallowRef(element), upgrade),
  );
  return { app, upgrade, state };
};

const settle = () => {
  observe?.([{ target: element, isIntersecting: true }]);
  vi.advanceTimersByTime(150);
};

const changeSelection = async (next: SelectionState) => {
  selection = next;
  await nextTick();
  selectionListeners.forEach((listener) => listener());
  await nextTick();
};

describe("useDeferredUpgrade", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    selection = { isCollapsed: true, inside: false };
    selectionListeners.clear();
    vi.stubGlobal("window", {
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
    });
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: Observe) {
          observe = callback;
        }
        observe() {}
        unobserve() {}
      },
    );
    vi.stubGlobal("document", {
      getSelection: () => ({
        isCollapsed: selection.isCollapsed,
        containsNode: () => selection.inside,
      }),
      addEventListener: (type: string, listener: () => void) => {
        if (type === "selectionchange") selectionListeners.add(listener);
      },
      removeEventListener: (type: string, listener: () => void) => {
        if (type === "selectionchange") selectionListeners.delete(listener);
      },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  test("upgrades once the preview settles in view", () => {
    const { app, upgrade } = mount();
    settle();
    expect(upgrade).toHaveBeenCalledTimes(1);
    app.unmount();
  });

  test("waits for a selection inside the preview to end before upgrading", async () => {
    selection = { isCollapsed: false, inside: true };
    const { app, upgrade, state } = mount();
    settle();
    await nextTick();
    expect(upgrade).not.toHaveBeenCalled();
    expect(state.isWaitingForSelection.value).toBe(true);
    expect(selectionListeners.size).toBe(1);

    await changeSelection({ isCollapsed: false, inside: true });
    expect(upgrade).not.toHaveBeenCalled();

    await changeSelection({ isCollapsed: true, inside: false });
    expect(upgrade).toHaveBeenCalledTimes(1);
    expect(selectionListeners.size).toBe(0);
    app.unmount();
  });

  test("stops waiting when the preview leaves the view", async () => {
    selection = { isCollapsed: false, inside: true };
    const { app, upgrade } = mount();
    settle();
    await nextTick();
    observe?.([{ target: element, isIntersecting: false }]);
    await nextTick();

    await changeSelection({ isCollapsed: true, inside: false });
    expect(upgrade).not.toHaveBeenCalled();
    expect(selectionListeners.size).toBe(0);
    app.unmount();
  });

  test("removes the selection listener on unmount", async () => {
    selection = { isCollapsed: false, inside: true };
    const { app } = mount();
    settle();
    await nextTick();
    expect(selectionListeners.size).toBe(1);
    app.unmount();
    expect(selectionListeners.size).toBe(0);
  });
});
