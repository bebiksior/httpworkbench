<script setup lang="ts">
import { useEventListener, useResizeObserver } from "@vueuse/core";
import { useVirtualizer } from "@tanstack/vue-virtual";
import Button from "primevue/button";
import type { Log } from "shared";
import { computed, nextTick, onBeforeUnmount, ref, toRefs, watch } from "vue";
import { InstanceLog } from "../InstanceLog";
import NoMatches from "./NoMatches.vue";
import { useLogArrivals } from "./useLogArrivals";
import { verticalWheelScroll } from "./wheelScroll";

const props = defineProps<{
  logs: Log[];
  filteredLogs: Log[];
  isLoading: boolean;
  resetKey: string;
  canShowResponse: (label: string) => boolean;
  pageScroller?: HTMLElement;
  newLogCount: number;
  hasOlderLogs: boolean;
  isLoadingOlder: boolean;
  hasActiveFilters: boolean;
  filterDescription: string;
}>();
const emit = defineEmits<{
  selectResponse: [label: string];
  loadOlder: [];
  clearFilters: [];
}>();
const isReading = defineModel<boolean>("isReading", { required: true });

const { logs, filteredLogs, resetKey, pageScroller } = toRefs(props);

const ownScroller = ref<HTMLElement>();
const listRef = ref<HTMLElement>();
const toElement = (el: unknown) => (el instanceof HTMLElement ? el : undefined);
const setOwnScroller = (el: unknown) => {
  ownScroller.value = toElement(el);
};
const setListRef = (el: unknown) => {
  listRef.value = toElement(el);
};
const scrollElement = computed(() => pageScroller.value ?? ownScroller.value);

const scrollMargin = ref(0);
const measureScrollMargin = () => {
  const page = pageScroller.value;
  if (page === undefined || listRef.value === undefined) {
    scrollMargin.value = 0;
    return;
  }
  scrollMargin.value = Math.round(
    listRef.value.getBoundingClientRect().top -
      page.getBoundingClientRect().top +
      page.scrollTop,
  );
};
useResizeObserver(
  () =>
    [...(pageScroller.value?.children ?? [])].filter(
      (child) => child instanceof HTMLElement,
    ),
  measureScrollMargin,
);
watch([pageScroller, listRef], measureScrollMargin, { flush: "post" });

const estimateLogSize = (index: number) => {
  switch (filteredLogs.value[index]?.type) {
    case "dns":
      return 220;
    case "smtp":
      return 340;
    default:
      return 480;
  }
};

const rowVirtualizer = useVirtualizer(
  computed(() => ({
    count: filteredLogs.value.length,
    getScrollElement: () => scrollElement.value ?? null,
    estimateSize: estimateLogSize,
    overscan: 4,
    scrollMargin: scrollMargin.value,
    getItemKey: (index: number) => filteredLogs.value[index]?.id ?? index,
  })),
);

const virtualRows = computed(() => rowVirtualizer.value.getVirtualItems());
const totalSize = computed(() => rowVirtualizer.value.getTotalSize());

const listTop = () => {
  const scroller = scrollElement.value;
  if (scroller === undefined || listRef.value === undefined) {
    return undefined;
  }
  return (
    listRef.value.getBoundingClientRect().top -
    scroller.getBoundingClientRect().top
  );
};

const { freshIds, isAwayFromTop, updatePosition } = useLogArrivals(
  logs,
  filteredLogs,
  listTop,
);
let releaseFrame: number | undefined;
const cancelRelease = () => {
  if (releaseFrame !== undefined) {
    cancelAnimationFrame(releaseFrame);
    releaseFrame = undefined;
  }
};
watch(isAwayFromTop, (away) => {
  cancelRelease();
  if (away) {
    isReading.value = true;
    return;
  }
  releaseFrame = requestAnimationFrame(() => {
    releaseFrame = undefined;
    isReading.value = isAwayFromTop.value;
  });
});
onBeforeUnmount(cancelRelease);

const scrollToNewest = () => {
  const scroller = scrollElement.value;
  const top = listTop();
  if (scroller !== undefined && top !== undefined && top < 0) {
    scroller.scrollTop += top;
  }
  updatePosition();
};

watch(resetKey, async () => {
  await nextTick();
  scrollToNewest();
});
useEventListener(scrollElement, "scroll", updatePosition, { passive: true });
watch(scrollElement, updatePosition, { immediate: true });

const measureRow = (el: unknown) => {
  if (el instanceof Element) {
    rowVirtualizer.value.measureElement(el);
  }
};

const redirectWheelToList = (event: WheelEvent) => {
  const target = event.target as HTMLElement | null;
  const editor = target?.closest(".cm-editor, .http-editor-preview");
  if (editor === null || editor === undefined) {
    return;
  }
  if (editor.classList.contains("cm-focused")) {
    return;
  }
  const scroller = scrollElement.value;
  if (scroller === undefined) {
    return;
  }
  const delta = verticalWheelScroll(event, scroller.clientHeight);
  if (delta === undefined) {
    return;
  }
  scroller.scrollTop += delta;
  event.preventDefault();
};

