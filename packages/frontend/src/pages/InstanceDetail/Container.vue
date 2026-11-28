<script setup lang="ts">
import { useMediaQuery } from "@vueuse/core";
import { routeLabel } from "shared";
import { useCanEditResponses } from "@/composables";
import { computed, ref, useTemplateRef } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useInstanceDetailLogic } from "./useLogic";
import { useLogsPanelControls } from "./useLogsPanelControls";
import { useSidePanel } from "./useSidePanel";
import { InstanceData, InstanceDataLoading } from "./components/InstanceData";
import { LogList } from "./components/LogList";
import { LogsToolbar } from "./components/LogsToolbar";

const route = useRoute();
const router = useRouter();
const instanceId = computed(() => route.params.id as string);
const isReadingLogs = ref(false);
const {
  instance,
  isLoadingInstance,
  logs,
  heldLogs,
  showNotFound,
  hasOlderLogs,
  isLoadingOlder,
  loadOlderLogs,
} = useInstanceDetailLogic(instanceId, { isReading: isReadingLogs });
const {
  isHidden: isSidePanelHidden,
  isTransitioning: isSidePanelTransitioning,
  setHidden: setSidePanelHidden,
} = useSidePanel();
const {
  searchQuery,
  filteredLogs,
  newLogCount,
  eventsLabel,
  hasActiveFilters,
  filterDescription,
  clearFilters,
  isTypeSelected,
  toggleType,
  getFilterButtonClass,
} = useLogsPanelControls(logs, heldLogs, setSidePanelHidden);

// Side by side each panel scrolls; stacked, the page scrolls as one.
const isSideBySide = useMediaQuery("(min-width: 1024px)");
const page = useTemplateRef<HTMLElement>("page");
const pageScroller = computed(() =>
  isSideBySide.value ? undefined : (page.value ?? undefined),
);

const canEditResponses = useCanEditResponses(instance);
const routeLabels = computed(
  () => new Set((instance.value?.routes ?? []).map(routeLabel)),
);
const canShowResponse = (label: string) =>
  canEditResponses.value && routeLabels.value.has(label);

const showResponse = (label: string) => {
  router.push({
    name: "instanceResponses",
    params: { id: instanceId.value },
    query: { route: label },
  });
};

const logListResetKey = computed(() =>
  [
    instanceId.value,
    searchQuery.value,
    isTypeSelected("http"),
    isTypeSelected("dns"),
    isTypeSelected("smtp"),
  ].join("|"),
);
</script>

<template>
  <div
    ref="page"
    class="flex h-full flex-col overflow-y-auto p-2 pt-0 transition-[gap] duration-[220ms] ease-out lg:flex-row lg:overflow-hidden"
    :class="isSidePanelHidden ? 'gap-0' : 'gap-1.5'"
  >
    <div
      class="instance-detail-side-panel w-full shrink-0 overflow-visible rounded-lg bg-white dark:bg-surface-900 lg:max-h-full lg:w-[50%] lg:min-w-[350px] lg:overflow-y-auto xl:w-[35%]"
      :class="{
        'instance-detail-side-panel-hidden': isSidePanelHidden,
        'instance-detail-side-panel-transitioning': isSidePanelTransitioning,
      }"
      :aria-hidden="isSidePanelHidden"
      :inert="isSidePanelHidden"
    >
      <div
        class="instance-detail-side-panel-content flex h-full min-h-0 flex-col"
      >
        <InstanceData
          v-if="instance && !isLoadingInstance"
          :instance="instance"
          @hide-panel="setSidePanelHidden(true)"
        />

        <InstanceDataLoading v-else-if="!showNotFound" :instance="instance" />

        <div
          v-else-if="showNotFound"
          class="flex flex-1 items-center justify-center px-6 py-10 text-center text-surface-700 dark:text-surface-400"
        >
          Instance not found
        </div>
      </div>
    </div>

    <div
      class="flex min-h-[65vh] w-full shrink-0 flex-col rounded-lg bg-surface-50 dark:bg-surface-900 lg:min-h-0 lg:w-[50%] lg:flex-1 xl:w-[65%]"
    >
      <div class="flex flex-1 min-h-0 flex-col p-3 sm:p-4">
        <LogsToolbar
          v-model:search="searchQuery"
          :is-side-panel-hidden="isSidePanelHidden"
          :is-loading="isLoadingInstance"
          :events-label="eventsLabel"
          :has-older-logs="hasOlderLogs"
          :is-loading-older="isLoadingOlder"
          :is-type-selected="isTypeSelected"
          :get-filter-button-class="getFilterButtonClass"
          @show-panel="setSidePanelHidden(false)"
          @load-older="loadOlderLogs"
          @toggle-type="toggleType"
        />

        <LogList
          v-model:is-reading="isReadingLogs"
          :logs="logs"
          :filtered-logs="filteredLogs"
          :is-loading="isLoadingInstance"
          :reset-key="logListResetKey"
          :can-show-response="canShowResponse"
          :page-scroller="pageScroller"
          :new-log-count="newLogCount"
          :has-older-logs="hasOlderLogs"
          :is-loading-older="isLoadingOlder"
          :has-active-filters="hasActiveFilters"
          :filter-description="filterDescription"
          @select-response="showResponse"
          @load-older="loadOlderLogs"
          @clear-filters="clearFilters"
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
.instance-detail-side-panel {
  transition:
    max-width 220ms ease,
    min-width 220ms ease,
    max-height 220ms ease,
    border-color 180ms ease;
}

.instance-detail-side-panel-content {
  min-height: 100%;
}

@media (min-width: 1024px) {
  .instance-detail-side-panel-content {
    transition: transform 220ms ease;
  }

  .instance-detail-side-panel-transitioning {
    overflow: hidden !important;
  }

  .instance-detail-side-panel-transitioning
    .instance-detail-side-panel-content {
    min-width: max-content;
  }
}

@media (min-width: 1024px) {
  .instance-detail-side-panel-hidden {
    width: 0 !important;
    flex-basis: 0 !important;
    max-width: 0 !important;
    min-width: 0 !important;
    overflow: hidden;
    pointer-events: none;
    border-color: transparent;
  }

  .instance-detail-side-panel-hidden .instance-detail-side-panel-content {
    transform: translateX(-20px);
  }
}

@media (max-width: 1023px) {
  .instance-detail-side-panel-hidden {
    max-height: 0 !important;
    padding: 0 !important;
    opacity: 0;
    overflow: hidden;
    pointer-events: none;
    transform: translateY(-12px);
    border-color: transparent;
  }
}
</style>
