import { effectScope, nextTick, reactive, ref } from "vue";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const route = reactive({ query: {} as Record<string, string | undefined> });
const router = {
  push: vi.fn((location: { query: Record<string, string | undefined> }) => {
    route.query = location.query;
  }),
  replace: vi.fn((location: { query: Record<string, string | undefined> }) => {
    route.query = location.query;
  }),
};

vi.mock("vue-router", () => ({
  useRoute: () => route,
  useRouter: () => router,
}));

import { usePagination } from "./usePagination";

const numbers = (count: number) =>
  Array.from({ length: count }, (_, i) => i + 1);

let scope = effectScope();

const setup = (options: {
  items: number[];
  isReady?: boolean;
  pageSize?: number;
}) => {
  const items = ref(options.items);
  const isReady = ref(options.isReady ?? true);
  const search = ref("");
  const pagination = scope.run(() =>
    usePagination({
      items,
      isReady,
      resetOn: search,
      pageSize: options.pageSize,
    }),
  );
  if (pagination === undefined) throw new Error("scope stopped");
  return { items, isReady, search, ...pagination };
};

beforeEach(() => {
  route.query = {};
});

afterEach(() => {
  scope.stop();
  scope = effectScope();
  router.push.mockClear();
  router.replace.mockClear();
});

test("pages hold a fixed number of items", () => {
  route.query = { page: "2" };
  const { page, pageCount, pageSlice, rangeText, showPager } = setup({
    items: numbers(45),
  });

  expect(page.value).toBe(2);
  expect(pageCount.value).toBe(3);
  expect(pageSlice.value).toEqual(numbers(40).slice(20));
  expect(rangeText.value).toBe("21–40 of 45");
  expect(showPager.value).toBe(true);
});

test("a custom page size is respected", () => {
  const { pageCount, pageSlice } = setup({ items: numbers(12), pageSize: 5 });

  expect(pageCount.value).toBe(3);
  expect(pageSlice.value).toEqual([1, 2, 3, 4, 5]);
});

test("a single page hides the pager", () => {
  const { showPager, pageSlice } = setup({ items: numbers(20) });

  expect(showPager.value).toBe(false);
  expect(pageSlice.value).toEqual(numbers(20));
});

test("an out of range page is clamped once the list is ready", async () => {
  route.query = { page: "9" };
  const { page, isReady } = setup({ items: numbers(45), isReady: false });

  expect(page.value).toBe(3);
  expect(router.replace).not.toHaveBeenCalled();

  isReady.value = true;
  await nextTick();

  expect(router.replace).toHaveBeenCalledWith({ query: { page: "3" } });
});

test("going to a page pushes it and the first page drops the param", () => {
  const { goTo } = setup({ items: numbers(45) });

  goTo(2);
  expect(router.push).toHaveBeenLastCalledWith({ query: { page: "2" } });

  goTo(1);
  expect(router.push).toHaveBeenLastCalledWith({ query: { page: undefined } });

  router.push.mockClear();
  goTo(1);
  expect(router.push).not.toHaveBeenCalled();
});

test("changing the search returns to the first page", async () => {
  route.query = { page: "2", q: "x" };
  const { search } = setup({ items: numbers(45) });

  search.value = "acme";
  await nextTick();

  expect(router.replace).toHaveBeenLastCalledWith({
    query: { page: undefined, q: "x" },
  });
});
