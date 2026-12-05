import type { Log } from "shared";

export const MAX_RETAINED_RECENT_LOGS = 500;

export type LogSnapshot = {
  logs: readonly Log[];
  olderLogsCursor?: string;
};

export type LogStreamState = {
  recent: Log[];
  older: Log[];
  held: Log[];
  olderCursor: string | undefined;
  baseCursor: string | undefined;
  hasLoadedOlderPages: boolean;
  heldLeaveGap: boolean;
  needsRetentionSnapshot: boolean;
};

export const createLogStreamState = (): LogStreamState => ({
  recent: [],
  older: [],
  held: [],
  olderCursor: undefined,
  baseCursor: undefined,
  hasLoadedOlderPages: false,
  heldLeaveGap: false,
  needsRetentionSnapshot: false,
});

const collectIds = (state: LogStreamState) => {
  const ids = new Set<string>();
  for (const list of [state.recent, state.older, state.held]) {
    for (const log of list) {
      ids.add(log.id);
    }
  }
  return ids;
};

const replaceWithSnapshot = (snapshot: LogSnapshot): LogStreamState => {
  const ids = new Set<string>();
  const recent: Log[] = [];
  for (let index = snapshot.logs.length - 1; index >= 0; index -= 1) {
    const log = snapshot.logs[index];
    if (log === undefined || ids.has(log.id)) {
      continue;
    }
    ids.add(log.id);
    recent.push(log);
    if (recent.length === MAX_RETAINED_RECENT_LOGS) {
      break;
    }
  }
  return {
    ...createLogStreamState(),
    recent,
    olderCursor: snapshot.olderLogsCursor,
    baseCursor: snapshot.olderLogsCursor,
  };
};

const commitRecent = (state: LogStreamState, next: Log[]): LogStreamState =>
  next.length > MAX_RETAINED_RECENT_LOGS
    ? {
        ...state,
        recent: next.slice(0, MAX_RETAINED_RECENT_LOGS),
        needsRetentionSnapshot: true,
      }
    : { ...state, recent: next };

export const prependLogs = (
  state: LogStreamState,
  logs: readonly Log[],
  hold: boolean,
): LogStreamState => {
  const ids = collectIds(state);
  const added: Log[] = [];
  for (const log of logs) {
    if (ids.has(log.id)) {
      continue;
    }
    ids.add(log.id);
    added.push(log);
  }
  if (added.length === 0) {
    return state;
  }
  added.reverse();
  if (hold) {
    const held = [...added, ...state.held];
    return held.length > MAX_RETAINED_RECENT_LOGS
      ? {
          ...state,
          held: held.slice(0, MAX_RETAINED_RECENT_LOGS),
          heldLeaveGap: true,
        }
      : { ...state, held };
  }
  return commitRecent(state, [...added, ...state.recent]);
};

export const releaseHeld = (state: LogStreamState): LogStreamState => {
  if (state.held.length === 0) {
    return state;
  }
  const next = commitRecent({ ...state, held: [] }, [
    ...state.held,
    ...state.recent,
  ]);
  return state.heldLeaveGap
    ? { ...next, heldLeaveGap: false, needsRetentionSnapshot: true }
    : next;
};

export const appendOlder = (
  state: LogStreamState,
  page: LogSnapshot,
): LogStreamState => {
  const ids = collectIds(state);
  const older = [...state.older];
  for (let index = page.logs.length - 1; index >= 0; index -= 1) {
    const log = page.logs[index];
    if (log === undefined || ids.has(log.id)) {
      continue;
    }
    ids.add(log.id);
    older.push(log);
  }
  return {
    ...state,
    older,
    olderCursor: page.olderLogsCursor,
    hasLoadedOlderPages: true,
  };
};

export const resetOlder = (state: LogStreamState): LogStreamState => ({
  ...state,
  older: [],
  olderCursor: state.baseCursor,
  hasLoadedOlderPages: false,
});

const filterPreservingRef = (
  logs: Log[],
  predicate: (log: Log) => boolean,
): Log[] => {
  const next = logs.filter(predicate);
  return next.length === logs.length ? logs : next;
};

