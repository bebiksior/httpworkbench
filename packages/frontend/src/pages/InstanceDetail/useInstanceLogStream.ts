import { useEventListener } from "@vueuse/core";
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
import {
  appendOlder,
  applySnapshot,
  createLogStreamState,
  type LogSnapshot,
  type LogStreamState,
  prependLogs,
  releaseHeld,
  resetOlder,
} from "./logStreamState";

export const STREAM_FLUSH_INTERVAL_MS = 50;

type InstanceLogStreamOptions = {
  loadOlderPage?: (
    cursor: string,
    type: LogType | undefined,
  ) => Promise<LogSnapshot>;
  getWebSocketProtocols?: () => string[] | undefined;
  canStream?: () => boolean;
  holdNewLogs?: () => boolean;
  olderLogsType?: () => LogType | undefined;
};

type Resync = {
  generation: number;
  streamed: Log[];
  replace: boolean;
  ingested: boolean;
  promise: Promise<void>;
};

export const useInstanceLogStream = (
  instanceId: MaybeRefOrGetter<string>,
  detail: MaybeRefOrGetter<InstanceDetailResponse | undefined>,
  refetch: () => Promise<{ isSuccess: boolean }>,
  options: InstanceLogStreamOptions = {},
) => {
  const resolvedInstanceId = computed(() => toValue(instanceId));
  const state = shallowRef<LogStreamState>(createLogStreamState());
  const isLoadingOlder = ref(false);
  const isHolding = () => options.holdNewLogs?.() === true;

  let flushTimeout: ReturnType<typeof setTimeout> | undefined;
  let pendingStreamLogs: Log[] = [];
  let generation = 0;
  let paginationGeneration = 0;
  let resync: Resync | undefined;

  const activeResync = () =>
    resync?.generation === generation ? resync : undefined;

  const commit = (next: LogStreamState) => {
    const wasFlagged = state.value.needsRetentionSnapshot;
    if (
      next.older !== state.value.older ||
      next.olderCursor !== state.value.olderCursor
    ) {
      paginationGeneration += 1;
      isLoadingOlder.value = false;
    }
    state.value = next;
    if (!wasFlagged && next.needsRetentionSnapshot) {
      void resyncLogs(true);
    }
  };

  const ingestSnapshot = (
    snapshot: InstanceDetailResponse | undefined,
    replace: boolean,
  ) => {
    if (snapshot?.instance.id !== resolvedInstanceId.value) {
      return;
    }
    const current = activeResync();
    const streamed = current?.streamed ?? [];
    if (streamed.length > 0) {
      const ids = new Set(streamed.map((log) => log.id));
      pendingStreamLogs = pendingStreamLogs.filter((log) => !ids.has(log.id));
    }
    if (current !== undefined) {
      current.ingested = true;
    }
    commit(
      applySnapshot(state.value, snapshot, {
        replace: replace || current?.replace === true,
        hold: isHolding(),
        streamed,
      }),
    );
  };

  function resyncLogs(replace = false): Promise<void> {
    const shouldReplace = replace || state.value.needsRetentionSnapshot;
    const existing = activeResync();
    if (existing !== undefined) {
      existing.replace ||= shouldReplace;
      return existing.promise;
    }

    const current: Resync = {
      generation,
      streamed: [],
      replace: shouldReplace,
      ingested: false,
      promise: Promise.resolve(),
    };
    resync = current;
    current.promise = (async () => {
      try {
        const result = await refetch();
        await nextTick();
        if (
          generation === current.generation &&
          !current.ingested &&
          current.replace &&
          result.isSuccess
        ) {
          ingestSnapshot(toValue(detail), true);
        }
      } catch {
        // Refetch errors are surfaced through the query state.
      } finally {
        if (resync === current) {
          resync = undefined;
        }
        if (
          generation === current.generation &&
          current.ingested &&
          state.value.needsRetentionSnapshot
        ) {
          void resyncLogs(true);
        }
      }
    })();
    return current.promise;
  }

  const loadOlder = async () => {
    const cursor = state.value.olderCursor;
    if (
      cursor === undefined ||
      isLoadingOlder.value ||
      state.value.needsRetentionSnapshot ||
      options.loadOlderPage === undefined
    ) {
      return;
    }

    const expectedGeneration = generation;
    const expectedPaginationGeneration = paginationGeneration;
    const isCurrent = () =>
      generation === expectedGeneration &&
      paginationGeneration === expectedPaginationGeneration;
    isLoadingOlder.value = true;
    try {
      const page = await options.loadOlderPage(
        cursor,
        options.olderLogsType?.(),
      );
      if (isCurrent()) {
        state.value = appendOlder(state.value, page);
      }
    } finally {
      if (isCurrent()) {
        isLoadingOlder.value = false;
      }
    }
  };

  const flushStreamLogs = () => {
    const logs = pendingStreamLogs;
    pendingStreamLogs = [];
    commit(prependLogs(state.value, logs, isHolding()));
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
      activeResync()?.streamed.push(log);
      queueStreamLog(log);
    },
  });

  watch(
    resolvedInstanceId,
    () => {
      generation += 1;
      paginationGeneration += 1;
      isLoadingOlder.value = false;
      dropPendingStreamLogs();
      state.value = createLogStreamState();
    },
    { immediate: true },
  );

  watch(
    () => toValue(detail),
    (snapshot) => ingestSnapshot(snapshot, false),
    { immediate: true },
  );

  watch(isHolding, (holding) => {
    if (!holding) {
      commit(releaseHeld(state.value));
    }
  });

  watch(
    () => options.olderLogsType?.(),
    () => commit(resetOlder(state.value)),
  );

  const streamTarget = computed(() =>
    (options.canStream?.() ?? true) ? resolvedInstanceId.value : "",
  );
  watch(streamTarget, (id) => socket.connect(id), { immediate: true });

  useEventListener(document, "visibilitychange", async () => {
    if (document.visibilityState !== "visible" || streamTarget.value === "") {
      return;
    }
    await resyncLogs();
    socket.ensureConnected();
  });

  onBeforeUnmount(() => {
    generation += 1;
    dropPendingStreamLogs();
    socket.dispose();
  });

  return {
    logs: computed(() => [...state.value.recent, ...state.value.older]),
    heldLogs: computed(() => state.value.held),
    hasOlderLogs: computed(
      () =>
        !state.value.needsRetentionSnapshot &&
        state.value.olderCursor !== undefined,
    ),
    isLoadingOlder: computed(() => isLoadingOlder.value),
    loadOlder,
  };
};
