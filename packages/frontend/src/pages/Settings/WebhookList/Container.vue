<script setup lang="ts">
import Button from "primevue/button";
import { useConfirmDanger } from "@/composables";
import type { Webhook } from "shared";
import { toRefs } from "vue";
import { useDeleteWebhook } from "@/queries/domains/useWebhooks";
import { tableClasses } from "../tableClasses";

const props = defineProps<{
  webhooks: Webhook[];
  isLoading: boolean;
}>();

const emit = defineEmits<{
  (e: "edit", webhook: Webhook): void;
}>();

const { webhooks, isLoading } = toRefs(props);

const confirm = useConfirmDanger();
const deleteWebhookMutation = useDeleteWebhook();

const handleDelete = (webhook: Webhook) => {
  confirm.require({
    message: `Are you sure you want to delete "${webhook.name}"?`,
    header: "Confirm Deletion",
    icon: "pi pi-exclamation-triangle",
    rejectProps: {
      label: "Cancel",
      severity: "secondary",
      outlined: true,
    },
    acceptProps: {
      label: "Delete",
      severity: "danger",
    },
    accept: () => {
      deleteWebhookMutation.mutate(webhook.id);
    },
  });
};

const handleEdit = (webhook: Webhook) => {
  emit("edit", webhook);
};

const formatDate = (timestamp: number) => {
  return new Date(timestamp).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
};

const formatDateTime = (timestamp: number) => {
  return new Date(timestamp).toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

const truncateMessage = (message?: string, maxLength = 45) => {
  if (message === undefined || message === "") {
    return "Default embed only";
  }

  if (message.length <= maxLength) {
    return message;
  }

  return message.substring(0, maxLength) + "...";
};
</script>

<template>
  <div class="overflow-x-auto">
    <table
      :class="tableClasses.table"
      class="min-w-[560px]"
      :aria-busy="isLoading"
    >
      <thead>
        <tr>
          <th :class="tableClasses.headerCell" class="w-[25%]">Name</th>
          <th :class="tableClasses.headerCell" class="w-[45%]">Message</th>
          <th
            :class="tableClasses.headerCell"
            class="w-[18%] whitespace-nowrap"
          >
            Created
          </th>
          <th
            :class="tableClasses.headerCell"
            class="w-[12%] whitespace-nowrap"
          >
            Actions
          </th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="webhook in webhooks"
          :key="webhook.id"
          :class="tableClasses.row"
        >
          <td :class="tableClasses.bodyCell">{{ webhook.name }}</td>
          <td :class="tableClasses.bodyCell">
            <span
              class="block truncate text-sm"
              :class="{
                'font-mono': webhook.message !== undefined,
                'text-surface-600 dark:text-surface-300':
                  webhook.message === undefined,
              }"
              :title="webhook.message ?? 'Default embed only'"
            >
              {{ truncateMessage(webhook.message) }}
            </span>
          </td>
          <td :class="tableClasses.bodyCell">
            <span
              v-tooltip.top="formatDateTime(webhook.createdAt)"
              class="whitespace-nowrap"
            >
              {{ formatDate(webhook.createdAt) }}
            </span>
          </td>
          <td :class="tableClasses.bodyCell">
            <div class="flex gap-1">
              <Button
                icon="pi pi-pencil"
                severity="secondary"
                text
                size="small"
                :aria-label="`Edit ${webhook.name}`"
                @click="handleEdit(webhook)"
              />
              <Button
                icon="pi pi-trash"
                severity="danger"
                text
                size="small"
                :aria-label="`Delete ${webhook.name}`"
                @click="handleDelete(webhook)"
              />
            </div>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
