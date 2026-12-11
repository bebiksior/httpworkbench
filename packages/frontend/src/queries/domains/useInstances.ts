import { useMutation, useQuery, useQueryClient } from "@tanstack/vue-query";
import { computed, toValue, type MaybeRefOrGetter } from "vue";
import { storeToRefs } from "pinia";
import { MAX_GUEST_INSTANCE_SUMMARIES } from "shared";
import type {
  CreateGuestInstanceInput,
  Instance,
  InstanceDetailResponse,
  InstanceSummary,
  RenameInstanceInput,
  SaveInstanceInput,
  SetInstanceLockedInput,
  SetInstancePublicInput,
} from "shared";
import { guestInstancesApi } from "@/api/domains/guestInstances";
import { instancesApi } from "@/api/domains/instances";
import { ForbiddenError } from "@/api/errors";
import {
  instanceListQueries,
  instanceListQueryKey,
  invalidateInstanceQueries,
  queryKeys,
} from "@/queries/keys";
import { useAuthStore } from "@/stores/auth";
import { useGuestInstancesStore } from "@/stores/guestInstances";
import type { GuestInstanceRecord } from "@/stores/guestInstances.utils";

type InstancesOptions = {
  enabled?: MaybeRefOrGetter<boolean>;
  refetchInterval?: number | false;
};

export const loadGuestInstanceSummaries = async (
  records: readonly GuestInstanceRecord[],
  loadBatch = guestInstancesApi.getSummaries,
) => {
  const summaries: InstanceSummary[] = [];
  for (
    let index = 0;
    index < records.length;
    index += MAX_GUEST_INSTANCE_SUMMARIES
  ) {
    const instances = records
      .slice(index, index + MAX_GUEST_INSTANCE_SUMMARIES)
      .map(({ id, token }) => ({ id, token }));
    const batch = await loadBatch({ instances });
    summaries.push(...batch);
  }
  return summaries;
};

const useInstanceAccess = () => {
  const queryClient = useQueryClient();
  const guestInstancesStore = useGuestInstancesStore();
  const { isGuest } = storeToRefs(useAuthStore());
  const guestToken = (id: string) => {
    const token = guestInstancesStore.getToken(id);
    if (token === undefined) {
      throw new ForbiddenError("Guest instance credentials are missing");
    }
    return token;
  };
  const createGuestInstance = async (input: CreateGuestInstanceInput) => {
    const { instance, token } = await guestInstancesApi.create(input);
    guestInstancesStore.trackInstance(instance.id, token);
    return instance;
  };
  const refreshInstance = (instance: Instance) =>
    invalidateInstanceQueries(queryClient, instance.id);
  return {
    queryClient,
    isGuest,
    guestInstancesStore,
    guestToken,
    createGuestInstance,
    refreshInstance,
  };
};

export const useInstances = (options?: InstancesOptions) => {
  const { isGuest, guestInstancesStore } = useInstanceAccess();
  const { ids, records } = storeToRefs(guestInstancesStore);

  const guestKey = computed(() =>
    isGuest.value ? ids.value.join(",") : undefined,
  );

  const fetchGuestInstances = async () => {
    guestInstancesStore.cleanupExpired();
    const tracked = [...records.value];
    const instances = await loadGuestInstanceSummaries(tracked);
    const foundIds = new Set(instances.map((instance) => instance.id));
    const missing = tracked
      .map(({ id }) => id)
      .filter((id) => !foundIds.has(id));

    guestInstancesStore.forgetInstances(missing);

    return instances;
  };

  return useQuery({
    queryKey: computed(() =>
      instanceListQueryKey(isGuest.value, guestKey.value),
    ),
    queryFn: () =>
      isGuest.value ? fetchGuestInstances() : instancesApi.getAll(),
    enabled: computed(() => toValue(options?.enabled ?? true)),
    refetchInterval: options?.refetchInterval,
    refetchIntervalInBackground: false,
    shallow: true,
  });
};

export const useCreateInstance = () => {
  const { queryClient, isGuest, createGuestInstance } = useInstanceAccess();

  return useMutation({
    mutationFn: (input: SaveInstanceInput) =>
      isGuest.value ? createGuestInstance(input) : instancesApi.create(input),
    onSuccess: () => invalidateInstanceQueries(queryClient),
  });
};

const getCloneLabel = (label: string | undefined) => {
  const suffix = " (copy)";
  const trimmed = label?.trim();
  if (trimmed === undefined || trimmed === "") {
    return undefined;
  }

  const maxBaseLength = 100 - suffix.length;
  return `${trimmed.slice(0, maxBaseLength)}${suffix}`;
};

export const useCloneInstance = () => {
  const { refreshInstance, isGuest, createGuestInstance, guestToken } =
    useInstanceAccess();

  return useMutation({
    mutationFn: async (source: Instance | InstanceSummary) => {
      const instance =
        "raw" in source
          ? source
          : (
              await (isGuest.value
                ? guestInstancesApi.getById(source.id, guestToken(source.id))
                : instancesApi.getById(source.id))
            ).instance;
      if (isGuest.value) {
        return createGuestInstance({ raw: instance.raw });
      }

      const created = await instancesApi.create({
        raw: instance.raw,
        webhookIds: instance.webhookIds,
        routes: instance.routes,
      });

      const clonedLabel = getCloneLabel(instance.label);
      if (clonedLabel === undefined) {
        return created;
      }

      return instancesApi.rename(created.id, { label: clonedLabel });
    },
    onSuccess: refreshInstance,
  });
};

