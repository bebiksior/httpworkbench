import type { InstanceDetailResponse, Log } from "shared";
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
  loadOlderPage?: (cursor: string) => Promise<OlderLogsPage>;
  getWebSocketProtocols?: () => string[] | undefined;
  canStream?: () => boolean;
};

export const useInstanceLogStream = (
  instanceId: MaybeRefOrGetter<string>,
  detail: MaybeRefOrGetter<InstanceDetailResponse | undefined>,
  refetch: () => unknown,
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
  const logIds = new Set<string>();
  const olderLogsCursor = ref<string>();
  const isLoadingOlder = ref(false);
  const needsRetentionSnapshot = ref(false);

  let flushTimeout: ReturnType<typeof setTimeout> | undefined;
  let pendingStreamLogs: Log[] = [];
  let generation = 0;
  let paginationGeneration = 0;
  let hasLoadedOlderPages = false;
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
    const next = [...added.reverse(), ...recentLogs.value];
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

  const removeLogsById = (logs: readonly Log[]) => {
    if (logs.length === 0) {
      return;
    }
    const ids = new Set(logs.map((log) => log.id));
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
      const page = await options.loadOlderPage(cursor);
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
        await refetch();
        await nextTick();
        const snapshot = toValue(detail);
        if (
          generation === state.generation &&
          snapshot !== previousDetail &&
          snapshot?.instance.id === resolvedInstanceId.value
        ) {
          state.refreshed = true;
          removeLogsById(state.logs);
          if (state.replaceSnapshot) {
            replaceLogs(snapshot.logs);
            olderLogsCursor.value = snapshot.olderLogsCursor;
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
    },
    { immediate: true },
  );

  watch(
    () => ((options.canStream?.() ?? true) ? resolvedInstanceId.value : ""),
    (id) => socket.connect(id),
    { immediate: true },
  );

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
        } else {
          prependLogs(value.logs);
        }
        if (!hasLoadedOlderPages) {
          olderLogsCursor.value = value.olderLogsCursor;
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
    hasOlderLogs: computed(
      () =>
        !needsRetentionSnapshot.value && olderLogsCursor.value !== undefined,
    ),
    isLoadingOlder: computed(() => isLoadingOlder.value),
    loadOlder,
  };
};
