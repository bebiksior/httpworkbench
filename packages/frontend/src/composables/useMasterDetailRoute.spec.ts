import { effectScope, reactive, ref } from "vue";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const route = reactive({ query: {} as Record<string, unknown> });
const isWide = ref(false);
const router = {
  push: vi.fn(),
  replace: vi.fn(),
  back: vi.fn(),
  resolve: vi.fn((location: { query: Record<string, string> }) => ({
    fullPath: `/list?${new URLSearchParams(location.query).toString()}`,
  })),
  options: { history: { state: { back: undefined as string | undefined } } },
};

vi.mock("vue-router", () => ({
  useRoute: () => route,
  useRouter: () => router,
}));

vi.mock("@vueuse/core", () => ({ useMediaQuery: () => isWide }));

import { useMasterDetailRoute } from "./useMasterDetailRoute";

const queryFor = (id: string | undefined) =>
  id === undefined ? {} : { item: id };

const setup = () => {
  const result = effectScope().run(() =>
    useMasterDetailRoute("item", queryFor),
  );
  if (result === undefined) throw new Error("scope stopped");
  return result;
};

beforeEach(() => {
  route.query = {};
  isWide.value = false;
  router.options.history.state.back = undefined;
});

afterEach(() => {
  router.push.mockReset();
  router.replace.mockReset();
  router.back.mockReset();
});

describe("useMasterDetailRoute", () => {
  test("reads the selected id from the query", () => {
    const { requestedId } = setup();
    expect(requestedId.value).toBeUndefined();

    route.query = { item: "a" };
    expect(requestedId.value).toBe("a");

    route.query = { item: "" };
    expect(requestedId.value).toBeUndefined();

    route.query = { item: ["a", "b"] };
    expect(requestedId.value).toBeUndefined();
  });

  test("the two-pane layout always replaces the entry", () => {
    isWide.value = true;
    const { select } = setup();

    void select("a");
    route.query = { item: "a" };
    void select(undefined);

    expect(router.replace).toHaveBeenNthCalledWith(1, { query: { item: "a" } });
    expect(router.replace).toHaveBeenNthCalledWith(2, { query: {} });
    expect(router.push).not.toHaveBeenCalled();
  });

  test("opening an item from the stacked list adds a history entry", () => {
    const { select } = setup();

    void select("a");

    expect(router.push).toHaveBeenCalledWith({ query: { item: "a" } });
  });

  test("switching items on the stacked layout replaces the entry", () => {
    route.query = { item: "a" };
    const { select } = setup();

    void select("b");
    void select("a");

    expect(router.replace).toHaveBeenNthCalledWith(1, { query: { item: "b" } });
    expect(router.replace).toHaveBeenNthCalledWith(2, { query: { item: "a" } });
    expect(router.push).not.toHaveBeenCalled();
  });

  test("closing an item goes back when the list is the previous entry", () => {
    route.query = { item: "a" };
    router.options.history.state.back = "/list?";
    const { select } = setup();

    void select(undefined);

    expect(router.back).toHaveBeenCalledTimes(1);
    expect(router.replace).not.toHaveBeenCalled();
  });

  test("closing an item opened by link replaces it with the list", () => {
    route.query = { item: "a" };
    router.options.history.state.back = "/elsewhere";
    const { select } = setup();

    void select(undefined);

    expect(router.back).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledWith({ query: {} });
  });
});