export const useUpdateInstance = () => {
  const { refreshInstance, isGuest, guestToken } = useInstanceAccess();

  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: SaveInstanceInput }) => {
      if (isGuest.value) {
        return guestInstancesApi.update(id, guestToken(id), input);
      }
      return instancesApi.update(id, input);
    },
    onSuccess: refreshInstance,
  });
};

export const useDeleteInstance = () => {
  const { queryClient, isGuest, guestInstancesStore, guestToken } =
    useInstanceAccess();

  return useMutation({
    mutationFn: (id: string) => {
      if (isGuest.value) {
        return guestInstancesApi.delete(id, guestToken(id));
      }
      return instancesApi.delete(id);
    },
    onMutate: async (id) => {
      await queryClient.cancelQueries(instanceListQueries);
      const previousLists =
        queryClient.getQueriesData<InstanceSummary[]>(instanceListQueries);
      queryClient.setQueriesData<InstanceSummary[]>(
        instanceListQueries,
        (list) => list?.filter((instance) => instance.id !== id),
      );
      return { previousLists };
    },
    onError: (_error, _id, context) => {
      for (const [queryKey, list] of context?.previousLists ?? []) {
        queryClient.setQueryData(queryKey, list);
      }
    },
    onSuccess: (_, id) => {
      if (isGuest.value) {
        guestInstancesStore.forgetInstances([id]);
      }
    },
    onSettled: () => invalidateInstanceQueries(queryClient),
  });
};

export const useDeleteAllInstances = () => {
  const { queryClient, isGuest, guestInstancesStore, guestToken } =
    useInstanceAccess();

  return useMutation({
    mutationFn: async (unlockedIds: string[]) => {
      if (!isGuest.value) {
        return instancesApi.deleteAllUnlocked();
      }
      for (const id of unlockedIds) {
        await guestInstancesApi.delete(id, guestToken(id));
        guestInstancesStore.forgetInstances([id]);
      }
      return unlockedIds.length;
    },
    onSettled: () => invalidateInstanceQueries(queryClient),
  });
};

export const useClearLogs = () => {
  const { queryClient, isGuest, guestToken } = useInstanceAccess();

  return useMutation({
    onMutate: async (id) => {
      const queryKey = queryKeys.instances.detail(id);
      await queryClient.cancelQueries({ queryKey });
      const previousDetails =
        queryClient.getQueriesData<InstanceDetailResponse>({ queryKey });
      queryClient.setQueriesData<InstanceDetailResponse>(
        { queryKey },
        (detail) => {
          if (detail === undefined) {
            return undefined;
          }
          return { ...detail, logs: [], olderLogsCursor: undefined };
        },
      );
      return { previousDetails };
    },
    mutationFn: (id: string) => {
      if (isGuest.value) {
        return guestInstancesApi.clearLogs(id, guestToken(id));
      }
      return instancesApi.clearLogs(id);
    },
    onError: (_error, _id, context) => {
      for (const [queryKey, detail] of context?.previousDetails ?? []) {
        queryClient.setQueryData(queryKey, detail);
      }
    },
    onSettled: (_data, _error, id) =>
      invalidateInstanceQueries(queryClient, id),
  });
};

export const useExtendInstance = () => {
  const { refreshInstance, isGuest } = useInstanceAccess();

  return useMutation({
    mutationFn: async (id: string) => {
      if (isGuest.value) {
        throw new ForbiddenError("Guest instances cannot be extended");
      }
      return instancesApi.extend(id);
    },
    onSuccess: refreshInstance,
  });
};

export const useRenameInstance = () => {
  const { refreshInstance, isGuest } = useInstanceAccess();

  return useMutation({
    mutationFn: async ({
      id,
      input,
    }: {
      id: string;
      input: RenameInstanceInput;
    }) => {
      if (isGuest.value) {
        throw new ForbiddenError("Guest instances cannot be renamed");
      }
      return instancesApi.rename(id, input);
    },
    onSuccess: refreshInstance,
  });
};

export const useSetInstanceLocked = () => {
  const { refreshInstance, isGuest, guestToken } = useInstanceAccess();

  return useMutation({
    mutationFn: async ({ id, locked }: { id: string; locked: boolean }) => {
      const input: SetInstanceLockedInput = { locked };
      if (isGuest.value) {
        return guestInstancesApi.setLocked(id, guestToken(id), input);
      }
      return instancesApi.setLocked(id, input);
    },
    onSuccess: refreshInstance,
  });
};

export const useSetInstancePublic = () => {
  const { refreshInstance, isGuest } = useInstanceAccess();

  return useMutation({
    mutationFn: async ({ id, isPublic }: { id: string; isPublic: boolean }) => {
      const input: SetInstancePublicInput = { public: isPublic };
      if (isGuest.value) {
        throw new ForbiddenError("Guest instances cannot change visibility");
      }
      return instancesApi.setPublic(id, input);
    },
    onSuccess: refreshInstance,
  });
};