const blurFocusedLog = () => {
  const active = document.activeElement;
  if (
    active instanceof HTMLElement &&
    listRef.value?.contains(active) === true &&
    active.closest(".cm-editor") !== null
  ) {
    active.blur();
  }
};

const exitLogOnEscape = (event: KeyboardEvent) => {
  if (event.key === "Escape") {
    blurFocusedLog();
  }
};
</script>

<template>
  <!-- The virtualizer corrects the scroll position itself; browser anchoring would apply it twice. -->
  <div
    class="relative mt-4 flex flex-1 flex-col [overflow-anchor:none]"
    :class="{ 'min-h-0 overflow-hidden': pageScroller === undefined }"
    @wheel.capture="redirectWheelToList"
    @keydown="exitLogOnEscape"
  >
    <div class="sticky top-2 z-10 h-0">
      <Transition name="new-logs-pill">
        <button
          v-if="newLogCount > 0"
          type="button"
          class="absolute left-1/2 top-0 -translate-x-1/2 cursor-pointer whitespace-nowrap rounded-full bg-surface-900 px-3 py-1.5 text-xs font-medium text-surface-0 shadow-md transition-colors hover:bg-surface-700 dark:bg-surface-0 dark:text-surface-900 dark:hover:bg-surface-200"
          @click="scrollToNewest"
        >
          <i class="pi pi-arrow-up mr-1 text-[10px]" aria-hidden="true" />{{
            newLogCount
          }}
          new
        </button>
      </Transition>
    </div>

    <div
      v-if="!isLoading && logs.length === 0"
      class="flex flex-1 flex-col items-center justify-center py-10 text-center text-surface-700 dark:text-surface-400"
    >
      <i class="pi pi-inbox text-4xl mb-2 block" aria-hidden="true"></i>
      Waiting for requests...
    </div>

    <NoMatches
      v-else-if="!isLoading && filteredLogs.length === 0"
      :description="filterDescription"
      :loaded-count="logs.length"
      :has-older-logs="hasOlderLogs"
      :is-loading-older="isLoadingOlder"
      :has-active-filters="hasActiveFilters"
      @load-older="emit('loadOlder')"
      @clear-filters="emit('clearFilters')"
    />

    <div
      v-else-if="filteredLogs.length > 0"
      :ref="setOwnScroller"
      :class="{
        'min-h-0 flex-1 overflow-y-auto': pageScroller === undefined,
      }"
    >
      <div
        :ref="setListRef"
        class="relative w-full"
        :style="{ height: `${totalSize}px` }"
      >
        <div
          v-for="virtualRow in virtualRows"
          :key="String(virtualRow.key)"
          :ref="measureRow"
          :data-index="virtualRow.index"
          class="absolute left-0 top-0 w-full pb-4"
          :class="{
            'log-arrived': freshIds.has(
              filteredLogs[virtualRow.index]?.id ?? '',
            ),
          }"
          :style="{
            transform: `translateY(${virtualRow.start - scrollMargin}px)`,
          }"
        >
          <InstanceLog
            :log="filteredLogs[virtualRow.index]"
            :can-show-response="canShowResponse"
            @select-response="emit('selectResponse', $event)"
          />
        </div>
      </div>
      <div
        v-if="hasOlderLogs"
        class="flex flex-col items-center gap-2 pb-4 text-sm text-surface-600 dark:text-surface-400"
      >
        <span v-if="hasActiveFilters">
          {{ filteredLogs.length.toLocaleString() }} matching of
          {{ logs.length.toLocaleString() }} loaded events
        </span>
        <Button
          label="Load older"
          icon="pi pi-history"
          severity="secondary"
          outlined
          size="small"
          :loading="isLoadingOlder"
          @click="emit('loadOlder')"
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
.log-arrived > :deep(*) {
  animation:
    log-arrive 160ms ease-out,
    log-arrive-ring 1200ms ease-out;
}

@keyframes log-arrive {
  from {
    opacity: 0;
    transform: translateY(-6px);
  }
}

@keyframes log-arrive-ring {
  from {
    box-shadow: 0 0 0 1px var(--p-surface-400);
  }
  to {
    box-shadow: 0 0 0 1px transparent;
  }
}

.new-logs-pill-enter-active,
.new-logs-pill-leave-active {
  transition:
    opacity 120ms ease-out,
    transform 120ms ease-out;
}

.new-logs-pill-enter-from,
.new-logs-pill-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

@media (prefers-reduced-motion: reduce) {
  .log-arrived > :deep(*) {
    animation: none;
  }
}
</style>
