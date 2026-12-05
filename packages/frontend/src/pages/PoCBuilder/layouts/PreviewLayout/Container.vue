<script setup lang="ts">
import { storeToRefs } from "pinia";
import { computed } from "vue";
import Button from "primevue/button";
import Splitter from "primevue/splitter";
import SplitterPanel from "primevue/splitterpanel";
import { useBuilderStore, useThemeStore } from "@/stores";
import { BuilderEditor } from "@/pages/PoCBuilder/components/BuilderEditor";
import { useBuilderPageContext } from "@/pages/PoCBuilder/useBuilderPage";

const themeStore = useThemeStore();
const splitterPt = computed(() => ({
  gutter: {
    style: `background-color: var(--p-surface-${themeStore.mode === "dark" ? "800" : "200"})`,
  },
}));

const builderStore = useBuilderStore();
const { previewKey } = storeToRefs(builderStore);
const { previewUrl } = useBuilderPageContext();
</script>

<template>
  <Splitter
    class="h-full rounded-lg"
    style="border: none; background: none"
    :pt="splitterPt"
  >
    <SplitterPanel
      :size="50"
      :min-size="25"
      :max-size="75"
      class="overflow-hidden"
    >
      <BuilderEditor show-preview-toggle />
    </SplitterPanel>

    <SplitterPanel
      :size="50"
      :min-size="25"
      :max-size="75"
      class="overflow-hidden"
    >
      <div
        class="h-full flex flex-col bg-white dark:bg-surface-900 overflow-hidden rounded-lg"
      >
        <div
          class="h-10 pl-3 pr-2 flex items-center justify-between gap-2 shrink-0 border-b border-surface-200 dark:border-surface-800"
        >
          <span
            class="text-sm font-medium text-surface-600 dark:text-surface-400"
          >
            Preview
          </span>
          <Button
            icon="pi pi-refresh"
            severity="secondary"
            text
            size="small"
            class="shrink-0 p-0! w-8! h-8!"
            aria-label="Refresh preview"
            @click="builderStore.refreshPreview()"
            v-tooltip.top="'Refresh preview'"
          />
        </div>
        <div class="flex-1 min-h-0 bg-white">
          <iframe
            v-if="previewUrl !== undefined"
            :key="previewKey"
            :src="previewUrl"
            class="w-full h-full border-0"
            sandbox="allow-scripts allow-same-origin allow-forms"
          />
        </div>
      </div>
    </SplitterPanel>
  </Splitter>
</template>
