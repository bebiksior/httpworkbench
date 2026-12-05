import { computed } from "vue";
import { useMasterDetailRoute } from "@/composables";
import {
  usePhoneProviders,
  usePhones,
  usePrefetchPhoneSms,
} from "@/queries/domains/usePhones";

export const usePhonesPage = () => {
  const {
    isWide,
    requestedId,
    select: selectPhone,
  } = useMasterDetailRoute("phone", (phone) =>
    phone === undefined ? {} : { phone },
  );

  const providersQuery = usePhoneProviders();
  const hasProvider = computed(
    () => (providersQuery.data.value?.length ?? 0) > 0,
  );
  const phonesQuery = usePhones(
    () => providersQuery.data.value === undefined || hasProvider.value,
  );
  const phoneList = computed(() => phonesQuery.data.value ?? []);

  const prefetchSms = usePrefetchPhoneSms();
  if (requestedId.value !== undefined) {
    void prefetchSms(requestedId.value);
  }

  const selectedId = computed(
    () =>
      requestedId.value ?? (isWide.value ? phoneList.value[0]?.id : undefined),
  );
  const selected = computed(() =>
    phoneList.value.find((phone) => phone.id === selectedId.value),
  );

  const awaitingProviders = computed(
    () => phonesQuery.error.value !== null && providersQuery.isPending.value,
  );
  const error = computed(() =>
    awaitingProviders.value
      ? undefined
      : (phonesQuery.error.value ?? providersQuery.error.value ?? undefined),
  );

  return {
    showNoProvider: computed(
      () => providersQuery.isSuccess.value && !hasProvider.value,
    ),
    phoneList,
    isLoading: computed(
      () => phonesQuery.isLoading.value || awaitingProviders.value,
    ),
    error,
    retry: () =>
      phonesQuery.error.value === null
        ? providersQuery.refetch()
        : phonesQuery.refetch(),
    selectedId,
    selected,
    selectPhone,
  };
};
