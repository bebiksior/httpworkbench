<script setup lang="ts">
import Button from "primevue/button";
import { useConfirmDanger } from "@/composables";
import type { ApiKey } from "shared";
import { useRevokeApiKey } from "@/queries/domains/useApiKeys";
import { tableClasses } from "../../../tableClasses";
import { formatScopes } from "../../scopes";

defineProps<{ apiKeys: ApiKey[] }>();

const revokeApiKeyMutation = useRevokeApiKey();
const confirm = useConfirmDanger();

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
    <table :class="tableClasses.table" class="min-w-[640px]">
      <thead>
        <tr>
          <th :class="tableClasses.headerCell" class="w-[22%]">Name</th>
          <th :class="tableClasses.headerCell" class="w-[40%]">Scopes</th>
          <th
            :class="tableClasses.headerCell"
            class="w-[14%] whitespace-nowrap"
          >
            Created
          </th>
          <th
            :class="tableClasses.headerCell"
            class="w-[14%] whitespace-nowrap"
          >
            Last Used
          </th>
          <th
            :class="tableClasses.headerCell"
            class="w-[10%] whitespace-nowrap"
          >
            Actions
          </th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="apiKey in apiKeys"
          :key="apiKey.id"
          :class="tableClasses.row"
        >
          <td :class="tableClasses.bodyCell">{{ apiKey.name }}</td>
          <td :class="tableClasses.bodyCell">
            <span class="text-sm text-surface-600 dark:text-surface-300">
              {{ formatScopes(apiKey.scopes) }}
            </span>
          </td>
          <td :class="tableClasses.bodyCell">
            <span
              v-tooltip.top="formatDateTime(apiKey.createdAt)"
              class="whitespace-nowrap"
            >
              {{ formatDate(apiKey.createdAt) }}
            </span>
          </td>
          <td :class="tableClasses.bodyCell">
            <span
              v-tooltip.top="formatDateTime(apiKey.lastUsedAt)"
              class="whitespace-nowrap"
            >
              {{ formatDate(apiKey.lastUsedAt) }}
            </span>
          </td>
          <td :class="tableClasses.bodyCell">
            <Button
              icon="pi pi-trash"
              severity="danger"
              text
              size="small"
              :aria-label="`Revoke ${apiKey.name}`"
              @click="revokeApiKey(apiKey)"
            />
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
