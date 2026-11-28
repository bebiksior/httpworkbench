<script setup lang="ts">
import type { EmailAddress } from "shared";
import { formatSize } from "@/pages/Mailbox/mail";
import type { SmtpLogAttachment } from "../smtpLogMessage";

defineProps<{
  from?: EmailAddress;
  to: string[];
  subject?: string;
  attachments: SmtpLogAttachment[];
}>();
</script>

<template>
  <div
    class="space-y-1 border-b border-surface-200 px-4 py-2.5 text-xs text-surface-600 dark:border-surface-700 dark:text-surface-300"
  >
    <p
      class="truncate text-sm font-semibold text-surface-900 dark:text-surface-0"
      :title="subject"
    >
      {{ subject ?? "(no subject)" }}
    </p>
    <p v-if="from" class="truncate">
      <span class="text-surface-500 dark:text-surface-400">From</span>
      <span
        v-if="from.name.trim() !== ''"
        class="ml-1.5 font-medium text-surface-900 dark:text-surface-0"
        >{{ from.name }}</span
      >
      <span class="ml-1.5 font-mono">{{ from.address }}</span>
    </p>
    <p v-if="to.length > 0" class="truncate">
      <span class="text-surface-500 dark:text-surface-400">To</span>
      <span class="ml-1.5 font-mono">{{ to.join(", ") }}</span>
    </p>
    <ul
      v-if="attachments.length > 0"
      class="flex flex-wrap gap-1.5 pt-1"
      aria-label="Attachments"
    >
      <li
        v-for="(attachment, index) in attachments"
        :key="index"
        class="inline-flex max-w-64 items-center gap-1.5 rounded border border-surface-200 px-2 py-0.5 dark:border-surface-700"
      >
        <i
          class="pi pi-paperclip text-[10px] text-surface-400"
          aria-hidden="true"
        />
        <span
          class="truncate"
          :title="attachment.filename ?? attachment.mimeType"
          >{{ attachment.filename ?? attachment.mimeType }}</span
        >
        <span class="shrink-0 text-surface-400 tabular-nums">{{
          formatSize(attachment.sizeBytes)
        }}</span>
      </li>
    </ul>
  </div>
</template>
