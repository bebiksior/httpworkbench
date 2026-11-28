import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/vue-query";
import { computed, toValue, type MaybeRefOrGetter } from "vue";
import type {
  ExtendMailboxInput,
  Mailbox,
  MailFolder,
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

export const useSendMail = (id: MaybeRefOrGetter<string>) => {
  const { queryClient, refreshList } = useMailboxCache();
  return useMutation({
    mutationFn: (input: SendMailInput) => mailboxesApi.send(toValue(id), input),
    onSuccess: () =>
      Promise.all([
        refreshList(),
        queryClient.invalidateQueries({
          queryKey: queryKeys.mailboxes.messages(toValue(id), "sent"),
        }),
      ]),
  });
};

export const useMarkMessageRead = (id: MaybeRefOrGetter<string>) => {
  const { queryClient, refreshList } = useMailboxCache();
  return useMutation({
    mutationFn: (messageId: string) =>
      mailboxesApi.setRead(toValue(id), messageId, true),
    onMutate: async (messageId) => {
      const inboxKey = queryKeys.mailboxes.messages(toValue(id), "inbox");
      // An in-flight poll would otherwise overwrite the optimistic read flag.
      await queryClient.cancelQueries({ queryKey: inboxKey });
      queryClient.setQueryData<InfiniteData<MailMessagesPage>>(
        inboxKey,
        (data) =>
          data === undefined
            ? data
            : {
                ...data,
                pages: data.pages.map((page) => ({
                  ...page,
                  messages: page.messages.map((message) =>
                    message.id === messageId
                      ? { ...message, read: true }
                      : message,
                  ),
                })),
              },
      );
    },
    onSettled: refreshList,
  });
};

export const useDeleteMessage = (id: MaybeRefOrGetter<string>) => {
  const { queryClient, refreshList } = useMailboxCache();
  return useMutation({
    mutationFn: (messageId: string) =>
      mailboxesApi.deleteMessage(toValue(id), messageId),
    onSuccess: (_data, messageId) => {
      queryClient.removeQueries({
        queryKey: queryKeys.mailboxes.message(toValue(id), messageId),
      });
      void refreshList();
      void queryClient.invalidateQueries({
        queryKey: [...queryKeys.mailboxes.detail(toValue(id)), "messages"],
      });
    },
  });
};

export const useClearMessages = (id: MaybeRefOrGetter<string>) => {
  const { queryClient, refreshList } = useMailboxCache();
  return useMutation({
    mutationFn: (folder: MailFolder) =>
      mailboxesApi.clearMessages(toValue(id), folder),
    onSuccess: (_data, folder) => {
      queryClient.removeQueries({
        queryKey: [...queryKeys.mailboxes.detail(toValue(id)), "message"],
      });
      void refreshList();
      void queryClient.invalidateQueries({
        queryKey: queryKeys.mailboxes.messages(toValue(id), folder),
      });
    },
  });
};
