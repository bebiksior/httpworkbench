import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import { useConfirmDanger, useNotify } from "@/composables";
import { loadInstanceDetailPage } from "@/pages/InstanceDetail/load";
import {
  useCreateInstance,
  useDeleteAllInstances,
  useInstances,
} from "@/queries/domains/useInstances";
import { createInstanceMatcher } from "@/utils/instanceSearch";
import { DEFAULT_HTTP_RESPONSE } from "@/utils/httpResponse";

const INSTANCE_LIST_REFETCH_INTERVAL_MS = 5_000;

const pluralizeInstances = (count: number, adjective?: string) =>
  [count, adjective, count === 1 ? "instance" : "instances"]
    .filter((part) => part !== undefined)
    .join(" ");

export const useHomeLogic = () => {
  const router = useRouter();
  const notify = useNotify();
  const confirm = useConfirmDanger();
  const searchQuery = ref("");

  const {
    data: instances,
    isLoading,
    error,
    refetch,
  } = useInstances({
    refetchInterval: INSTANCE_LIST_REFETCH_INTERVAL_MS,
  });

  const createMutation = useCreateInstance();
  const deleteAllMutation = useDeleteAllInstances();
  let idleCallbackId: number | undefined;
  let preloadTimeoutId: number | undefined;

  onMounted(() => {
    if (typeof window.requestIdleCallback === "function") {
      idleCallbackId = window.requestIdleCallback(
        () => void loadInstanceDetailPage(),
        { timeout: 2_000 },
      );
      return;
    }
    preloadTimeoutId = setTimeout(() => void loadInstanceDetailPage(), 0);
  });

  onBeforeUnmount(() => {
    if (idleCallbackId !== undefined) {
      window.cancelIdleCallback(idleCallbackId);
    }
    if (preloadTimeoutId !== undefined) {
      clearTimeout(preloadTimeoutId);
    }
  });

  const normalizedQuery = computed(() =>
    searchQuery.value.trim().toLowerCase(),
  );

  const sortedInstances = computed(() =>
    [...(instances.value ?? [])].sort(
      (a, b) =>
        Number(a.locked) - Number(b.locked) || b.createdAt - a.createdAt,
    ),
  );

  const filteredInstances = computed(() =>
    normalizedQuery.value === ""
      ? sortedInstances.value
      : sortedInstances.value.filter(
          createInstanceMatcher(normalizedQuery.value),
        ),
  );

  const handleCreateInstance = () => {
    createMutation.mutate(
      {
        raw: DEFAULT_HTTP_RESPONSE,
      },
      {
        onSuccess: async (instance) => {
          notify.success(
            "Instance created",
            "Your instance has been created successfully",
          );
          await router.push({
            name: "instanceDetail",
            params: { id: instance.id },
          });
        },
        onError: (err: Error) => {
          notify.error("Failed to create instance", err);
        },
      },
    );
  };

  const unlockedInstanceIds = computed(() =>
    (instances.value ?? [])
      .filter((instance) => !instance.locked)
      .map((instance) => instance.id),
  );
  const lockedInstanceCount = computed(
    () => (instances.value?.length ?? 0) - unlockedInstanceIds.value.length,
  );

  const handleDeleteAll = () => {
    const ids = unlockedInstanceIds.value;
    if (ids.length === 0) {
      return;
    }
    const lockedNote =
      lockedInstanceCount.value > 0
        ? ` ${pluralizeInstances(lockedInstanceCount.value, "locked")} will be kept.`
        : "";
    confirm.require({
      message: `Delete ${pluralizeInstances(ids.length)}? This cannot be undone.${lockedNote}`,
      header: "Delete All Instances",
      icon: "pi pi-exclamation-triangle",
      rejectProps: {
        label: "Cancel",
        severity: "secondary",
        outlined: true,
      },
      acceptProps: {
        label: `Delete ${ids.length}`,
        severity: "danger",
      },
      accept: () => {
        deleteAllMutation.mutate([...ids], {
          onSuccess: (deleted) => {
            notify.success(`Deleted ${pluralizeInstances(deleted)}`);
          },
          onError: (err: Error) => {
            notify.error("Failed to delete instances", err);
          },
        });
      },
    });
  };

  return {
    searchQuery,
    instances,
    filteredInstances,
    isLoading,
    error,
    handleCreateInstance,
    isCreating: computed(() => createMutation.isPending.value),
    canDeleteAll: computed(() => unlockedInstanceIds.value.length > 0),
    handleDeleteAll,
    isDeletingAll: computed(() => deleteAllMutation.isPending.value),
    handleRetry: async () => {
      await refetch();
    },
  };
};
