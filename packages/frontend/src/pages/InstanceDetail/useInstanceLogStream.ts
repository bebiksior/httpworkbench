import { type InstanceDetailResponse, type Log, LogSchema } from "shared";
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
import { apiPaths } from "@/api/paths";

const STREAM_OPEN_TIMEOUT_MS = 10_000;
const STREAM_HEARTBEAT_INTERVAL_MS = 10_000;
const STREAM_HEARTBEAT_TIMEOUT_MS = 25_000;
export const STREAM_FLUSH_INTERVAL_MS = 50;
export const MAX_RETAINED_RECENT_LOGS = 500;

type OlderLogsPage = {
  logs: Log[];
  olderLogsCursor?: string;
};

type InstanceLogStreamOptions = {
  loadOlderPage?: (cursor: string) => Promise<OlderLogsPage>;
  getWebSocketProtocols?: () => string[] | undefined;
};

export const parseStreamLog = (data: unknown): Log | undefined => {
  if (typeof data !== "string" || data === "pong") {
    return undefined;
  }
  try {
    const parsed = LogSchema.safeParse(JSON.parse(data));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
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

  let connection: WebSocket | undefined;
  let reconnectTimeout: ReturnType<typeof setTimeout> | undefined;
  let flushTimeout: ReturnType<typeof setTimeout> | undefined;
  let pendingStreamLogs: Log[] = [];
  let openTimeout: ReturnType<typeof setTimeout> | undefined;
  let healthInterval: ReturnType<typeof setInterval> | undefined;
  let reconnectAttempt = 0;
  let generation = 0;
  let paginationGeneration = 0;
  let lastHeartbeatAt = 0;
  let lastPingSentAt: number | undefined;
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

  const isStale = (id: string, expectedGeneration: number, ws?: WebSocket) =>
    generation !== expectedGeneration ||
    resolvedInstanceId.value !== id ||
    (ws !== undefined && connection !== ws);

  const clearReconnect = () => {
    if (reconnectTimeout !== undefined) {
      clearTimeout(reconnectTimeout);
      reconnectTimeout = undefined;
    }
  };

  const clearOpenTimeout = () => {
    if (openTimeout !== undefined) {
      clearTimeout(openTimeout);
      openTimeout = undefined;
    }
  };

  const closeConnection = () => {
    clearReconnect();
    clearOpenTimeout();
    if (connection !== undefined) {
      connection.onopen = null;
      connection.onmessage = null;
      connection.onerror = null;
      connection.onclose = null;
      connection.close();
      connection = undefined;
    }
    lastPingSentAt = undefined;
  };

  const sendHeartbeat = (
    ws: WebSocket,
    id: string,
    expectedGeneration: number,
  ) => {
    if (
      isStale(id, expectedGeneration, ws) ||
      ws.readyState !== WebSocket.OPEN
    ) {
      return;
    }
    lastPingSentAt = Date.now();
    ws.send("ping");
  };

  const openStream = (id: string) => {
    clearReconnect();
    clearOpenTimeout();
    const expectedGeneration = generation;
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const url = `${protocol}//${window.location.host}${apiPaths.instanceStream(id)}`;
    const protocols = options.getWebSocketProtocols?.();
    const ws =
      protocols === undefined
        ? new WebSocket(url)
        : new WebSocket(url, protocols);
    connection = ws;
    lastHeartbeatAt = Date.now();
    lastPingSentAt = undefined;

    const reconnect = () => {
      if (isStale(id, expectedGeneration, ws)) {
        return;
      }
      closeConnection();
      openStream(id);
    };

    openTimeout = setTimeout(() => {
      openTimeout = undefined;
      if (
        !isStale(id, expectedGeneration, ws) &&
        ws.readyState === WebSocket.CONNECTING
      ) {
        reconnect();
      }
    }, STREAM_OPEN_TIMEOUT_MS);

    ws.onopen = async () => {
      if (isStale(id, expectedGeneration, ws)) {
        ws.close();
        return;
      }
      clearOpenTimeout();
      reconnectAttempt = 0;
      lastHeartbeatAt = Date.now();
      sendHeartbeat(ws, id, expectedGeneration);
      await resyncLogs();
    };
    ws.onmessage = (message) => {
      if (isStale(id, expectedGeneration, ws)) {
        ws.close();
        return;
      }
      lastHeartbeatAt = Date.now();
      lastPingSentAt = undefined;
      const log = parseStreamLog(message.data);
      if (log !== undefined) {
        if (resyncState?.generation === expectedGeneration) {
          resyncState.logs.push(log);
        }
        queueStreamLog(log);
      }
    };
    ws.onerror = () => {
      if (!isStale(id, expectedGeneration, ws)) {
        ws.close();
      }
    };
    ws.onclose = () => {
      if (isStale(id, expectedGeneration, ws)) {
        return;
      }
      clearOpenTimeout();
      connection = undefined;
      lastPingSentAt = undefined;
      if (reconnectTimeout !== undefined || id === "") {
        return;
      }
      const delay = Math.min(10_000, 250 * 2 ** Math.min(reconnectAttempt, 6));
      reconnectAttempt += 1;
      reconnectTimeout = setTimeout(
        () => {
          reconnectTimeout = undefined;
          if (!isStale(id, expectedGeneration)) {
            openStream(id);
          }
        },
        Math.round(delay * (0.8 + Math.random() * 0.4)),
      );
    };
  };

  watch(
    resolvedInstanceId,
    (id) => {
      generation += 1;
      reconnectAttempt = 0;
      dropPendingStreamLogs();
      closeConnection();
      replaceLogs([]);
      olderLogsCursor.value = undefined;
      if (id !== "") {
        openStream(id);
      }
    },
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

  healthInterval = setInterval(() => {
    const id = resolvedInstanceId.value;
    if (id === "") return;
    if (connection === undefined) {
      openStream(id);
      return;
    }
    if (
      connection.readyState === WebSocket.CLOSING ||
      connection.readyState === WebSocket.CLOSED
    ) {
      closeConnection();
      openStream(id);
      return;
    }
    if (connection.readyState !== WebSocket.OPEN) return;

    const now = Date.now();
    if (
      lastPingSentAt !== undefined &&
      now - lastPingSentAt > STREAM_HEARTBEAT_TIMEOUT_MS
    ) {
      closeConnection();
      openStream(id);
    } else if (
      lastPingSentAt === undefined &&
      now - lastHeartbeatAt >= STREAM_HEARTBEAT_INTERVAL_MS
    ) {
      sendHeartbeat(connection, id, generation);
    }
  }, STREAM_HEARTBEAT_INTERVAL_MS);

  const onVisibilityChange = async () => {
    if (
      document.visibilityState !== "visible" ||
      resolvedInstanceId.value === ""
    ) {
      return;
    }
    await resyncLogs();
    if (connection === undefined) {
      openStream(resolvedInstanceId.value);
    }
  };
  document.addEventListener("visibilitychange", onVisibilityChange);

  onBeforeUnmount(() => {
    generation += 1;
    dropPendingStreamLogs();
    if (healthInterval !== undefined) clearInterval(healthInterval);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    closeConnection();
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
