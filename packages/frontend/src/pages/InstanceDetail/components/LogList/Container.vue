<script setup lang="ts">
import { useVirtualizer } from "@tanstack/vue-virtual";
import type { Log } from "shared";
import { computed, ref, toRefs } from "vue";
import { InstanceLog } from "../InstanceLog";
import { useLogArrivals } from "./useLogArrivals";

const props = defineProps<{
  logs: Log[];
  filteredLogs: Log[];
  isLoading: boolean;
  resetKey: string;
  canShowResponse: (label: string) => boolean;
}>();
const emit = defineEmits<{
  selectResponse: [label: string];
}>();

const { logs, filteredLogs, resetKey } = toRefs(props);

const scrollerRef = ref<HTMLElement | null>(null);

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
    getScrollElement: () => scrollerRef.value,
    estimateSize: estimateLogSize,
    overscan: 4,
    getItemKey: (index: number) => filteredLogs.value[index]?.id ?? index,
  })),
);

const virtualRows = computed(() => rowVirtualizer.value.getVirtualItems());
const totalSize = computed(() => rowVirtualizer.value.getTotalSize());

const { freshIds, unseenIds, onScroll, showNewest } = useLogArrivals(
  logs,
  filteredLogs,
  scrollerRef,
  (index) => {
    rowVirtualizer.value.getVirtualItems();
    return rowVirtualizer.value.measurementsCache[index]?.start;
  },
  resetKey,
);

const measureRow = (el: unknown) => {
  if (el instanceof Element) {
    rowVirtualizer.value.measureElement(el);
  }
};

const redirectWheelToList = (event: WheelEvent) => {
  const target = event.target as HTMLElement | null;
  const editor = target?.closest(".cm-editor");
  if (editor === null || editor === undefined) {
    return;
  }
  if (editor.classList.contains("cm-focused")) {
    return;
  }
  const scroller = scrollerRef.value;
  if (scroller === null) {
    return;
  }
  scroller.scrollTop +=
    event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
  event.preventDefault();
};

const blurFocusedLog = () => {
  const active = document.activeElement;
  if (
    active instanceof HTMLElement &&
    scrollerRef.value?.contains(active) === true &&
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
  <div
    class="relative mt-4 flex-1 min-h-0 overflow-hidden"
    @wheel.capture="redirectWheelToList"
    @keydown="exitLogOnEscape"
  >
    <div
      v-if="!isLoading && logs.length === 0"
      class="flex h-full flex-col items-center justify-center text-center text-surface-700 dark:text-surface-400"
    >
      <i class="pi pi-inbox text-4xl mb-2 block"></i>
      Waiting for requests...
    </div>

    <div
      v-else-if="!isLoading && filteredLogs.length === 0"
      class="flex h-full flex-col items-center justify-center text-center text-surface-700 dark:text-surface-400"
    >
      <i class="pi pi-search text-4xl mb-2 block"></i>
      No logs match the current search and filters.
    </div>

    <div
      v-else-if="filteredLogs.length > 0"
      ref="scrollerRef"
      class="h-full overflow-y-auto"
      @scroll.passive="onScroll"
    >
      <div class="relative w-full" :style="{ height: `${totalSize}px` }">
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
          :style="{ transform: `translateY(${virtualRow.start}px)` }"
        >
          <InstanceLog
            :log="filteredLogs[virtualRow.index]"
            :can-show-response="canShowResponse"
            @select-response="emit('selectResponse', $event)"
          />
        </div>
      </div>
    </div>
    <Transition name="new-logs-pill">
      <button
        v-if="unseenIds.length > 0"
        type="button"
        class="absolute left-1/2 top-2 z-10 -translate-x-1/2 cursor-pointer rounded-full bg-surface-900 px-3 py-1 text-xs font-medium text-surface-0 shadow-md transition-colors hover:bg-surface-700 dark:bg-surface-0 dark:text-surface-900 dark:hover:bg-surface-200"
        @click="showNewest"
      >
        <i class="pi pi-arrow-up mr-1 text-[10px]" />{{ unseenIds.length }}
        new
      </button>
    </Transition>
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
