<script setup lang="ts">
import Button from "primevue/button";
import { computed, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { usePrefetchMailMessage } from "@/queries/domains/useMailboxes";
import { useAuthStore } from "@/stores/auth";
import { ComposeDialog } from "./components/ComposeDialog";
import { EditDialog } from "./components/EditDialog";
import { MessageList } from "./components/MessageList";
import { MessageView } from "./components/MessageView";
import { Toolbar } from "./components/Toolbar";
import { emptyDraft, type ComposeDraft } from "./mail";
import { useMailboxActions } from "./useMailboxActions";
import { useMailboxPage } from "./useMailboxPage";

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const mailboxId = computed(() => route.params.id as string);

const {
  folder,
  selectedId,
  isWide,
  mailbox,
  isOwner,
  isNotFound,
  unreadCount,
  mailboxError,
  refetchMailbox,
  messages,
  isLoadingMessages,
  messagesError,
  refetchMessages,
  hasMoreMessages,
  isLoadingMore,
  loadMoreMessages,
  selectMessage,
  setFolder,
} = useMailboxPage(mailboxId);

const prefetchMessage = usePrefetchMailMessage(mailboxId);

const isMessageOpenOnPhone = computed(
  () => selectedId.value !== undefined && !isWide.value,
);
const showBack = computed(
  () => authStore.isAuthenticated || isMessageOpenOnPhone.value,
);

const goBack = () => {
  if (isMessageOpenOnPhone.value) {
    void selectMessage(undefined);
    return;
  }
  void router.push({ name: "mailboxes" });
};

const composeVisible = ref(false);
const composeDraft = ref<ComposeDraft>(emptyDraft());
const editVisible = ref(false);

const openCompose = (draft: ComposeDraft = emptyDraft()) => {
  if (draft.inReplyTo !== composeDraft.value.inReplyTo) {
    composeDraft.value = draft;
  }
  composeVisible.value = true;
};

watch(mailboxId, () => {
  composeVisible.value = false;
  editVisible.value = false;
  composeDraft.value = emptyDraft();
});

const {
  extend,
  keepForever,
  toggleLock,
  togglePublic,
  clearFolder,
  deleteMailbox,
} = useMailboxActions({ mailboxId, mailbox, folder, selectMessage });

const onMessageDeleted = (target: { mailboxId: string; messageId: string }) => {
  if (
    mailboxId.value === target.mailboxId &&
    selectedId.value === target.messageId
  ) {
    void selectMessage(undefined);
  }
};
</script>

<template>
  <div
    v-if="isNotFound"
    class="flex h-full flex-col items-center justify-center gap-3 bg-surface-50 px-6 text-center dark:bg-surface-900"
  >
    <p class="font-medium text-surface-800 dark:text-surface-100">
      Mailbox not found
    </p>
    <p class="text-sm text-surface-500">It may have expired or been deleted.</p>
    <Button
      v-if="authStore.isAuthenticated"
      label="All mailboxes"
      severity="secondary"
      outlined
      size="small"
      @click="router.push('/mail')"
    />
  </div>

  <div
    v-else-if="mailbox"
    class="flex h-full min-h-0 flex-col bg-surface-50 dark:bg-surface-900"
  >
    <Toolbar
      :mailbox="mailbox"
      :folder="folder"
      :is-owner="isOwner"
      :show-back="showBack"
      @back="goBack"
      @compose="openCompose()"
      @edit="editVisible = true"
      @extend="extend"
      @keep-forever="keepForever"
      @toggle-lock="toggleLock"
      @toggle-public="togglePublic"
      @clear="clearFolder"
      @delete="deleteMailbox"
    />
    <div class="flex min-h-0 flex-1">
      <aside
        class="w-full min-w-0 flex-col border-r border-surface-200 bg-white lg:flex lg:w-[22rem] lg:shrink-0 xl:w-[26rem] dark:border-surface-700 dark:bg-surface-800"
        :class="selectedId ? 'hidden' : 'flex'"
      >
        <MessageList
          :messages="messages"
          :folder="folder"
          :selected-id="selectedId"
          :address="mailbox.address"
          :unread-count="unreadCount"
          :is-loading="isLoadingMessages"
          :error="messagesError ?? undefined"
          :has-more="hasMoreMessages"
          :is-loading-more="isLoadingMore"
          @select="selectMessage"
          @prefetch="prefetchMessage"
          @update:folder="setFolder"
          @load-more="loadMoreMessages"
          @retry="refetchMessages"
        />
      </aside>
      <section
        class="min-w-0 flex-1 lg:block"
        :class="selectedId ? 'block' : 'hidden'"
      >
        <MessageView
          v-if="selectedId"
          :mailbox-id="mailboxId"
          :message-id="selectedId"
          :is-owner="isOwner"
          @back="selectMessage(undefined)"
          @reply="openCompose"
          @deleted="onMessageDeleted"
        />
        <div
          v-else
          class="flex h-full items-center justify-center text-sm text-surface-400"
        >
          Select a message
        </div>
      </section>
    </div>

    <ComposeDialog
      v-if="isOwner"
      v-model:visible="composeVisible"
      :mailbox-id="mailboxId"
      :from="mailbox.address"
      :draft="composeDraft"
      @sent="composeDraft = emptyDraft()"
    />
    <EditDialog
      v-if="isOwner"
      v-model:visible="editVisible"
      :mailbox="mailbox"
    />
  </div>

  <div
    v-else-if="mailboxError"
    class="flex h-full flex-col items-center justify-center gap-3 bg-surface-50 px-6 text-center dark:bg-surface-900"
  >
    <p class="text-sm text-surface-500">{{ mailboxError.message }}</p>
    <Button
      label="Retry"
      severity="secondary"
      outlined
      size="small"
      @click="refetchMailbox"
    />
  </div>

  <div
    v-else
    class="flex h-full items-center justify-center bg-surface-50 dark:bg-surface-900"
  >
    <i class="pi pi-spinner pi-spin text-4xl text-surface-400" />
  </div>
</template>
