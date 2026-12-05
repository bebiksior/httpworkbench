import type {
  LocationQuery,
  RouteLocationNormalized,
  RouteLocationRaw,
  RouteRecordNameGeneric,
} from "vue-router";

const isEmpty = (query: LocationQuery) => Object.keys(query).length === 0;

export const createListQueryMemory = () => {
  const remembered = new Map<RouteRecordNameGeneric, LocationQuery>();

  const remember = (to: RouteLocationNormalized) => {
    if (to.meta.remembersQuery === true && to.name != null) {
      remembered.set(to.name, to.query);
    }
  };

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

  return { remember, restore, clear: () => remembered.clear() };
};

export const listQueryMemory = createListQueryMemory();

export const clearListQueryMemory = () => listQueryMemory.clear();
