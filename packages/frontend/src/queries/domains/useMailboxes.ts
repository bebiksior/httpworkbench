import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from "@tanstack/vue-query";
import { computed, toValue, type MaybeRefOrGetter } from "vue";
import type {
  ExtendMailboxInput,
  Mailbox,
  MailFolder,
  MailMessage,
  MailMessagesPage,
  SendMailInput,
  UpdateMailboxInput,
} from "shared";
import { mailboxesApi } from "@/api/domains/mailboxes";
import { NotFoundError } from "@/api/errors";
import { queryKeys } from "../keys";

const MESSAGES_REFETCH_INTERVAL_MS = 4_000;
// Every loaded page is refetched on each poll, so back off once older pages are open.
const PAGED_MESSAGES_REFETCH_INTERVAL_MS = 20_000;
const MAILBOXES_REFETCH_INTERVAL_MS = 10_000;

const retryUnlessMissing = (failureCount: number, error: Error) =>
  !(error instanceof NotFoundError) && failureCount < 3;

export const messagesRefetchInterval = (state: {
  data?: InfiniteData<MailMessagesPage>;
  error: Error | null;
}) => {
  if (state.error instanceof NotFoundError) {
    return false;
  }
  return (state.data?.pages.length ?? 0) > 1
    ? PAGED_MESSAGES_REFETCH_INTERVAL_MS
    : MESSAGES_REFETCH_INTERVAL_MS;
};

export const useMailboxes = (
  enabled: MaybeRefOrGetter<boolean> = true,
  refetchInterval = MAILBOXES_REFETCH_INTERVAL_MS,
) =>
  useQuery({
    queryKey: queryKeys.mailboxes.all,
    queryFn: mailboxesApi.getAll,
    refetchInterval,
    enabled: computed(() => toValue(enabled)),
  });

export const useMailbox = (id: MaybeRefOrGetter<string>) =>
  useQuery({
    queryKey: computed(() => queryKeys.mailboxes.detail(toValue(id))),
    queryFn: () => mailboxesApi.getById(toValue(id)),
    retry: false,
  });

export const useMailMessages = (
  id: MaybeRefOrGetter<string>,
  folder: MaybeRefOrGetter<MailFolder>,
  enabled: MaybeRefOrGetter<boolean> = true,
) =>
  useInfiniteQuery({
    queryKey: computed(() =>
      queryKeys.mailboxes.messages(toValue(id), toValue(folder)),
    ),
    queryFn: ({ pageParam }) =>
      mailboxesApi.getMessages(toValue(id), toValue(folder), pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor,
    enabled: computed(() => toValue(enabled)),
    retry: retryUnlessMissing,
    refetchInterval: (query) => messagesRefetchInterval(query.state),
  });

export const useMailMessage = (
  id: MaybeRefOrGetter<string>,
  messageId: MaybeRefOrGetter<string | undefined>,
) =>
  useQuery({
    queryKey: computed(() =>
      queryKeys.mailboxes.message(toValue(id), toValue(messageId) ?? ""),
    ),
    queryFn: () =>
      mailboxesApi.getMessage(toValue(id), toValue(messageId) ?? ""),
    enabled: computed(() => toValue(messageId) !== undefined),
    staleTime: Number.POSITIVE_INFINITY,
    retry: retryUnlessMissing,
  });

export const usePrefetchMailMessage = (id: MaybeRefOrGetter<string>) => {
  const queryClient = useQueryClient();
  return (messageId: string) =>
    queryClient.prefetchQuery({
      queryKey: queryKeys.mailboxes.message(toValue(id), messageId),
      queryFn: () => mailboxesApi.getMessage(toValue(id), messageId),
      staleTime: Number.POSITIVE_INFINITY,
    });
};

export const useMessageSource = (
  id: MaybeRefOrGetter<string>,
  messageId: MaybeRefOrGetter<string | undefined>,
  enabled: MaybeRefOrGetter<boolean>,
) =>
  useQuery({
    queryKey: computed(() => [
      ...queryKeys.mailboxes.message(toValue(id), toValue(messageId) ?? ""),
      "source",
    ]),
    queryFn: () =>
      mailboxesApi.getMessageSource(toValue(id), toValue(messageId) ?? ""),
    enabled: computed(
      () => toValue(enabled) && toValue(messageId) !== undefined,
    ),
    staleTime: Number.POSITIVE_INFINITY,
    retry: retryUnlessMissing,
  });

const useMailboxCache = () => {
  const queryClient = useQueryClient();
  const refreshList = () =>
    queryClient.invalidateQueries({
      queryKey: queryKeys.mailboxes.all,
      exact: true,
    });
  return {
    queryClient,
    refreshList,
    storeMailbox: (mailbox: Mailbox) => {
      queryClient.setQueryData(queryKeys.mailboxes.detail(mailbox.id), mailbox);
      return refreshList();
    },
  };
};

export const useCreateMailbox = () => {
  const { storeMailbox } = useMailboxCache();
  return useMutation({
    mutationFn: () => mailboxesApi.create(),
    onSuccess: storeMailbox,
  });
};

export const useUpdateMailbox = () => {
  const { storeMailbox } = useMailboxCache();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateMailboxInput }) =>
      mailboxesApi.update(id, input),
    onSuccess: storeMailbox,
  });
};