export const removeByIds = (
  state: LogStreamState,
  ids: ReadonlySet<string>,
): LogStreamState => {
  if (ids.size === 0) {
    return state;
  }
  const keep = (log: Log) => !ids.has(log.id);
  const recent = filterPreservingRef(state.recent, keep);
  const older = filterPreservingRef(state.older, keep);
  const held = filterPreservingRef(state.held, keep);
  if (recent === state.recent && older === state.older && held === state.held) {
    return state;
  }
  return { ...state, recent, older, held };
};

export const leavesGap = (state: LogStreamState, snapshot: LogSnapshot) => {
  if (snapshot.olderLogsCursor === undefined) {
    return false;
  }
  const ids = collectIds(state);
  return !snapshot.logs.some((log) => ids.has(log.id));
};

const holdOverlappingSnapshot = (
  state: LogStreamState,
  snapshot: LogSnapshot,
): LogStreamState => {
  const visibleIds = new Set<string>();
  for (const list of [state.recent, state.older]) {
    for (const log of list) {
      visibleIds.add(log.id);
    }
  }
  const snapshotIds = new Set(snapshot.logs.map((log) => log.id));
  const newerHeld = state.held.filter((log) => !snapshotIds.has(log.id));
  const seen = new Set(visibleIds);
  for (const log of newerHeld) {
    seen.add(log.id);
  }
  const fromSnapshot: Log[] = [];
  for (let index = snapshot.logs.length - 1; index >= 0; index -= 1) {
    const log = snapshot.logs[index];
    if (log === undefined || seen.has(log.id)) {
      continue;
    }
    seen.add(log.id);
    fromSnapshot.push(log);
  }
  const held = [...newerHeld, ...fromSnapshot];
  return held.length > MAX_RETAINED_RECENT_LOGS
    ? {
        ...state,
        held: held.slice(0, MAX_RETAINED_RECENT_LOGS),
        heldLeaveGap: true,
      }
    : { ...state, held };
};

const reconcileCompleteSnapshot = (
  state: LogStreamState,
  snapshot: LogSnapshot,
  hold: boolean,
): LogStreamState => {
  const snapshotIds = new Set(snapshot.logs.map((log) => log.id));
  const inSnapshot = (log: Log) => snapshotIds.has(log.id);
  const recent = filterPreservingRef(state.recent, inSnapshot);
  const older = filterPreservingRef(state.older, inSnapshot);
  const held = filterPreservingRef(state.held, inSnapshot);

  if (
    (recent.length === 0 && older.length === 0) ||
    (!hold && state.hasLoadedOlderPages)
  ) {
    return replaceWithSnapshot(snapshot);
  }

  const reconciled: LogStreamState =
    recent === state.recent && older === state.older && held === state.held
      ? state
      : { ...state, recent, older, held };
  const merged = hold
    ? holdOverlappingSnapshot(reconciled, snapshot)
    : prependLogs(reconciled, snapshot.logs, false);
  return {
    ...merged,
    olderCursor: undefined,
    baseCursor: undefined,
    hasLoadedOlderPages: false,
  };
};

const mergeSnapshot = (
  state: LogStreamState,
  snapshot: LogSnapshot,
  options: { replace: boolean; hold: boolean },
): LogStreamState => {
  if (
    options.replace ||
    state.needsRetentionSnapshot ||
    snapshot.logs.length === 0 ||
    state.recent.length + state.older.length === 0
  ) {
    return replaceWithSnapshot(snapshot);
  }
  if (snapshot.olderLogsCursor === undefined) {
    return reconcileCompleteSnapshot(state, snapshot, options.hold);
  }
  if (leavesGap(state, snapshot)) {
    return options.hold
      ? { ...prependLogs(state, snapshot.logs, true), heldLeaveGap: true }
      : replaceWithSnapshot(snapshot);
  }
  if (options.hold) {
    return holdOverlappingSnapshot(state, snapshot);
  }
  const next = prependLogs(state, snapshot.logs, false);
  return next.hasLoadedOlderPages
    ? next
    : {
        ...next,
        olderCursor: snapshot.olderLogsCursor,
        baseCursor: snapshot.olderLogsCursor,
      };
};

export const applySnapshot = (
  state: LogStreamState,
  snapshot: LogSnapshot,
  options: { replace: boolean; hold: boolean; streamed: readonly Log[] },
): LogStreamState => {
  const streamedIds = new Set(options.streamed.map((log) => log.id));
  const merged = mergeSnapshot(
    removeByIds(state, streamedIds),
    snapshot,
    options,
  );
  return prependLogs(merged, options.streamed, options.hold);
};
