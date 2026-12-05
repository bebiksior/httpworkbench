<script setup lang="ts">
import { storeToRefs } from "pinia";
import { PoCEditor } from "@/components/PoCEditor";
import { useBuilderStore } from "@/stores";
import { BuilderActions } from "@/pages/PoCBuilder/components/BuilderActions";
import { BuilderUrl } from "@/pages/PoCBuilder/components/BuilderUrl";

defineProps<{ showPreviewToggle: boolean }>();
const builderStore = useBuilderStore();
const { editorContent } = storeToRefs(builderStore);
</script>

<template>
  <div
    class="flex h-full flex-col overflow-hidden rounded-lg bg-white dark:bg-surface-900"
  >
    <div
      class="h-10 pl-3 pr-2 flex items-center gap-2 shrink-0 border-b border-surface-200 dark:border-surface-800"
    >
      <BuilderUrl />
      <BuilderActions :show-preview-toggle="showPreviewToggle" />
    </div>
    <div class="flex-1 min-h-0">
      <PoCEditor
        :model-value="editorContent"
        @update:modelValue="builderStore.setEditorContent"
      />
    </div>
  </div>
</template>