export const useExtendMailbox = () => {
  const { storeMailbox } = useMailboxCache();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input?: ExtendMailboxInput }) =>
      mailboxesApi.extend(id, input),
    onSuccess: storeMailbox,
  });
};

export const useSetMailboxLocked = () => {
  const { storeMailbox } = useMailboxCache();
  return useMutation({
    mutationFn: ({ id, locked }: { id: string; locked: boolean }) =>
      mailboxesApi.setLocked(id, locked),
    onSuccess: storeMailbox,
  });
};

export const useSetMailboxPublic = () => {
  const { storeMailbox } = useMailboxCache();
  return useMutation({
    mutationFn: ({ id, isPublic }: { id: string; isPublic: boolean }) =>
      mailboxesApi.setPublic(id, isPublic),
    onSuccess: storeMailbox,
  });
};

export const useDeleteMailbox = () => {
  const { queryClient, refreshList } = useMailboxCache();
  return useMutation({
    mutationFn: (id: string) => mailboxesApi.delete(id),
    onSuccess: (_data, id) => {
      queryClient.removeQueries({ queryKey: queryKeys.mailboxes.detail(id) });
      return refreshList();
    },
  });
};

type MessageTarget = { mailboxId: string; messageId: string };

export const useSendMail = () => {
  const { queryClient, refreshList } = useMailboxCache();
  return useMutation({
    mutationFn: ({
      mailboxId,
      input,
    }: {
      mailboxId: string;
      input: SendMailInput;
    }) => mailboxesApi.send(mailboxId, input),
    onSuccess: (_data, { mailboxId }) =>
      Promise.all([
        refreshList(),
        queryClient.invalidateQueries({
          queryKey: queryKeys.mailboxes.messages(mailboxId, "sent"),
        }),
      ]),
  });
};

type PendingMarkReads = {
  count: number;
  overlapped: boolean;
  failed: boolean;
  messageIds: Set<string>;
};

const pendingMarkReadsByClient = new WeakMap<
  QueryClient,
  Map<string, PendingMarkReads>
>();

const getMailboxPendingMarkReads = (queryClient: QueryClient) => {
  let byMailbox = pendingMarkReadsByClient.get(queryClient);
  if (byMailbox === undefined) {
    byMailbox = new Map();
    pendingMarkReadsByClient.set(queryClient, byMailbox);
  }
  return byMailbox;
};

const withMessageRead = (
  data: InfiniteData<MailMessagesPage> | undefined,
  messageId: string,
  read: boolean,
) =>
  data === undefined
    ? data
    : {
        ...data,
        pages: data.pages.map((page) => ({
          ...page,
          messages: page.messages.map((message) =>
            message.id === messageId ? { ...message, read } : message,
          ),
        })),
      };

const findMessageRead = (
  data: InfiniteData<MailMessagesPage> | undefined,
  messageId: string,
): boolean | undefined => {
  for (const page of data?.pages ?? []) {
    const found = page.messages.find((message) => message.id === messageId);
    if (found !== undefined) {
      return found.read;
    }
  }
  return undefined;
};

