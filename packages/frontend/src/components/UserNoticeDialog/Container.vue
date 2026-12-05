<script setup lang="ts">
import Button from "primevue/button";
import Dialog from "primevue/dialog";
import { computed } from "vue";
import { storeToRefs } from "pinia";
import { useAuthStore } from "@/stores/auth";
import { useUserNotices } from "./useUserNotices";

const { isAuthenticated, isGuest } = storeToRefs(useAuthStore());
const { visible, notices, isDismissing, dismiss } = useUserNotices(
  () => isAuthenticated.value && !isGuest.value,
);

const header = computed(() =>
  notices.value.length === 1
    ? "Instance removed"
    : `${notices.value.length} instances removed`,
);

const formatTime = (timestamp: number) =>
  new Date(timestamp).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
</script>

<template>
  <Dialog
    :visible="visible"
    modal
    :closable="!isDismissing"
    :dismissable-mask="!isDismissing"
    :close-on-escape="!isDismissing"
    :draggable="false"
    :header="header"
    :style="{ width: 'min(30rem, calc(100vw - 2rem))' }"
    @update:visible="(value: boolean) => !value && dismiss()"
  >
    <p class="mb-3 text-sm text-surface-700 dark:text-surface-200">
      These instances received excessive traffic and were removed automatically.
      Lock an instance to keep it.
    </p>
    <ul
      class="flex max-h-72 flex-col divide-y divide-surface-200 overflow-y-auto rounded-md border border-surface-200 dark:divide-surface-700 dark:border-surface-700"
    >
      <li
        v-for="notice in notices"
        :key="notice.id"
        class="flex items-center justify-between gap-4 px-3 py-2"
      >
        <div class="min-w-0">
          <div
            class="truncate text-sm font-medium text-surface-800 dark:text-surface-100"
          >
            {{ notice.instanceLabel ?? notice.instanceId }}
          </div>
          <div
            v-if="notice.instanceLabel !== undefined"
            class="font-mono text-xs text-surface-500"
          >
            {{ notice.instanceId }}
          </div>
        </div>
        <div class="shrink-0 text-right text-xs text-surface-500">
          <div>{{ formatTime(notice.createdAt) }}</div>
          <div v-if="notice.requestsInWindow15m !== undefined">
            {{ notice.requestsInWindow15m.toLocaleString("en-US") }} requests
          </div>
        </div>
      </li>
    </ul>
    <template #footer>
      <Button
        label="Dismiss"
        :loading="isDismissing"
        :disabled="isDismissing"
        @click="dismiss"
      />
    </template>
  </Dialog>
</template>
