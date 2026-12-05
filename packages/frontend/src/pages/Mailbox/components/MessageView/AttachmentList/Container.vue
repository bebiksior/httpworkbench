<script setup lang="ts">
import type { MailAttachment } from "shared";
import { toRefs } from "vue";
import { apiPaths } from "@/api/paths";
import { formatSize } from "@/utils/format";

const props = defineProps<{
  mailboxId: string;
  messageId: string;
  attachments: MailAttachment[];
}>();
const { mailboxId, messageId } = toRefs(props);

const attachmentHref = (index: number) =>
  apiPaths.mailboxMessageAttachment(mailboxId.value, messageId.value, index);
</script>

<template>
  <footer
    class="flex shrink-0 flex-wrap gap-2 border-t border-surface-200 px-4 py-3 sm:px-6 dark:border-surface-700"
  >
    <a
      v-for="attachment in attachments"
      :key="attachment.index"
      :href="attachmentHref(attachment.index)"
      download
      class="inline-flex max-w-64 items-center gap-2 rounded-md border border-surface-200 px-2.5 py-2 text-xs sm:py-1.5 text-surface-700 transition-colors duration-150 hover:border-surface-400 hover:bg-surface-50 dark:border-surface-700 dark:text-surface-200 dark:hover:border-surface-500 dark:hover:bg-surface-700/40"
    >
      <i
        class="pi pi-paperclip text-[11px] text-surface-400"
        aria-hidden="true"
      />
      <span class="truncate">{{
        attachment.filename ?? attachment.mimeType
      }}</span>
      <span class="shrink-0 text-surface-400 tabular-nums">{{
        formatSize(attachment.sizeBytes)
      }}</span>
    </a>
  </footer>
</template>