export const useMarkMessageRead = () => {
  const { queryClient, refreshList } = useMailboxCache();
  return useMutation({
    mutationFn: ({ mailboxId, messageId }: MessageTarget) =>
      mailboxesApi.setRead(mailboxId, messageId, true),
    onMutate: async ({ mailboxId, messageId }) => {
      const byMailbox = getMailboxPendingMarkReads(queryClient);
      let pending = byMailbox.get(mailboxId);
      if (pending === undefined) {
        pending = {
          count: 0,
          overlapped: false,
          failed: false,
          messageIds: new Set(),
        };
        byMailbox.set(mailboxId, pending);
      }
      pending.count += 1;
      if (pending.count > 1) {
        pending.overlapped = true;
      }
      pending.messageIds.add(messageId);

      const inboxKey = queryKeys.mailboxes.messages(mailboxId, "inbox");
      const messageKey = queryKeys.mailboxes.message(mailboxId, messageId);
      try {
        await Promise.all([
          queryClient.cancelQueries({ queryKey: inboxKey }),
          queryClient.cancelQueries({ queryKey: messageKey }),
        ]);
      } catch (err) {
        pending.count -= 1;
        if (pending.count === 0) {
          byMailbox.delete(mailboxId);
        }
        throw err;
      }

      const previousInboxRead = findMessageRead(
        queryClient.getQueryData<InfiniteData<MailMessagesPage>>(inboxKey),
        messageId,
      );
      const previousDetailRead =
        queryClient.getQueryData<MailMessage>(messageKey)?.read;

      queryClient.setQueryData<InfiniteData<MailMessagesPage>>(
        inboxKey,
        (data) => withMessageRead(data, messageId, true),
      );
      queryClient.setQueryData<MailMessage>(messageKey, (current) =>
        current === undefined ? current : { ...current, read: true },
      );

      return { previousInboxRead, previousDetailRead };
    },
    onError: (_err, { mailboxId, messageId }, context) => {
      const pending = getMailboxPendingMarkReads(queryClient).get(mailboxId);
      if (pending !== undefined) {
        pending.failed = true;
      }
      if (context?.previousInboxRead !== undefined) {
        const previousInboxRead = context.previousInboxRead;
        queryClient.setQueryData<InfiniteData<MailMessagesPage>>(
          queryKeys.mailboxes.messages(mailboxId, "inbox"),
          (data) => withMessageRead(data, messageId, previousInboxRead),
        );
      }
      if (context?.previousDetailRead !== undefined) {
        const previousDetailRead = context.previousDetailRead;
        queryClient.setQueryData<MailMessage>(
          queryKeys.mailboxes.message(mailboxId, messageId),
          (current) =>
            current === undefined
              ? current
              : { ...current, read: previousDetailRead },
        );
      }
    },
    onSettled: (_data, _err, { mailboxId }) => {
      const byMailbox = getMailboxPendingMarkReads(queryClient);
      const pending = byMailbox.get(mailboxId);
      if (pending === undefined) {
        return refreshList();
      }
      pending.count -= 1;
      if (pending.count > 0) {
        return;
      }
      byMailbox.delete(mailboxId);
      const invalidations = [refreshList()];
      if (pending.overlapped || pending.failed) {
        invalidations.push(
          queryClient.invalidateQueries({
            queryKey: queryKeys.mailboxes.messages(mailboxId, "inbox"),
          }),
        );
        for (const id of pending.messageIds) {
          invalidations.push(
            queryClient.invalidateQueries({
              queryKey: queryKeys.mailboxes.message(mailboxId, id),
            }),
          );
        }
      }
      return Promise.all(invalidations);
    },
  });
};

export const useDeleteMessage = () => {
  const { queryClient, refreshList } = useMailboxCache();
  return useMutation({
    mutationFn: ({ mailboxId, messageId }: MessageTarget) =>
      mailboxesApi.deleteMessage(mailboxId, messageId),
    onSuccess: (_data, { mailboxId, messageId }) => {
      queryClient.removeQueries({
        queryKey: queryKeys.mailboxes.message(mailboxId, messageId),
      });
      void refreshList();
      void queryClient.invalidateQueries({
        queryKey: [...queryKeys.mailboxes.detail(mailboxId), "messages"],
      });
    },
  });
};

export const useClearMessages = () => {
  const { queryClient, refreshList } = useMailboxCache();
  return useMutation({
    mutationFn: ({
      mailboxId,
      folder,
    }: {
      mailboxId: string;
      folder: MailFolder;
    }) => mailboxesApi.clearMessages(mailboxId, folder),
    onSuccess: (_data, { mailboxId, folder }) => {
      queryClient.removeQueries({
        queryKey: [...queryKeys.mailboxes.detail(mailboxId), "message"],
      });
      void refreshList();
      void queryClient.invalidateQueries({
        queryKey: queryKeys.mailboxes.messages(mailboxId, folder),
      });
    },
  });
};
