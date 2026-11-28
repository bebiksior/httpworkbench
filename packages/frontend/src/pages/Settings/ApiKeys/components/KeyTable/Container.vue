<script setup lang="ts">
import Button from "primevue/button";
import Column from "primevue/column";
import DataTable from "primevue/datatable";
import { useConfirm } from "primevue/useconfirm";
import type { ApiKey } from "shared";
import { useRevokeApiKey } from "@/queries/domains/useApiKeys";
import { formatScopes } from "../../scopes";

defineProps<{ apiKeys: ApiKey[] }>();

const revokeApiKeyMutation = useRevokeApiKey();
const confirm = useConfirm();

const revokeApiKey = (apiKey: ApiKey) => {
  confirm.require({
    message: `Revoke "${apiKey.name}"? Any clients using it will stop working.`,
    header: "Revoke API Key",
    icon: "pi pi-exclamation-triangle",
    rejectProps: {
      label: "Cancel",
      severity: "secondary",
      outlined: true,
    },
    acceptProps: {
      label: "Revoke",
      severity: "danger",
    },
    accept: () => {
      revokeApiKeyMutation.mutate(apiKey.id);
    },
  });
};

const formatDate = (timestamp?: number) => {
  if (timestamp === undefined) {
    return "Never";
  }
  return new Date(timestamp).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
};

const formatDateTime = (timestamp?: number) => {
  if (timestamp === undefined) {
    return "Never";
  }
  return new Date(timestamp).toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};
</script>

<template>
  <div class="overflow-x-auto">
    <DataTable :value="apiKeys" striped-rows class="min-w-[640px]">
      <Column field="name" header="Name" style="width: 22%" />
      <Column field="scopes" header="Scopes" style="width: 40%">
        <template #body="{ data }">
          <span class="text-sm text-surface-600 dark:text-surface-300">
            {{ formatScopes(data.scopes) }}
          </span>
        </template>
      </Column>
      <Column
        field="createdAt"
        header="Created"
        style="width: 14%"
        header-style="white-space: nowrap"
      >
        <template #body="{ data }">
          <span
            v-tooltip.top="formatDateTime(data.createdAt)"
            class="whitespace-nowrap"
          >
            {{ formatDate(data.createdAt) }}
          </span>
        </template>
      </Column>
      <Column
        field="lastUsedAt"
        header="Last Used"
        style="width: 14%"
        header-style="white-space: nowrap"
      >
        <template #body="{ data }">
          <span
            v-tooltip.top="formatDateTime(data.lastUsedAt)"
            class="whitespace-nowrap"
          >
            {{ formatDate(data.lastUsedAt) }}
          </span>
        </template>
      </Column>
      <Column
        header="Actions"
        style="width: 10%"
        header-style="white-space: nowrap"
      >
        <template #body="{ data }">
          <Button
            icon="pi pi-trash"
            severity="danger"
            text
            size="small"
            @click="revokeApiKey(data)"
          />
        </template>
      </Column>
    </DataTable>
  </div>
</template>
