<script setup lang="ts">
const emit = defineEmits<{ load: [] }>();
</script>

<template>
  <div
    class="flex items-center justify-between gap-3 border-b border-surface-200 bg-surface-50 px-4 py-1.5 text-xs text-surface-600 dark:border-surface-700 dark:bg-surface-900/40 dark:text-surface-300"
  >
    Remote images are blocked
    <button
      type="button"
      class="rounded px-1.5 py-0.5 font-medium text-surface-900 transition-colors duration-150 hover:bg-surface-200 dark:text-surface-0 dark:hover:bg-surface-700"
      @click="emit('load')"
    >
      Load images
    </button>
  </div>
</template>
