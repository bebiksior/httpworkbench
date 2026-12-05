import { MailFolderSchema, type MailFolder } from "shared";
import { computed, watch, type Ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { NotFoundError } from "@/api/errors";
import { useMasterDetailRoute } from "@/composables";
import {
  useMailbox,
  useMailboxes,
  useMailMessage,
  useMailMessages,
  useMarkMessageRead,
} from "@/queries/domains/useMailboxes";
import { useAuthStore } from "@/stores/auth";

const MAILBOX_LIST_REFETCH_INTERVAL_MS = 60_000;

const routeQuery = (query: { folder?: MailFolder; message?: string }) => ({
  ...(query.folder === undefined || query.folder === "inbox"
    ? {}
    : { folder: query.folder }),
  ...(query.message === undefined ? {} : { message: query.message }),
});

export const useMailboxPage = (mailboxId: Ref<string>) => {
  const route = useRoute();
  const router = useRouter();
  const authStore = useAuthStore();

  const folder = computed<MailFolder>(
    () => MailFolderSchema.safeParse(route.query.folder).data ?? "inbox",
  );
  const {
    isWide,
    requestedId: selectedId,
    select: selectMessage,
  } = useMasterDetailRoute("message", (message) =>
    routeQuery({ folder: folder.value, message }),
  );

  const mailboxQuery = useMailbox(mailboxId);
  const isNotFound = computed(
    () => mailboxQuery.error.value instanceof NotFoundError,
  );
  const messagesQuery = useMailMessages(
    mailboxId,
    folder,
    () => !isNotFound.value,
  );
  const markRead = useMarkMessageRead();
  const isOwner = computed(
    () =>
      mailboxQuery.data.value !== undefined &&
      mailboxQuery.data.value.ownerId === authStore.user?.id,
  );

  const mailboxes = useMailboxes(isOwner, MAILBOX_LIST_REFETCH_INTERVAL_MS);
  const unreadCount = computed(
    () =>
      mailboxes.data.value?.find((entry) => entry.id === mailboxId.value)
        ?.unreadCount ?? 0,
  );
  const newestInboxId = computed(() => {
    const data = messagesQuery.data.value;
    if (folder.value !== "inbox" || data === undefined) {
      return undefined;
    }
    return data.pages[0]?.messages[0]?.id ?? "";
  });
  watch(
    [mailboxId, newestInboxId],
    ([id, newest], [previousId, previousNewest]) => {
      if (
        id === previousId &&
        previousNewest !== undefined &&
        newest !== undefined &&
        newest !== "" &&
        isOwner.value
      ) {
        void mailboxes.refetch();
      }
    },
  );

  const messages = computed(
    () =>
      messagesQuery.data.value?.pages.flatMap((page) => page.messages) ?? [],
  );

  const setFolder = (next: MailFolder) =>
    router.replace({ query: routeQuery({ folder: next }) });

  const selectedMessage = useMailMessage(mailboxId, selectedId);
  const markedRead = new Set<string>();
  watch(
    [() => selectedMessage.data.value, isOwner],
    ([message, owner]) => {
      if (
        message !== undefined &&
        message.id === selectedId.value &&
        !message.read &&
        owner &&
        !markedRead.has(message.id)
      ) {
        markedRead.add(message.id);
        void markRead
          .mutateAsync({ mailboxId: mailboxId.value, messageId: message.id })
          .catch(() => {
            markedRead.delete(message.id);
          });
      }
    },
    { immediate: true },
  );

  return {
    folder,
    selectedId,
    isWide,
    mailbox: mailboxQuery.data,
    isOwner,
    isNotFound,
    unreadCount,
    mailboxError: mailboxQuery.error,
    refetchMailbox: () => mailboxQuery.refetch(),
    messages,
    isLoadingMessages: messagesQuery.isLoading,
    messagesError: messagesQuery.error,
    refetchMessages: () => messagesQuery.refetch(),
    hasMoreMessages: computed(() => messagesQuery.hasNextPage.value),
    isLoadingMore: computed(() => messagesQuery.isFetchingNextPage.value),
    loadMoreMessages: () => messagesQuery.fetchNextPage(),
    selectMessage,
    setFolder,
  };
};
