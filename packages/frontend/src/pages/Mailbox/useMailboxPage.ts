import { MailFolderSchema, type MailFolder } from "shared";
import { computed, watch, type Ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { NotFoundError } from "@/api/errors";
import {
  useMailbox,
  useMailboxes,
  useMailMessages,
  useMarkMessageRead,
} from "@/queries/domains/useMailboxes";
import { useAuthStore } from "@/stores/auth";

const readQuery = (value: unknown) =>
  typeof value === "string" && value !== "" ? value : undefined;

// New mail already refreshes the list, so this only catches reads from other clients.
const MAILBOX_LIST_REFETCH_INTERVAL_MS = 60_000;

export const useMailboxPage = (mailboxId: Ref<string>) => {
  const route = useRoute();
  const router = useRouter();
  const authStore = useAuthStore();

  const folder = computed<MailFolder>(
    () => MailFolderSchema.safeParse(route.query.folder).data ?? "inbox",
  );
  const selectedId = computed(() => readQuery(route.query.message));

  const mailboxQuery = useMailbox(mailboxId);
  const isNotFound = computed(
    () => mailboxQuery.error.value instanceof NotFoundError,
  );
  const messagesQuery = useMailMessages(
    mailboxId,
    folder,
    () => !isNotFound.value,
  );
  const markRead = useMarkMessageRead(mailboxId);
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

  const navigate = (query: { folder?: MailFolder; message?: string }) =>
    router.replace({
      query: {
        ...(query.folder === undefined || query.folder === "inbox"
          ? {}
          : { folder: query.folder }),
        ...(query.message === undefined ? {} : { message: query.message }),
      },
    });

  const selectMessage = (id: string | undefined) =>
    navigate({ folder: folder.value, message: id });

  const setFolder = (next: MailFolder) => navigate({ folder: next });

  const markedRead = new Set<string>();
  watch(
    () => messages.value.find((message) => message.id === selectedId.value),
    (message) => {
      if (
        message !== undefined &&
        !message.read &&
        isOwner.value &&
        !markedRead.has(message.id)
      ) {
        markedRead.add(message.id);
        markRead.mutate(message.id, {
          onError: () => markedRead.delete(message.id),
        });
      }
    },
    { immediate: true },
  );

  return {
    folder,
    selectedId,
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
