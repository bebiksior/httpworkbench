import type { Log } from "shared";
import { describe, expect, test } from "vitest";
import {
  appendOlder,
  applySnapshot,
  createLogStreamState,
  leavesGap,
  type LogStreamState,
  MAX_RETAINED_RECENT_LOGS,
  prependLogs,
  releaseHeld,
  removeByIds,
  resetOlder,
} from "./logStreamState";

const entry = (id: string): Log => ({
  id,
  instanceId: "instance-1",
  type: "http",
  timestamp: 1,
  address: "127.0.0.1",
  raw: "GET / HTTP/1.1",
});
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) =>
    entry(`log-${from + index}`),
  );
const ids = (logs: readonly Log[]) => logs.map(({ id }) => id);
const newestFirst = (from: number, to: number) =>
  ids(range(from, to)).reverse();
const withRecent = (from: number, to: number, cursor?: string) =>
  applySnapshot(
    createLogStreamState(),
    { logs: range(from, to), olderLogsCursor: cursor },
    { replace: false, hold: false, streamed: [] },
  );
const apply = (
  state: LogStreamState,
  logs: Log[],
  cursor: string | undefined,
  options: { replace?: boolean; hold?: boolean; streamed?: Log[] } = {},
) =>
  applySnapshot(
    state,
    { logs, olderLogsCursor: cursor },
    {
      replace: options.replace ?? false,
      hold: options.hold ?? false,
      streamed: options.streamed ?? [],
    },
  );

describe("applySnapshot", () => {
  test("loads a first snapshot newest-first with its cursor", () => {
    const state = withRecent(1, 3, "before-1");
    expect(ids(state.recent)).toEqual(newestFirst(1, 3));
    expect(state.olderCursor).toBe("before-1");
    expect(state.baseCursor).toBe("before-1");
  });

  test("drops duplicate ids and caps a snapshot at the retention limit", () => {
    const state = apply(
      createLogStreamState(),
      [...range(1, MAX_RETAINED_RECENT_LOGS + 10), entry("log-5")],
      undefined,
    );
    expect(state.recent).toHaveLength(MAX_RETAINED_RECENT_LOGS);
    expect(state.recent[0]?.id).toBe("log-5");
    expect(state.needsRetentionSnapshot).toBe(false);
  });

  test("prepends a snapshot that overlaps the logs already shown", () => {
    const state = apply(withRecent(1, 3, "before-1"), range(2, 5), "before-2");
    expect(ids(state.recent)).toEqual(newestFirst(1, 5));
    expect(state.olderCursor).toBe("before-2");
  });

  test("keeps the loaded older cursor when a snapshot overlaps", () => {
    const loaded = appendOlder(withRecent(101, 200, "before-101"), {
      logs: range(1, 100),
      olderLogsCursor: "before-1",
    });
    const state = apply(loaded, range(150, 250), "before-150");
    expect(state.olderCursor).toBe("before-1");
    expect(ids(state.older)).toEqual(newestFirst(1, 100));
  });

  test("replaces logs a gapped snapshot no longer reaches", () => {
    const state = apply(withRecent(1, 100, "before-1"), range(301, 400), "x");
    expect(ids(state.recent)).toEqual(newestFirst(301, 400));
    expect(state.olderCursor).toBe("x");
  });

  test("holds a gapped snapshot while reading and remembers the gap", () => {
    const state = apply(withRecent(1, 100, "before-1"), range(301, 400), "x", {
      hold: true,
    });
    expect(ids(state.recent)).toEqual(newestFirst(1, 100));
    expect(ids(state.held)).toEqual(newestFirst(301, 400));
    expect(state.heldLeaveGap).toBe(true);
    expect(state.olderCursor).toBe("before-1");
  });

  test("clears every log on an empty snapshot", () => {
    const state = apply(withRecent(1, 3), [], undefined);
    expect(state.recent).toEqual([]);
  });

  test("reconciles cleared logs when a complete cursorless snapshot arrives", () => {
    const state = apply(withRecent(1, 2), [entry("log-3")], undefined, {
      streamed: [entry("log-4")],
    });
    expect(ids(state.recent)).toEqual(["log-4", "log-3"]);
    expect(state.older).toEqual([]);
    expect(state.olderCursor).toBeUndefined();
  });

  test("keeps held logs held when an overlapping reconnect snapshot arrives while reading", () => {
    const reading = prependLogs(
      withRecent(10, 12, "before-10"),
      [entry("log-14")],
      true,
    );
    const state = apply(reading, range(11, 14), "before-11", { hold: true });
    expect(ids(state.recent)).toEqual(newestFirst(10, 12));
    expect(ids(state.held)).toEqual(["log-14", "log-13"]);
    expect(state.olderCursor).toBe("before-10");
  });

  test("replaces when forced or when retention needs a fresh snapshot", () => {
    expect(
      ids(
        apply(withRecent(1, 3), range(3, 4), undefined, { replace: true })
          .recent,
      ),
    ).toEqual(newestFirst(3, 4));
    const flagged = { ...withRecent(1, 3), needsRetentionSnapshot: true };
    const state = apply(flagged, range(3, 4), "c");
    expect(ids(state.recent)).toEqual(newestFirst(3, 4));
    expect(state.needsRetentionSnapshot).toBe(false);
  });

  test("puts logs streamed during the resync above the snapshot", () => {
    const streamed = [entry("live-1"), entry("live-2")];
    const state = apply(
      prependLogs(withRecent(1, 2), [entry("live-1")], false),
      [...range(1, 3), entry("live-1")],
      undefined,
      { streamed },
    );
    expect(ids(state.recent)).toEqual([
      "live-2",
      "live-1",
      "log-3",
      "log-2",
      "log-1",
    ]);
  });

  test("ignores streamed logs when deciding whether the snapshot leaves a gap", () => {
    const streamed = [entry("live")];
    const base = prependLogs(withRecent(1, 10, "before-1"), streamed, false);
    const state = apply(
      base,
      [...range(301, 310), entry("live")],
      "before-301",
      {
        streamed,
      },
    );
    expect(ids(state.recent)).toEqual(["live", ...newestFirst(301, 310)]);
  });
});

