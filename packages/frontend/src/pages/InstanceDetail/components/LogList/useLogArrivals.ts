import type { Log } from "shared";
import { onBeforeUnmount, ref, shallowRef, watch, type Ref } from "vue";

const TOP_THRESHOLD_PX = 24;
const HIGHLIGHT_MS = 1200;

// New logs are held back while the reader is away from the top, so every
// prepend seen here lands at the top of a list the reader is looking at.
export const useLogArrivals = (
  logs: Ref<Log[]>,
  visibleLogs: Ref<Log[]>,
  listTop: () => number | undefined,
) => {
  const freshIds = shallowRef(new Set<string>());
  const isAwayFromTop = ref(false);
  const timers = new Set<ReturnType<typeof setTimeout>>();

  const highlight = (ids: string[]) => {
    if (ids.length === 0) {
      return;
    }
    freshIds.value = new Set([...freshIds.value, ...ids]);
    const timer = setTimeout(() => {
      timers.delete(timer);
      const next = new Set(freshIds.value);
      ids.forEach((id) => next.delete(id));
      freshIds.value = next;
    }, HIGHLIGHT_MS);
    timers.add(timer);
  };

  // Only prepends to the unfiltered list are arrivals; filter changes are not.
  watch(logs, (next, prev) => {
    const previousFirst = prev?.[0];
    if (previousFirst === undefined) {
      return;
    }
    const anchor = next.findIndex((log) => log.id === previousFirst.id);
    if (anchor <= 0) {
      return;
    }
    const arrived = new Set(next.slice(0, anchor).map((log) => log.id));
    highlight(
      visibleLogs.value
        .slice(0, anchor)
        .filter((log) => arrived.has(log.id))
        .map((log) => log.id),
    );
  });

  const updatePosition = () => {
    const top = listTop();
    isAwayFromTop.value = top !== undefined && top < -TOP_THRESHOLD_PX;
  };

  onBeforeUnmount(() => timers.forEach(clearTimeout));

  return { freshIds, isAwayFromTop, updatePosition };
};
