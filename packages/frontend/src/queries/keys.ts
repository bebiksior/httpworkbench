import type { QueryClient, QueryFilters } from "@tanstack/vue-query";

export const queryKeys = {
  instances: {
    all: ["instances"] as const,
    detail: (id: string) => ["instances", id] as const,
    logs: (id: string) => ["instances", id, "logs"] as const,
  },
  auth: {
    user: ["auth", "user"] as const,
  },
  webhooks: {
    all: ["webhooks"] as const,
  },
  apiKeys: {
    all: ["api-keys"] as const,
  },
  mailboxes: {
    all: ["mailboxes"] as const,
    detail: (id: string) => ["mailboxes", id] as const,
    messages: (id: string, folder: string) =>
      ["mailboxes", id, "messages", folder] as const,
    message: (id: string, messageId: string) =>
      ["mailboxes", id, "message", messageId] as const,
  },
  phones: {
    all: ["phones"] as const,
    sms: (id: string) => ["phones", id, "sms"] as const,
    providers: ["phone-providers"] as const,
  },
} as const;

export const instanceListQueryKey = (isGuest: boolean, guestKey?: string) =>
  isGuest
    ? ([...queryKeys.instances.all, "guest", guestKey] as const)
    : ([...queryKeys.instances.all, "user"] as const);

export const instanceListQueries = {
  predicate: (query) => {
    const key = query.queryKey;
    return (
      key[0] === queryKeys.instances.all[0] &&
      (key[1] === "guest" || key[1] === "user")
    );
  },
} satisfies QueryFilters;

export const invalidateInstanceQueries = async (
  queryClient: QueryClient,
  id?: string,
) => {
  const invalidations = [queryClient.invalidateQueries(instanceListQueries)];
  if (id !== undefined) {
    invalidations.push(
      queryClient.invalidateQueries({
        queryKey: queryKeys.instances.detail(id),
      }),
    );
  }
  await Promise.all(invalidations);
};
