import { useTimeAgo } from "@vueuse/core";
import dayjs from "dayjs";
import type { Instance } from "shared";
import { computed, type Ref } from "vue";
import { isAbsent, isPresent } from "@/utils/types";

export const useInstanceExpiration = (instance: Ref<Instance>) => {
  const expirationTimestamp = computed(() => instance.value.expiresAt);
  const expirationTimeAgo = useTimeAgo(
    computed(() => expirationTimestamp.value ?? Date.now()),
  );

  const expirationExact = computed(() =>
    isAbsent(expirationTimestamp.value)
      ? undefined
      : dayjs(expirationTimestamp.value).format("MMM D, YYYY h:mm A"),
  );
  const expirationText = computed(() => {
    if (isAbsent(expirationTimestamp.value)) {
      return undefined;
    }
    const relative = expirationTimeAgo.value;
    return expirationTimestamp.value >= Date.now()
      ? `Expires ${relative}`
      : `Expired ${relative}`;
  });

  return {
    showExpirationNotice: computed(() => isPresent(instance.value.expiresAt)),
    expirationText,
    expirationExact,
  };
};
