import type { InstanceDetailResponse, Log, LogType } from "shared";
import {
  computed,
  type MaybeRefOrGetter,
  nextTick,
  onBeforeUnmount,
  ref,
  shallowRef,
  toValue,
  watch,
} from "vue";
import { createLogSocket } from "./logSocket";

export const STREAM_FLUSH_INTERVAL_MS = 50;
export const MAX_RETAINED_RECENT_LOGS = 500;

type OlderLogsPage = {
  logs: Log[];
  olderLogsCursor?: string;
};

type InstanceLogStreamOptions = {
  loadOlderPage?: (
    cursor: string,
    type: LogType | undefined,
  ) => Promise<OlderLogsPage>;
  getWebSocketProtocols?: () => string[] | undefined;
  canStream?: () => boolean;
  // While true, new logs wait in heldLogs so the rows being read stay put.
  holdNewLogs?: () => boolean;
  olderLogsType?: () => LogType | undefined;
};

export const useInstanceLogStream = (
  instanceId: MaybeRefOrGetter<string>,
  detail: MaybeRefOrGetter<InstanceDetailResponse | undefined>,
  refetch: () => Promise<{ isSuccess: boolean }>,
  options: InstanceLogStreamOptions = {},
) => {
  const resolvedInstanceId = computed(() => toValue(instanceId));
  // Logs are kept newest-first so consumers do not need to reverse and copy the
  // complete collection after every streamed event.
  const recentLogs = shallowRef<Log[]>([]);
  const explicitlyLoadedOlderLogs = shallowRef<Log[]>([]);
  const streamLogs = computed(() => [
    ...recentLogs.value,
    ...explicitlyLoadedOlderLogs.value,
  ]);
  const heldLogs = shallowRef<Log[]>([]);
  const logIds = new Set<string>();
  const olderLogsCursor = ref<string>();
  const isLoadingOlder = ref(false);
  const needsRetentionSnapshot = ref(false);

  let flushTimeout: ReturnType<typeof setTimeout> | undefined;
  let pendingStreamLogs: Log[] = [];
  let generation = 0;
  let paginationGeneration = 0;
  let hasLoadedOlderPages = false;
  let heldLogsLeaveGap = false;
  // Where older pages start: the end of the recent logs, whatever type they load.
  let baseCursor: string | undefined;
  let resyncState:
    | {
        generation: number;
        logs: Log[];
        promise: Promise<void>;
        replaceSnapshot: boolean;
        refreshed: boolean;
      }
    | undefined;

  const replaceLogs = (logs: readonly Log[]) => {
    paginationGeneration += 1;
    isLoadingOlder.value = false;
    hasLoadedOlderPages = false;
    needsRetentionSnapshot.value = false;
    logIds.clear();
    const next: Log[] = [];
    for (let index = logs.length - 1; index >= 0; index -= 1) {
      const log = logs[index];
      if (log === undefined || logIds.has(log.id)) {
        continue;
      }
      logIds.add(log.id);
      next.push(log);
      if (next.length === MAX_RETAINED_RECENT_LOGS) {
        break;
      }
    }
    recentLogs.value = next;
    explicitlyLoadedOlderLogs.value = [];
    heldLogs.value = [];
    heldLogsLeaveGap = false;
  };

  const prependLogs = (logs: readonly Log[], requestCompaction = true) => {
    const added: Log[] = [];
    for (const log of logs) {
      if (logIds.has(log.id)) {
        continue;
      }
      logIds.add(log.id);
      added.push(log);
    }
    if (added.length === 0) {
      return;
    }
    added.reverse();
    if (options.holdNewLogs?.() === true) {
      const held = [...added, ...heldLogs.value];
      for (const log of held.splice(MAX_RETAINED_RECENT_LOGS)) {
        logIds.delete(log.id);
        heldLogsLeaveGap = true;
      }
      heldLogs.value = held;
      return;
    }
    commitRecentLogs([...added, ...recentLogs.value], requestCompaction);
  };

  const commitRecentLogs = (next: Log[], requestCompaction: boolean) => {
    const removed = next.splice(MAX_RETAINED_RECENT_LOGS);
    for (const log of removed) {
      logIds.delete(log.id);
    }
    recentLogs.value = next;
    if (removed.length > 0) {
      needsRetentionSnapshot.value = true;
      if (requestCompaction) {
        void resyncLogs({ replaceSnapshot: true });
      }
    }
  };

  const releaseHeldLogs = () => {
    const held = heldLogs.value;
    if (held.length === 0) {
      return;
    }
    heldLogs.value = [];
    commitRecentLogs([...held, ...recentLogs.value], true);
    if (heldLogsLeaveGap) {
      // Some logs between the held and the recent ones are missing.
      heldLogsLeaveGap = false;
      needsRetentionSnapshot.value = true;
      void resyncLogs({ replaceSnapshot: true });
    }
  };

  const removeLogsById = (logs: readonly Log[]) => {
    if (logs.length === 0) {
      return;
    }
    const ids = new Set(logs.map((log) => log.id));
    heldLogs.value = heldLogs.value.filter((log) => !ids.has(log.id));
    recentLogs.value = recentLogs.value.filter((log) => !ids.has(log.id));
    explicitlyLoadedOlderLogs.value = explicitlyLoadedOlderLogs.value.filter(
      (log) => !ids.has(log.id),
    );
    for (const id of ids) {
      logIds.delete(id);
    }
  };

  const appendOlderLogs = (logs: readonly Log[]) => {
    const next = [...explicitlyLoadedOlderLogs.value];
    for (let index = logs.length - 1; index >= 0; index -= 1) {
      const log = logs[index];
      if (log === undefined || logIds.has(log.id)) {
        continue;
      }
      logIds.add(log.id);
      next.push(log);
    }
    explicitlyLoadedOlderLogs.value = next;
  };

  const loadOlder = async () => {
    const cursor = olderLogsCursor.value;
    if (
      cursor === undefined ||
      isLoadingOlder.value ||
      needsRetentionSnapshot.value ||
      options.loadOlderPage === undefined
    ) {
      return;
    }

    const expectedGeneration = generation;
    const expectedPaginationGeneration = paginationGeneration;
    isLoadingOlder.value = true;
    try {
      const page = await options.loadOlderPage(
        cursor,
        options.olderLogsType?.(),
      );
      if (
        generation !== expectedGeneration ||
        paginationGeneration !== expectedPaginationGeneration
      ) {
        return;
      }
      appendOlderLogs(page.logs);
      olderLogsCursor.value = page.olderLogsCursor;
      hasLoadedOlderPages = true;
    } finally {
      if (
        generation === expectedGeneration &&
        paginationGeneration === expectedPaginationGeneration
      ) {
        isLoadingOlder.value = false;
      }
    }
  };

  function resyncLogs(
    options: { replaceSnapshot?: boolean } = {},
  ): Promise<void> {
    const replaceSnapshot =
      options.replaceSnapshot === true || needsRetentionSnapshot.value;
    if (resyncState?.generation === generation) {
      if (replaceSnapshot) {
        resyncState.replaceSnapshot = true;
      }
      return resyncState.promise;
    }

    const previousDetail = toValue(detail);
    const state = {
      generation,
      logs: [] as Log[],
      promise: Promise.resolve(),
      replaceSnapshot,
      refreshed: false,
    };
    resyncState = state;
    state.promise = (async () => {
      try {
        const result = await refetch();
        await nextTick();
        const snapshot = toValue(detail);
        // An unchanged response keeps the same data object, yet it still
        // replaces logs that no longer reach older pages.
        if (
          generation === state.generation &&
          (snapshot !== previousDetail ||
            (state.replaceSnapshot && result.isSuccess)) &&
          snapshot?.instance.id === resolvedInstanceId.value
        ) {
          state.refreshed = true;
          removeLogsById(state.logs);
          if (state.replaceSnapshot) {
            replaceLogs(snapshot.logs);
            olderLogsCursor.value = snapshot.olderLogsCursor;
            baseCursor = snapshot.olderLogsCursor;
          } else {
            prependLogs(snapshot.logs);
          }
        }
      } catch {
        // Refetch errors are surfaced through the query state.
      } finally {
        if (resyncState === state) {
          resyncState = undefined;
        }
        if (generation === state.generation) {
          prependLogs(state.logs, false);
          if (
            needsRetentionSnapshot.value &&
            (!state.replaceSnapshot || state.refreshed)
          ) {
            void resyncLogs({ replaceSnapshot: true });
          }
        }
      }
    })();
    return state.promise;
  }

  const flushStreamLogs = () => {
    const logs = pendingStreamLogs;
    pendingStreamLogs = [];
    prependLogs(logs);
  };

  const scheduleStreamFlush = () => {
    flushTimeout = setTimeout(() => {
      flushTimeout = undefined;
      if (pendingStreamLogs.length > 0) {
        flushStreamLogs();
        scheduleStreamFlush();
      }
    }, STREAM_FLUSH_INTERVAL_MS);
  };

  // A busy stream would otherwise re-render the log list once per message.
  const queueStreamLog = (log: Log) => {
    pendingStreamLogs.push(log);
    if (flushTimeout === undefined) {
      flushStreamLogs();
      scheduleStreamFlush();
    }
  };

  const dropPendingStreamLogs = () => {
    if (flushTimeout !== undefined) {
      clearTimeout(flushTimeout);
      flushTimeout = undefined;
    }
    pendingStreamLogs = [];
  };

  const socket = createLogSocket({
    getProtocols: options.getWebSocketProtocols,
    onOpen: () => resyncLogs(),
    onLog: (log) => {
      if (resyncState?.generation === generation) {
        resyncState.logs.push(log);
      }
      queueStreamLog(log);
    },
  });

  watch(
    resolvedInstanceId,
    () => {
      generation += 1;
      dropPendingStreamLogs();
      replaceLogs([]);
      olderLogsCursor.value = undefined;
      baseCursor = undefined;
    },
    { immediate: true },
  );

  watch(
    () => options.holdNewLogs?.() === true,
    (isHolding) => {
      if (!isHolding) {
        releaseHeldLogs();
      }
    },
  );

  // Older pages of another type would leave gaps in the filtered list.
  watch(
    () => options.olderLogsType?.(),
    () => {
      paginationGeneration += 1;
      isLoadingOlder.value = false;
      hasLoadedOlderPages = false;
      for (const log of explicitlyLoadedOlderLogs.value) {
        logIds.delete(log.id);
      }
      explicitlyLoadedOlderLogs.value = [];
      olderLogsCursor.value = baseCursor;
    },
  );

  watch(
    () => ((options.canStream?.() ?? true) ? resolvedInstanceId.value : ""),
    (id) => socket.connect(id),
    { immediate: true },
  );

  // More logs arrived while disconnected than one snapshot holds, so the
  // snapshot does not reach down to the logs already shown. Logs streamed
  // since the resync began are newer than the gap and do not bridge it.
  const leavesGap = (snapshot: InstanceDetailResponse) => {
    if (snapshot.olderLogsCursor === undefined) {
      return false;
    }
    const streamedDuringResync = new Set(
      resyncState?.generation === generation
        ? resyncState.logs.map((log) => log.id)
        : [],
    );
    return !snapshot.logs.some(
      (log) => logIds.has(log.id) && !streamedDuringResync.has(log.id),
    );
  };

  watch(
    () => toValue(detail),
    (value) => {
      if (value?.instance.id === resolvedInstanceId.value) {
        if (
          value.logs.length === 0 ||
          (value.olderLogsCursor === undefined && hasLoadedOlderPages)
        ) {
          replaceLogs(value.logs);
        } else if (streamLogs.value.length === 0) {
          replaceLogs(value.logs);
        } else if (leavesGap(value)) {
          if (options.holdNewLogs?.() === true) {
            prependLogs(value.logs);
            heldLogsLeaveGap = true;
            return;
          }
          replaceLogs(value.logs);
        } else {
          prependLogs(value.logs);
        }
        if (!hasLoadedOlderPages) {
          olderLogsCursor.value = value.olderLogsCursor;
          baseCursor = value.olderLogsCursor;
        }
      }
    },
    { immediate: true },
  );

  const onVisibilityChange = async () => {
    if (
      document.visibilityState !== "visible" ||
      resolvedInstanceId.value === ""
    ) {
      return;
    }
    await resyncLogs();
    socket.ensureConnected();
  };
  document.addEventListener("visibilitychange", onVisibilityChange);

  onBeforeUnmount(() => {
    generation += 1;
    dropPendingStreamLogs();
    document.removeEventListener("visibilitychange", onVisibilityChange);
    socket.dispose();
  });

  return {
    logs: streamLogs,
    heldLogs,
    hasOlderLogs: computed(
      () =>
        !needsRetentionSnapshot.value && olderLogsCursor.value !== undefined,
    ),
    isLoadingOlder: computed(() => isLoadingOlder.value),
    loadOlder,
  };
};
