<script setup lang="ts">
import { formatSize } from "@/utils/format";

defineProps<{ files: File[] }>();

const emit = defineEmits<{ remove: [index: number] }>();
</script>

<template>
  <ul class="flex flex-wrap gap-2 pb-3">
    <li
      v-for="(file, index) in files"
      :key="`${file.name}-${index}`"
      class="inline-flex max-w-64 items-center gap-2 rounded-md border border-surface-200 py-1 pr-1 pl-2.5 text-xs text-surface-700 dark:border-surface-700 dark:text-surface-200"
    >
      <span class="truncate">{{ file.name }}</span>
      <span class="shrink-0 text-surface-400 tabular-nums">{{
        formatSize(file.size)
      }}</span>
      <button
        type="button"
        class="flex size-8 shrink-0 items-center sm:size-5 justify-center rounded text-surface-400 transition-colors duration-150 hover:bg-surface-100 hover:text-surface-700 dark:hover:bg-surface-700 dark:hover:text-surface-100"
        :aria-label="`Remove ${file.name}`"
        @click="emit('remove', index)"
      >
        <i class="pi pi-times text-[10px]" aria-hidden="true" />
      </button>
    </li>
  </ul>
</template>
