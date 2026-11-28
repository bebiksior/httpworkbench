import { useElementSize, useMediaQuery, useResizeObserver } from "@vueuse/core";
import {
  computed,
  ref,
  toValue,
  watch,
  type MaybeRefOrGetter,
  type ShallowRef,
} from "vue";
import { useRoute, useRouter } from "vue-router";
import { clampPage, fittingPageSize, parsePage } from "./pagination";

const MIN_SCROLLING_PAGE_SIZE = 5;

type Options<T> = {
  list: Readonly<ShallowRef<HTMLElement | null>>;
  cards: Readonly<ShallowRef<HTMLElement | null>>;
  // Pages keep a minimum size and this scrolls when they do not fit.
  scroller?: Readonly<ShallowRef<HTMLElement | null>>;
  items: MaybeRefOrGetter<T[]>;
  isReady: MaybeRefOrGetter<boolean>;
  resetOn: MaybeRefOrGetter<unknown>;
};

// Sizes pages to the cards that fit in the list.
export const usePagination = <T>({
  list,
  cards,
  scroller,
  items,
  isReady,
  resetOn,
}: Options<T>) => {
  const route = useRoute();
  const router = useRouter();
  const isDesktop = useMediaQuery("(min-width: 640px)");

  const { height: listHeight } = useElementSize(list);
  const cardHeight = ref(0);
  // Read from the list, not a ref on the first card: paging swaps that card out and would reset it.
  useResizeObserver(cards, () => {
    const height =
      cards.value?.firstElementChild?.getBoundingClientRect().height;
    if (height !== undefined && height > 0) cardHeight.value = height;
  });

  // Excludes the list's own height, which grows past the viewport on a minimum page.
  const scrollerSpace = ref(0);
  if (scroller !== undefined) {
    useResizeObserver([scroller, list], () => {
      if (scroller.value === null || list.value === null) return;
      scrollerSpace.value =
        scroller.value.clientHeight -
        scroller.value.scrollHeight +
        list.value.getBoundingClientRect().height;
    });
  }
  const space = computed(() =>
    scroller === undefined ? listHeight.value : scrollerSpace.value,
  );

  const size = computed(() =>
    fittingPageSize(
      space.value,
      cardHeight.value || (isDesktop.value ? 100 : 116),
      isDesktop.value ? 16 : 12,
      scroller === undefined ? 1 : MIN_SCROLLING_PAGE_SIZE,
    ),
  );
  const ready = computed(() => toValue(isReady) && space.value > 0);

  const total = computed(() => toValue(items).length);
  const pageCount = computed(() =>
    Math.max(1, Math.ceil(total.value / size.value)),
  );
  const page = computed(() =>
    clampPage(parsePage(route.query.page), pageCount.value),
  );
  const pageSlice = computed(() =>
    toValue(items).slice(
      (page.value - 1) * size.value,
      page.value * size.value,
    ),
  );
  const showPager = computed(() => toValue(isReady) && pageCount.value > 1);

  const rangeText = computed(() => {
    const from = total.value === 0 ? 0 : (page.value - 1) * size.value + 1;
    const to = Math.min(total.value, page.value * size.value);
    return `${from.toLocaleString()}–${to.toLocaleString()} of ${total.value.toLocaleString()}`;
  });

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
    [page, () => route.query.page, ready],
    ([current, raw, isPageReady]) => {
      if (isPageReady && raw !== pageParam(current)) {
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
