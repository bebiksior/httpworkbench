import { createPinia, setActivePinia } from "pinia";
import type { Log } from "shared";
import { effectScope, nextTick, reactive, ref } from "vue";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const route = reactive<{ query: Record<string, string | string[]> }>({
  query: {},
});

vi.mock("vue-router", () => ({ useRoute: () => route }));

import { useLogsPanelControls } from "./useLogsPanelControls";

const entry = (id: string, raw: string): Log => ({
  id,
  instanceId: "instance-1",
  type: "http",
  timestamp: 1,
  address: "127.0.0.1",
  raw,
});

const setup = (logs: Log[] = []) => {
  const scope = effectScope();
  const controls = scope.run(() =>
    useLogsPanelControls(ref(logs), ref<Log[]>([]), vi.fn()),
  );
  if (controls === undefined) {
    throw new Error("controls were not created");
  }
  return { controls, scope };
};

describe("useLogsPanelControls", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setActivePinia(createPinia());
    route.query = {};
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("starts from the search in the route", () => {
    route.query = { search: "token" };
    const { controls, scope } = setup();
    expect(controls.searchQuery.value).toBe("token");
    scope.stop();
  });

  test("follows search changes made to the route", async () => {
    const { controls, scope } = setup();
    route.query = { search: "admin" };
    await nextTick();
    expect(controls.searchQuery.value).toBe("admin");

    route.query = { search: ["first", "second"] };
    await nextTick();
    expect(controls.searchQuery.value).toBe("first");

    route.query = {};
    await nextTick();
    expect(controls.searchQuery.value).toBe("");
    scope.stop();
  });

  test("describes and filters with the same debounced search", async () => {
    const { controls, scope } = setup([entry("a", "GET /Admin")]);
    controls.searchQuery.value = "  Missing ";
    await nextTick();
    expect(controls.debouncedSearchQuery.value).toBe("");
    expect(controls.filterDescription.value).toBe("No logs");
    expect(controls.filteredLogs.value).toHaveLength(1);

    vi.advanceTimersByTime(150);
    await nextTick();
    expect(controls.debouncedSearchQuery.value).toBe("Missing");
    expect(controls.filterDescription.value).toBe("No logs match “Missing”");
    expect(controls.filteredLogs.value).toEqual([]);

    controls.searchQuery.value = "ADMIN";
    await nextTick();
    vi.advanceTimersByTime(150);
    await nextTick();
    expect(controls.filteredLogs.value.map(({ id }) => id)).toEqual(["a"]);
    scope.stop();
  });

  test("names the selected log types when describing an empty result", () => {
    const { controls, scope } = setup();
    controls.toggleType("smtp");
    expect(controls.filterDescription.value).toBe("No HTTP or DNS logs");
    controls.toggleType("http");
    controls.toggleType("dns");
    expect(controls.filterDescription.value).toBe("No log types are selected");
    scope.stop();
  });
});
