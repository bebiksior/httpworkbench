import { useMediaQuery } from "@vueuse/core";
import { computed } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  usePhoneProviders,
  usePhones,
  usePrefetchPhoneSms,
} from "@/queries/domains/usePhones";

export const usePhonesPage = () => {
  const route = useRoute();
  const router = useRouter();
  const isWide = useMediaQuery("(min-width: 1024px)");

  const providersQuery = usePhoneProviders();
  const hasProvider = computed(
    () => (providersQuery.data.value?.length ?? 0) > 0,
  );
  // Each request is a live provider call, so the numbers and a linked
  // number's SMS are asked for while the provider list is still loading.
  const phonesQuery = usePhones(
    () => providersQuery.data.value === undefined || hasProvider.value,
  );
  const phoneList = computed(() => phonesQuery.data.value ?? []);

  const requestedId = computed(() => {
    const requested = route.query.phone;
    return typeof requested === "string" && requested !== ""
      ? requested
      : undefined;
  });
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

  // On the stacked phone layout an open number gets its own history entry so
  // Back returns to the list; the two-pane layout replaces it to keep history short.
  const selectPhone = (id: string | undefined) => {
    const location = { query: id === undefined ? {} : { phone: id } };
    if (isWide.value || selectedId.value === id) {
      return router.replace(location);
    }
    if (id !== undefined) {
      return selectedId.value === undefined
        ? router.push(location)
        : router.replace(location);
    }
    return router.options.history.state.back ===
      router.resolve(location).fullPath
      ? router.back()
      : router.replace(location);
  };

  // Without a provider the numbers request fails too; wait for the provider
  // list to say which screen to show instead of flashing that error.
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
