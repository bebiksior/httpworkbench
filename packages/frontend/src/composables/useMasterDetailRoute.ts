import { useMediaQuery } from "@vueuse/core";
import { computed } from "vue";
import { useRoute, useRouter, type LocationQueryRaw } from "vue-router";

// On the stacked layout an open item gets its own history entry so Back
// returns to the list; the two-pane layout replaces it to keep history short.
export const useMasterDetailRoute = (
  param: string,
  queryFor: (id: string | undefined) => LocationQueryRaw,
) => {
  const route = useRoute();
  const router = useRouter();
  const isWide = useMediaQuery("(min-width: 1024px)");

  const requestedId = computed(() => {
    const value = route.query[param];
    return typeof value === "string" && value !== "" ? value : undefined;
  });

  const select = (id: string | undefined) => {
    const location = { query: queryFor(id) };
    if (isWide.value || requestedId.value === id) {
      return router.replace(location);
    }
    if (id !== undefined) {
      return requestedId.value === undefined
        ? router.push(location)
        : router.replace(location);
    }
    return router.options.history.state.back ===
      router.resolve(location).fullPath
      ? router.back()
      : router.replace(location);
  };

  return { isWide, requestedId, select };
};
