<script setup lang="ts">
import Button from "primevue/button";
import type { LogType } from "shared";

defineProps<{
  isSidePanelHidden: boolean;
  isLoading: boolean;
  eventsLabel: string;
  hasOlderLogs: boolean;
  isLoadingOlder: boolean;
  isTypeSelected: (type: LogType) => boolean;
  getFilterButtonClass: (active: boolean) => string;
}>();
const emit = defineEmits<{
  showPanel: [];
  loadOlder: [];
  toggleType: [type: LogType];
}>();
const search = defineModel<string>("search", { required: true });

const logTypeFilters: { type: LogType; label: string }[] = [
  { type: "http", label: "HTTP" },
  { type: "dns", label: "DNS" },
  { type: "smtp", label: "SMTP" },
];
</script>

<template>
  <div class="shrink-0">
    <div class="flex flex-col gap-3">
      <div class="flex items-center justify-between gap-3">
        <div class="flex min-w-0 items-center gap-2">
          <i
            class="pi pi-list text-sm text-surface-700 dark:text-surface-400"
            aria-hidden="true"
          />
          <h2 class="font-semibold text-surface-900 dark:text-surface-0">
            Logs
          </h2>
          <Button
            v-if="isSidePanelHidden"
            severity="secondary"
            text
            rounded
            size="small"
            class="shrink-0"
            aria-label="Show details panel"
            title="Show details"
            @click="emit('showPanel')"
          >
            <svg
              class="h-4 w-4"
              viewBox="0 0 20 20"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              aria-hidden="true"
            >
              <rect
                x="2.25"
                y="3.25"
                width="15.5"
                height="13.5"
                rx="2"
                stroke="currentColor"
                stroke-width="1.5"
              />
              <path
                d="M7 3.25V16.75"
                stroke="currentColor"
                stroke-width="1.5"
              />
              <path
                d="M9.75 10H12.75"
                stroke="currentColor"
                stroke-width="1.5"
                stroke-linecap="round"
              />
              <path
                d="M11.25 8.5L12.75 10L11.25 11.5"
                stroke="currentColor"
                stroke-width="1.5"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </Button>
        </div>
        <span
          v-if="!isLoading"
          class="shrink-0 text-sm text-surface-600 dark:text-surface-400"
        >
          {{ eventsLabel }}
        </span>
        <Button
          v-if="hasOlderLogs && !isLoading"
          label="Load older"
          icon="pi pi-history"
          severity="secondary"
          text
          size="small"
          :loading="isLoadingOlder"
          :disabled="isLoadingOlder"
          aria-label="Load older request logs"
          @click="emit('loadOlder')"
        />
      </div>

      <div class="flex flex-col gap-2 sm:flex-row sm:items-center">
        <label class="relative block min-w-0 flex-1">
          <i
            class="pi pi-search pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-surface-500 dark:text-surface-400"
            aria-hidden="true"
          />
          <input
            v-model="search"
            type="search"
            placeholder="Search address, method, path, headers, query..."
            aria-label="Search logs"
            class="h-9 w-full rounded-lg border border-surface-300 bg-white pl-10 pr-4 text-sm text-surface-900 outline-none ring-0 transition-colors placeholder:text-surface-500 focus:border-surface-400 focus:outline-none focus:ring-0 focus:ring-offset-0 dark:border-surface-700 dark:bg-surface-800 dark:text-surface-0 dark:placeholder:text-surface-400 dark:focus:border-surface-500"
          />
        </label>

        <div class="grid shrink-0 grid-cols-3 gap-2 sm:flex sm:items-center">
          <button
            v-for="filter in logTypeFilters"
            :key="filter.type"
            type="button"
            :aria-pressed="isTypeSelected(filter.type)"
            :class="getFilterButtonClass(isTypeSelected(filter.type))"
            @click="emit('toggleType', filter.type)"
          >
            {{ filter.label }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
