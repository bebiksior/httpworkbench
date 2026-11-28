<script setup lang="ts">
import Button from "primevue/button";
import Skeleton from "primevue/skeleton";
import dayjs from "dayjs";
import type { MailMessage } from "shared";
import { computed, toRefs } from "vue";
import { config } from "@/config";
import { addressLabel } from "../../../mail";
import type { ViewMode } from "../useMessageView";

const props = defineProps<{
  message?: MailMessage;
  isLoading: boolean;
  isOwner: boolean;
  isDeleting: boolean;
  modes: { id: ViewMode; label: string }[];
}>();
const { message } = toRefs(props);

const mode = defineModel<ViewMode>("mode", { required: true });

const emit = defineEmits<{
  reply: [];
  delete: [];
}>();

const sender = computed(() => message.value?.from);
const date = computed(() =>
  message.value === undefined
    ? ""
    : dayjs(message.value.timestamp).format("MMM D, YYYY HH:mm"),
);
</script>

<template>
  <header
    class="shrink-0 border-b border-surface-200 px-4 pt-3 pb-4 sm:px-6 sm:pt-4 dark:border-surface-700"
  >
    <div class="flex items-start gap-2">
      <h2
        class="min-w-0 flex-1 pt-1 text-lg leading-snug font-semibold break-words text-surface-900 dark:text-surface-0"
      >
        <Skeleton v-if="isLoading" width="60%" height="1.4rem" />
        <template v-else>{{ message?.subject || "(no subject)" }}</template>
      </h2>
      <div class="flex shrink-0 items-center gap-0.5">
        <Button
          v-if="
            isOwner &&
            config.smtpSendingEnabled &&
            message?.direction === 'inbound'
          "
          icon="pi pi-reply"
          severity="secondary"
          text
          rounded
          aria-label="Reply"
          v-tooltip.bottom="'Reply'"
          @click="emit('reply')"
        />
        <Button
          v-if="isOwner"
          icon="pi pi-trash"
          severity="secondary"
          text
          rounded
          aria-label="Delete message"
          v-tooltip.bottom="'Delete'"
          :loading="isDeleting"
          @click="emit('delete')"
        />
      </div>
    </div>

    <div v-if="isLoading" class="mt-3 space-y-2">
      <Skeleton width="40%" height="0.85rem" />
      <Skeleton width="30%" height="0.75rem" />
    </div>
    <div
      v-else-if="message"
      class="mt-2 flex flex-wrap items-end justify-between gap-x-4 gap-y-2"
    >
      <div class="min-w-0 text-sm">
        <p class="truncate">
          <span class="font-medium text-surface-900 dark:text-surface-0">{{
            addressLabel(sender)
          }}</span>
          <span
            v-if="sender && sender.name.trim()"
            class="ml-1.5 text-surface-500 dark:text-surface-400"
            >{{ sender.address }}</span
          >
        </p>
        <p class="mt-0.5 flex text-xs text-surface-500 dark:text-surface-400">
          <span class="truncate"
            >to
            {{
              message.to.join(", ") || message.envelope.rcptTo.join(", ")
            }}</span
          >
          <span
            class="mx-1.5 shrink-0 text-surface-300 dark:text-surface-600"
            aria-hidden="true"
            >·</span
          >
          <span class="shrink-0 tabular-nums">{{ date }}</span>
        </p>
      </div>
      <div
        class="flex shrink-0 rounded-md bg-surface-100 p-0.5 dark:bg-surface-900/60"
        role="tablist"
        aria-label="View"
      >
        <button
          v-for="entry in modes"
          :key="entry.id"
          type="button"
          role="tab"
          :aria-selected="mode === entry.id"
          class="h-8 rounded px-2.5 text-xs font-medium sm:h-6 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-primary"
          :class="
            mode === entry.id
              ? 'bg-white text-surface-900 shadow-sm dark:bg-surface-700 dark:text-surface-0'
              : 'text-surface-500 hover:text-surface-900 dark:text-surface-400 dark:hover:text-surface-0'
          "
          @click="mode = entry.id"
        >
          {{ entry.label }}
        </button>
      </div>
    </div>
  </header>
</template>
