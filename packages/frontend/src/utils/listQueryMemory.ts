import type {
  LocationQuery,
  RouteLocationNormalized,
  RouteLocationRaw,
  RouteRecordNameGeneric,
} from "vue-router";

const isEmpty = (query: LocationQuery) => Object.keys(query).length === 0;

// Lists keep their page in the query, and links back to a list do not carry it.
export const createListQueryMemory = () => {
  const remembered = new Map<RouteRecordNameGeneric, LocationQuery>();

  const remember = (to: RouteLocationNormalized) => {
    if (to.meta.remembersQuery === true && to.name != null) {
      remembered.set(to.name, to.query);
    }
  };

  // Staying on the list is a deliberate return to its first page.
  const restore = (
    to: RouteLocationNormalized,
    from: RouteLocationNormalized,
  ): RouteLocationRaw | undefined => {
    if (to.name == null || to.name === from.name || !isEmpty(to.query)) {
      return undefined;
    }
    const query = remembered.get(to.name);
    if (query === undefined || isEmpty(query)) return undefined;
    return { name: to.name, query, hash: to.hash };
  };

  return { remember, restore };
};
