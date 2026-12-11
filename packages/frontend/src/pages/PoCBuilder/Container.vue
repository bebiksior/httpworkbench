<script setup lang="ts">
import { computed, onUnmounted } from "vue";
import { useRoute } from "vue-router";
import { useMediaQuery } from "@vueuse/core";
import { useUnsavedChanges } from "@/composables";
import { storeToRefs } from "pinia";
import { useBuilderStore } from "@/stores";
import { BuilderEditor } from "./components/BuilderEditor";
import { PreviewLayout } from "./layouts/PreviewLayout";
import { provideBuilderPage, useBuilderPage } from "./useBuilderPage";

const route = useRoute();
const instanceId = computed(() => route.params.id as string);

const builderStore = useBuilderStore();
const { showPreview, isDirty } = storeToRefs(builderStore);

const builderPage = useBuilderPage(instanceId);
provideBuilderPage(builderPage);
const { instance, isLoading, handleSave } = builderPage;

const isLargeScreen = useMediaQuery("(min-width: 1024px)");

useUnsavedChanges({
  isDirty,
  discard: () => {
    isDirty.value = false;
  },
  save: handleSave,
});

onUnmounted(builderStore.reset);
</script>

<template>
  <div class="h-full overflow-hidden p-2 pt-0">
    <div
      v-if="isLoading"
      class="w-full h-full flex items-center justify-center"
    >
      <i class="pi pi-spinner pi-spin text-4xl text-surface-400" />
    </div>

    <template v-else-if="instance">
      <PreviewLayout v-if="isLargeScreen && showPreview" />
      <BuilderEditor
        v-else
        :show-preview-toggle="isLargeScreen"
        :class="{
          'border border-surface-200 dark:border-surface-700': !isLargeScreen,
        }"
      />
    </template>
  </div>
</template>
