<script setup lang="ts">
import Button from "primevue/button";
import Skeleton from "primevue/skeleton";
import { defineAsyncComponent, h, toRefs } from "vue";
import { EmailFrame, RemoteContentNotice } from "@/components/EmailFrame";
import { useNotify } from "@/composables";
import { useDeleteMessage } from "@/queries/domains/useMailboxes";
import { replyDraft, type ComposeDraft } from "../../mail";
import { AttachmentList } from "./AttachmentList";
import { MessageHeader } from "./MessageHeader";
import { useMessageView } from "./useMessageView";

const sourcePlaceholder = () => h(Skeleton, { width: "100%", height: "12rem" });
const HttpEditor = defineAsyncComponent({
  loader: () =>
    import("@/components/HttpEditor").then((module) => module.HttpEditor),
  loadingComponent: sourcePlaceholder,
  delay: 0,
});

const props = defineProps<{
  mailboxId: string;
  messageId: string;
  isOwner: boolean;
}>();
const { mailboxId, messageId } = toRefs(props);

const emit = defineEmits<{
  back: [];
  reply: [draft: ComposeDraft];
  deleted: [target: { mailboxId: string; messageId: string }];
}>();

const {
  message,
  isLoading,
  error,
  mode,
  modes,
  allowRemote,
  source,
  isLoadingSource,
  sanitizedHtml,
  sanitizeFailed,
  showRemoteNotice,
  textSegments,
} = useMessageView(mailboxId, messageId);

const notify = useNotify();
const deleteMutation = useDeleteMessage();

const reply = () => {
  if (message.value !== undefined) {
    emit("reply", replyDraft(message.value));
  }
};

const remove = () => {
  const target = {
    mailboxId: mailboxId.value,
    messageId: messageId.value,
  };
  void deleteMutation
    .mutateAsync(target)
    .then(() => emit("deleted", target))
    .catch((err) => notify.error("Failed to delete message", err));
};
</script>

<template>
  <article class="flex h-full min-h-0 flex-col bg-white dark:bg-surface-800">
    <div
      v-if="error"
      class="flex flex-1 flex-col items-center justify-center gap-3 text-sm text-surface-500"
    >
      {{ error.message }}
      <Button
        label="Back"
        severity="secondary"
        text
        size="small"
        @click="emit('back')"
      />
    </div>

    <template v-else>
      <MessageHeader
        v-model:mode="mode"
        :message="message"
        :is-loading="isLoading"
        :is-owner="isOwner"
        :is-deleting="
          deleteMutation.isPending.value &&
          deleteMutation.variables.value?.mailboxId === mailboxId &&
          deleteMutation.variables.value?.messageId === messageId
        "
        :modes="modes"
        @reply="reply"
        @delete="remove"
      />

      <RemoteContentNotice
        v-if="showRemoteNotice"
        class="shrink-0 sm:px-6"
        @load="allowRemote = true"
      />

      <div class="relative min-h-0 flex-1 overflow-auto">
        <p
          v-if="!isLoading && mode === 'html' && sanitizeFailed"
          class="px-6 py-5 text-sm text-surface-500 dark:text-surface-400"
        >
          Could not render this message
        </p>
        <div
          v-else-if="isLoading || (mode === 'html' && !sanitizedHtml)"
          class="space-y-2 px-6 py-5"
        >
          <Skeleton width="90%" height="0.8rem" />
          <Skeleton width="75%" height="0.8rem" />
          <Skeleton width="82%" height="0.8rem" />
        </div>
        <EmailFrame
          v-else-if="mode === 'html' && sanitizedHtml"
          :email="sanitizedHtml"
          :allow-remote="allowRemote"
        />
        <pre
          v-else-if="message && mode === 'text'"
          class="px-4 py-5 font-sans text-sm leading-relaxed break-words whitespace-pre-wrap text-surface-800 sm:px-6 dark:text-surface-100"
        ><template v-for="(segment, index) in textSegments" :key="index"><a v-if="segment.href" :href="segment.href" target="_blank" rel="noopener noreferrer" class="text-sky-600 underline decoration-sky-600/30 underline-offset-2 transition-colors hover:decoration-sky-600 dark:text-sky-400">{{ segment.text }}</a><template v-else>{{ segment.text }}</template></template></pre>
        <div v-else-if="message" class="p-2 sm:p-3">
          <Skeleton v-if="isLoadingSource" width="100%" height="12rem" />
          <HttpEditor
            v-else
            :model-value="source ?? ''"
            syntax="smtp"
            readonly
            auto-height
          />
        </div>
      </div>

      <AttachmentList
        v-if="message && message.attachments.length > 0"
        :mailbox-id="mailboxId"
        :message-id="messageId"
        :attachments="message.attachments"
      />
    </template>
  </article>
</template>