describe("prependLogs", () => {
  test("adds new logs newest-first and skips known ids", () => {
    const state = prependLogs(
      withRecent(1, 2),
      [entry("log-2"), entry("log-3")],
      false,
    );
    expect(ids(state.recent)).toEqual(newestFirst(1, 3));
  });

  test("returns the same state when nothing is new", () => {
    const state = withRecent(1, 2);
    expect(prependLogs(state, [entry("log-1")], false)).toBe(state);
  });

  test("flags retention when the recent logs overflow", () => {
    const state = prependLogs(
      withRecent(1, MAX_RETAINED_RECENT_LOGS),
      [entry("overflow")],
      false,
    );
    expect(state.recent).toHaveLength(MAX_RETAINED_RECENT_LOGS);
    expect(state.recent[0]?.id).toBe("overflow");
    expect(state.needsRetentionSnapshot).toBe(true);
  });

  test("holds new logs and records a gap when the held logs overflow", () => {
    const held = prependLogs(withRecent(1, 1), [entry("new")], true);
    expect(ids(held.recent)).toEqual(["log-1"]);
    expect(ids(held.held)).toEqual(["new"]);
    expect(held.heldLeaveGap).toBe(false);

    const overflow = prependLogs(
      held,
      range(2, MAX_RETAINED_RECENT_LOGS + 1),
      true,
    );
    expect(overflow.held).toHaveLength(MAX_RETAINED_RECENT_LOGS);
    expect(overflow.heldLeaveGap).toBe(true);
  });
});

describe("releaseHeld", () => {
  test("moves held logs above the recent logs", () => {
    const state = releaseHeld(
      prependLogs(withRecent(1, 1), [entry("new")], true),
    );
    expect(ids(state.recent)).toEqual(["new", "log-1"]);
    expect(state.held).toEqual([]);
    expect(state.needsRetentionSnapshot).toBe(false);
  });

  test("flags retention when the held logs left a gap", () => {
    const state = releaseHeld({
      ...prependLogs(withRecent(1, 1), [entry("new")], true),
      heldLeaveGap: true,
    });
    expect(state.heldLeaveGap).toBe(false);
    expect(state.needsRetentionSnapshot).toBe(true);
  });

  test("returns the same state when nothing is held", () => {
    const state = withRecent(1, 1);
    expect(releaseHeld(state)).toBe(state);
  });
});

describe("older pages", () => {
  test("appends pages below the recent logs and moves the cursor", () => {
    const state = appendOlder(withRecent(3, 4, "before-3"), {
      logs: [...range(1, 2), entry("log-3")],
      olderLogsCursor: undefined,
    });
    expect(ids(state.older)).toEqual(newestFirst(1, 2));
    expect(state.olderCursor).toBeUndefined();
    expect(state.hasLoadedOlderPages).toBe(true);
  });

  test("replaces when a cursorless snapshot follows loaded pages", () => {
    const loaded = appendOlder(withRecent(3, 4, "before-3"), {
      logs: range(1, 2),
    });
    const state = apply(loaded, range(4, 5), undefined);
    expect(ids(state.recent)).toEqual(newestFirst(4, 5));
    expect(state.older).toEqual([]);
  });

  test("resets loaded pages back to the base cursor", () => {
    const loaded = appendOlder(withRecent(3, 4, "before-3"), {
      logs: range(1, 2),
      olderLogsCursor: "before-1",
    });
    const state = resetOlder(loaded);
    expect(state.older).toEqual([]);
    expect(state.olderCursor).toBe("before-3");
    expect(state.hasLoadedOlderPages).toBe(false);
  });
});

describe("removeByIds", () => {
  test("removes matching logs from every list", () => {
    const loaded = appendOlder(
      prependLogs(withRecent(3, 4, "before-3"), [entry("held")], true),
      { logs: range(1, 2) },
    );
    const state = removeByIds(loaded, new Set(["log-4", "log-1", "held"]));
    expect(ids(state.recent)).toEqual(["log-3"]);
    expect(ids(state.older)).toEqual(["log-2"]);
    expect(state.held).toEqual([]);
  });

  test("returns the same state for no ids and preserves unchanged list references", () => {
    const loaded = appendOlder(withRecent(3, 4, "before-3"), {
      logs: range(1, 2),
      olderLogsCursor: "before-1",
    });
    expect(removeByIds(loaded, new Set())).toBe(loaded);
    const afterRecentRemoval = removeByIds(loaded, new Set(["log-4"]));
    expect(afterRecentRemoval.older).toBe(loaded.older);
    expect(afterRecentRemoval.held).toBe(loaded.held);
    expect(removeByIds(loaded, new Set(["missing"]))).toBe(loaded);
  });
});

describe("leavesGap", () => {
  test("only reports a gap when older logs exist and nothing overlaps", () => {
    const state = withRecent(1, 3);
    expect(leavesGap(state, { logs: range(10, 12) })).toBe(false);
    expect(
      leavesGap(state, { logs: range(10, 12), olderLogsCursor: "c" }),
    ).toBe(true);
    expect(leavesGap(state, { logs: range(3, 12), olderLogsCursor: "c" })).toBe(
      false,
    );
  });
});
