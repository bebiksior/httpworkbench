import { computed, type MaybeRefOrGetter, type Ref, toValue, watch } from "vue";
import { storeToRefs } from "pinia";
import { useRoute, useRouter } from "vue-router";
import { NotFoundError } from "@/api/errors";
import { guestInstancesApi } from "@/api/domains/guestInstances";
import { instancesApi } from "@/api/domains/instances";
import { useNotify } from "@/composables";
import { useInstanceDetail } from "@/queries/domains/useInstanceDetail";
import { useAuthStore } from "@/stores/auth";
import { useGuestInstancesStore } from "@/stores/guestInstances";
import { useInstanceDetailPreferencesStore } from "@/stores/instanceDetailPreferences";
import { isPresent } from "@/utils/types";
import { useInstanceLogStream } from "./useInstanceLogStream";

const OLDER_LOGS_PAGE_SIZE = 100;

// The log view holds new logs while they are read and loads older ones by type.
type LogView = { isReading: Ref<boolean> };

export const useInstanceDetailLogic = (
  instanceId: MaybeRefOrGetter<string>,
  logView?: LogView,
) => {
  const route = useRoute();
  const router = useRouter();
  const notify = useNotify();
  const authStore = useAuthStore();
  const guestInstancesStore = useGuestInstancesStore();
  const resolvedInstanceId = computed(() => toValue(instanceId));
  const { selectedLogTypes } = storeToRefs(useInstanceDetailPreferencesStore());
  // The API filters by one type, so only a single selected type is fetched by type.
  const olderLogsType = computed(() =>
    logView !== undefined && selectedLogTypes.value.length === 1
      ? selectedLogTypes.value[0]
      : undefined,
  );
  const { data, isPending, isPlaceholderData, isFetched, error, refetch } =
    useInstanceDetail(instanceId);
  const getGuestToken = () =>
    authStore.isGuest
      ? guestInstancesStore.getToken(resolvedInstanceId.value)
      : undefined;
  const logStream = useInstanceLogStream(resolvedInstanceId, data, refetch, {
    loadOlderPage: async (cursor, type) => {
      const token = getGuestToken();
      return token === undefined
        ? instancesApi.getOlderLogs(resolvedInstanceId.value, cursor, type)
        : guestInstancesApi.getOlderLogs(
            resolvedInstanceId.value,
            token,
            cursor,
            type,
          );
    },
    getWebSocketProtocols: () => {
      const token = getGuestToken();
      return token === undefined ? undefined : [`guest-token.${token}`];
    },
    canStream: () =>
      !isPlaceholderData.value &&
      data.value?.instance.id === resolvedInstanceId.value,
    holdNewLogs: () => logView?.isReading.value === true,
    olderLogsType: () => olderLogsType.value,
  });
  const loadOlderLogs = async () => {
    try {
      await logStream.loadOlder();
    } catch (loadError) {
      notify.error("Failed to load older logs", loadError);
    }
  };

  // A type that is rare among recent logs would otherwise show an empty list.
  let autoLoadedFor: string | undefined;
  watch(
    [resolvedInstanceId, olderLogsType, logStream.hasOlderLogs],
    ([id, type, hasOlderLogs]) => {
      const key = `${id}|${type}`;
      if (type === undefined || !hasOlderLogs || autoLoadedFor === key) {
        return;
      }
      autoLoadedFor = key;
      const loaded = logStream.logs.value.filter((log) => log.type === type);
      if (loaded.length < OLDER_LOGS_PAGE_SIZE) {
        void loadOlderLogs();
      }
    },
    { immediate: true },
  );

  watch(error, async (newError) => {
    if (!isPresent(newError)) return;
    if (newError instanceof NotFoundError) {
      // Without pathMatch the catch-all route resolves to "/".
      await router.replace({
        name: "notFound",
        params: { pathMatch: route.path.slice(1).split("/") },
        query: route.query,
        hash: route.hash,
      });
      return;
    }
    notify.error("Error loading instance", newError);
    await router.push({ name: authStore.hasSession ? "home" : "login" });
  });

  return {
    instance: computed(() => data.value?.instance),
    isLoadingInstance: computed(
      () => isPending.value || isPlaceholderData.value,
    ),
    logs: logStream.logs,
    heldLogs: logStream.heldLogs,
    hasOlderLogs: logStream.hasOlderLogs,
    isLoadingOlder: logStream.isLoadingOlder,
    loadOlderLogs,
    showNotFound: computed(
      () =>
        isFetched.value &&
        !isPending.value &&
        data.value?.instance === undefined &&
        error.value === undefined,
    ),
    error,
  };
};
