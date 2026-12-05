import { computed, toValue, watch, type MaybeRefOrGetter } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  DEFAULT_PAGE_SIZE,
  clampPage,
  pageCountFor,
  pageRangeText,
  parsePage,
} from "./pagination";

export const usePagination = <T>({
  items,
  isReady,
  resetOn,
  pageSize = DEFAULT_PAGE_SIZE,
}: {
  items: MaybeRefOrGetter<T[]>;
  isReady: MaybeRefOrGetter<boolean>;
  resetOn: MaybeRefOrGetter<unknown>;
  pageSize?: number;
}) => {
  const route = useRoute();
  const router = useRouter();

  const total = computed(() => toValue(items).length);
  const pageCount = computed(() => pageCountFor(total.value, pageSize));
  const page = computed(() =>
    clampPage(parsePage(route.query.page), pageCount.value),
  );
  const pageSlice = computed(() =>
    toValue(items).slice((page.value - 1) * pageSize, page.value * pageSize),
  );
  const showPager = computed(() => toValue(isReady) && pageCount.value > 1);
  const rangeText = computed(() =>
    pageRangeText(page.value, pageSize, total.value),
  );

  const pageParam = (target: number) =>
    target === 1 ? undefined : String(target);
  const withPage = (target: number) => ({
    query: { ...route.query, page: pageParam(target) },
  });

  const goTo = (target: number) => {
    const next = clampPage(target, pageCount.value);
    if (next !== page.value) void router.push(withPage(next));
  };

  watch(
    [page, () => route.query.page, () => toValue(isReady)],
    ([current, raw, ready]) => {
      if (ready && raw !== pageParam(current)) {
        void router.replace(withPage(current));
      }
    },
    { immediate: true },
  );

  watch(
    () => toValue(resetOn),
    () => {
      if (route.query.page !== undefined) void router.replace(withPage(1));
    },
  );

  return {
    page,
    pageCount,
    pageSlice,
    rangeText,
    showPager,
    goTo,
  };
};
