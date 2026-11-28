<script setup lang="ts">
import Button from "primevue/button";
import Message from "primevue/message";
import { computed, ref } from "vue";
import { useApiKeys } from "@/queries/domains/useApiKeys";
import { CreateDialog } from "./components/CreateDialog";
import { KeyTable } from "./components/KeyTable";

const {
  data: apiKeys,
  isLoading,
  error,
  refetch,
} = useApiKeys({
  enabled: true,
});

const showCreateDialog = ref(false);
const activeApiKeys = computed(() => apiKeys.value ?? []);
</script>

<template>
  <CreateDialog v-model:visible="showCreateDialog" />

  <div>
    <div
      class="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"
    >
      <div>
        <h2 class="text-2xl font-semibold text-surface-900 dark:text-surface-0">
          API Keys
        </h2>
        <p
          class="mt-1 max-w-2xl text-sm text-surface-600 dark:text-surface-300"
        >
          Bearer keys for the HTTP Workbench API and MCP clients. Treat them
          like passwords.
        </p>
      </div>
      <Button
        label="Create API Key"
        icon="pi pi-key"
        class="w-full sm:w-auto"
        @click="showCreateDialog = true"
      />
    </div>

    <Message
      v-if="error"
      severity="error"
      :closable="false"
      class="mb-6 flex items-center justify-between gap-4"
    >
      <span class="flex-1">{{
        error?.message ?? "Unable to load API keys"
      }}</span>
      <Button
        label="Retry"
        size="small"
        text
        severity="contrast"
        @click="refetch()"
      />
    </Message>

    <div v-if="isLoading" class="flex justify-center py-12">
      <i
        class="pi pi-spinner pi-spin text-4xl text-surface-500 dark:text-surface-300"
      />
    </div>
    <div
      v-else-if="!error && activeApiKeys.length === 0"
      class="border-y border-surface-200 py-12 text-center dark:border-surface-800"
    >
      <p class="mb-1 text-sm text-surface-700 dark:text-surface-200">
        No API keys yet
      </p>
      <p class="mb-5 text-sm text-surface-500 dark:text-surface-400">
        Create one to start using the API or MCP.
      </p>
      <Button
        label="Create API Key"
        icon="pi pi-key"
        outlined
        @click="showCreateDialog = true"
      />
    </div>
    <KeyTable v-else-if="activeApiKeys.length > 0" :api-keys="activeApiKeys" />
  </div>
</template>
