import {
  ALL_LOG_TYPES,
  useInstanceDetailPreferencesStore,
} from "@/stores/instanceDetailPreferences";
import type { Log, LogType } from "shared";
import { refDebounced } from "@vueuse/core";
import { storeToRefs } from "pinia";
import { computed, ref, toValue, type MaybeRefOrGetter, watch } from "vue";
import { useRoute } from "vue-router";

const LOG_TYPE_LABELS: Record<LogType, string> = {
  http: "HTTP",
  dns: "DNS",
  smtp: "SMTP",
};

export const useLogsPanelControls = (
  logs: MaybeRefOrGetter<Log[]>,
  heldLogs: MaybeRefOrGetter<Log[]>,
  setSidePanelHidden: (hidden: boolean) => void,
) => {
  const route = useRoute();
  const preferences = useInstanceDetailPreferencesStore();
  const { selectedLogTypes: selectedTypes } = storeToRefs(preferences);
  const routeSearch = computed(() => {
    const raw = route.query.search;
    const value = Array.isArray(raw) ? raw[0] : raw;
    return typeof value === "string" ? value : "";
  });
  const searchQuery = ref(routeSearch.value);
  watch(routeSearch, (search) => {
    searchQuery.value = search;
  });

  const viewQuery = computed(() => {
    const raw = route.query.view;
    if (Array.isArray(raw)) {
      return raw[0];
    }
    return raw;
  });

  const debouncedSearchQuery = refDebounced(
    computed(() => searchQuery.value.trim()),
    150,
  );
  const normalizedSearchQuery = computed(() =>
    debouncedSearchQuery.value.toLowerCase(),
  );
  const searchableTextCache = new WeakMap<Log, string>();

  const getSearchableText = (log: Log) => {
    const cached = searchableTextCache.get(log);
    if (cached !== undefined) {
      return cached;
    }
    const searchableText =
      `${log.type}\n${log.address}\n${log.route ?? ""}\n${log.raw}`.toLowerCase();
    searchableTextCache.set(log, searchableText);
    return searchableText;
  };

  const matchesFilters = (log: Log) => {
    if (!selectedTypes.value.includes(log.type)) {
      return false;
    }
    const query = normalizedSearchQuery.value;
    return query === "" || getSearchableText(log).includes(query);
  };

  const filteredLogs = computed(() => toValue(logs).filter(matchesFilters));
  const newLogCount = computed(
    () => toValue(heldLogs).filter(matchesFilters).length,
  );

  const eventsLabel = computed(() => {
    const totalLogs = toValue(logs).length;
    if (filteredLogs.value.length === totalLogs) {
      return `${totalLogs} events`;
    }
    return `${filteredLogs.value.length} of ${totalLogs} loaded`;
  });

  const hasActiveFilters = computed(
    () =>
      debouncedSearchQuery.value !== "" ||
      selectedTypes.value.length < ALL_LOG_TYPES.length,
  );
  const filterDescription = computed(() => {
    if (selectedTypes.value.length === 0) {
      return "No log types are selected";
    }
    const types =
      selectedTypes.value.length < ALL_LOG_TYPES.length
        ? ALL_LOG_TYPES.filter((type) => selectedTypes.value.includes(type))
            .map((type) => LOG_TYPE_LABELS[type])
            .join(" or ")
        : "";
    const search = debouncedSearchQuery.value;
    return [
      `No ${types === "" ? "" : `${types} `}logs`,
      search === "" ? "" : ` match “${search}”`,
    ].join("");
  });

  const clearFilters = () => {
    searchQuery.value = "";
    selectedTypes.value = [...ALL_LOG_TYPES];
  };

  const isTypeSelected = (type: LogType) => selectedTypes.value.includes(type);

  const toggleType = (type: LogType) => {
    if (selectedTypes.value.includes(type)) {
      selectedTypes.value = selectedTypes.value.filter(
        (selectedType) => selectedType !== type,
      );
      return;
    }

    selectedTypes.value = [...selectedTypes.value, type];
  };

  watch(
    viewQuery,
    (view) => {
      if (view === "logs") {
        setSidePanelHidden(true);
      }
    },
    { immediate: true },
  );

  return {
    searchQuery,
    debouncedSearchQuery,
    filteredLogs,
    newLogCount,
    eventsLabel,
    hasActiveFilters,
    filterDescription,
    clearFilters,
    isTypeSelected,
    toggleType,
  };
};
