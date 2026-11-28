<script setup lang="ts">
import Button from "primevue/button";

defineProps<{
  description: string;
  loadedCount: number;
  hasOlderLogs: boolean;
  isLoadingOlder: boolean;
  hasActiveFilters: boolean;
}>();
const emit = defineEmits<{
  loadOlder: [];
  clearFilters: [];
}>();
</script>

<template>
  <div
    class="flex flex-1 flex-col items-center justify-center gap-4 px-4 py-10 text-center text-surface-700 dark:text-surface-400"
  >
    <i class="pi pi-search text-4xl" aria-hidden="true" />
    <p class="max-w-sm text-balance">
      {{ description
      }}{{
        hasOlderLogs
          ? ` in the ${loadedCount.toLocaleString()} loaded events.`
          : "."
      }}
    </p>
    <div class="flex flex-wrap justify-center gap-2">
      <Button
        v-if="hasOlderLogs"
        label="Load older"
        icon="pi pi-history"
        severity="secondary"
        outlined
        size="small"
        :loading="isLoadingOlder"
        @click="emit('loadOlder')"
      />
      <Button
        v-if="hasActiveFilters"
        label="Clear filters"
        icon="pi pi-filter-slash"
        severity="secondary"
        text
        size="small"
        @click="emit('clearFilters')"
      />
    </div>
  </div>
</template>
