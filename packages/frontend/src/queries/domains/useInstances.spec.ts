import { QueryClient, VueQueryPlugin } from "@tanstack/vue-query";
import { createPinia } from "pinia";
import { createRenderer, defineComponent } from "vue";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { InstanceSummary } from "shared";
import { instancesApi } from "@/api/domains/instances";
import { instanceListQueryKey } from "@/queries/keys";
import { loadGuestInstanceSummaries, useDeleteInstance } from "./useInstances";

describe("loadGuestInstanceSummaries", () => {
  test("loads more than 100 guest records in ordered batches", async () => {
    const records = Array.from({ length: 205 }, (_, index) => ({
      id: `instance-${index}`,
      token: String(index).padStart(64, "a").slice(-64),
      createdAt: index,
    }));
    const loadBatch = vi.fn(
      async ({ instances }: { instances: Array<{ id: string }> }) =>
        instances.map(({ id }, index): InstanceSummary => ({
          id,
          ownerId: "guest",
          createdAt: index,
          public: false,
          locked: false,
          logCount: 0,
        })),
    );

    const result = await loadGuestInstanceSummaries(records, loadBatch);

    expect(loadBatch).toHaveBeenCalledTimes(3);
    expect(
      loadBatch.mock.calls.map(([input]) => input.instances.length),
    ).toEqual([100, 100, 5]);
    expect(result.map(({ id }) => id)).toEqual(records.map(({ id }) => id));
  });
});

const renderer = createRenderer<Record<string, never>, Record<string, never>>({
  patchProp: () => undefined,
  insert: () => undefined,
  remove: () => undefined,
  createElement: () => ({}),
  createText: () => ({}),
  createComment: () => ({}),
  setText: () => undefined,
  setElementText: () => undefined,
  parentNode: () => null,
  nextSibling: () => null,
});

const summary = (id: string): InstanceSummary => ({
  id,
  ownerId: "owner",
  createdAt: 1,
  public: false,
  locked: false,
  logCount: 0,
});

const mountDelete = () => {
  const queryClient = new QueryClient();
  const listKey = instanceListQueryKey(false);
  queryClient.setQueryData(listKey, [summary("a"), summary("b")]);
  let mutation: ReturnType<typeof useDeleteInstance> | undefined;
  const app = renderer.createApp(
    defineComponent({
      setup() {
        mutation = useDeleteInstance();
        return () => null;
      },
    }),
  );
  app.use(createPinia());
  app.use(VueQueryPlugin, { queryClient });
  app.mount({});
  const ids = () =>
    queryClient
      .getQueryData<InstanceSummary[]>(listKey)
      ?.map((instance) => instance.id);
  return { app, ids, mutation: () => mutation };
};

describe("useDeleteInstance", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("removes the instance from the list before the request finishes", async () => {
    let finishDelete: (() => void) | undefined;
    vi.spyOn(instancesApi, "delete").mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finishDelete = resolve;
        }),
    );
    const { app, ids, mutation } = mountDelete();

    const pending = mutation()?.mutateAsync("a");
    await vi.waitFor(() => expect(finishDelete).toBeDefined());
    expect(ids()).toEqual(["b"]);

    finishDelete?.();
    await pending;
    app.unmount();
  });

  test("restores the list when the delete fails", async () => {
    vi.spyOn(instancesApi, "delete").mockRejectedValue(new Error("nope"));
    const { app, ids, mutation } = mountDelete();

    await expect(mutation()?.mutateAsync("a")).rejects.toThrow("nope");
    expect(ids()).toEqual(["a", "b"]);
    app.unmount();
  });
});
