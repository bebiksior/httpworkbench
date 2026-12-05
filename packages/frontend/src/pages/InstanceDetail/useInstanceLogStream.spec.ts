import { createRenderer, defineComponent, nextTick, ref } from "vue";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { InstanceDetailResponse, Log } from "shared";
import { createLogSocket, parseStreamLog } from "./logSocket";
import { MAX_RETAINED_RECENT_LOGS } from "./logStreamState";
import {
  STREAM_FLUSH_INTERVAL_MS,
  useInstanceLogStream,
} from "./useInstanceLogStream";

const log: Log = {
  id: "log-1",
  instanceId: "instance-1",
  type: "http",
  timestamp: 1,
  address: "127.0.0.1",
  raw: "GET / HTTP/1.1",
};

describe("instance log stream helpers", () => {
  test("parses valid log messages and ignores protocol or invalid messages", () => {
    expect(parseStreamLog(JSON.stringify(log))).toEqual(log);
    expect(parseStreamLog("pong")).toBeUndefined();
    expect(parseStreamLog("not-json")).toBeUndefined();
  });
});

class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: FakeWebSocket[] = [];

  readonly url: string;
  readonly protocols?: string | string[];
  readyState = FakeWebSocket.CONNECTING;
  sent: string[] = [];
  onopen: ((event: Event) => unknown) | null = null;
  onmessage: ((event: MessageEvent) => unknown) | null = null;
  onerror: ((event: Event) => unknown) | null = null;
  onclose: ((event: CloseEvent) => unknown) | null = null;

  constructor(url: string, protocols?: string | string[]) {
    this.url = url;
    this.protocols = protocols;
    FakeWebSocket.instances.push(this);
  }

  open() {
    this.readyState = FakeWebSocket.OPEN;
    return this.onopen?.(new Event("open"));
  }

  message(data: string) {
    this.onmessage?.({ data } as MessageEvent);
  }

  send(data: string) {
    this.sent.push(data);
  }

  close() {
    if (this.readyState === FakeWebSocket.CLOSED) return;
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.({} as CloseEvent);
  }
}

const renderer = createRenderer<Record<string, never>, Record<string, never>>({
  patchProp: () => undefined,
  insert: () => undefined,
  remove: () => undefined,
  createElement: () => ({}),
  createText: () => ({}),
  createComment: () => ({}),
  setText: () => undefined,
  setElementText: () => undefined,
  parentNode: () => null,
  nextSibling: () => null,
});

const settle = async () => {
  for (let index = 0; index < 10; index += 1) {
    await nextTick();
  }
};

let visibilityChangeListener: EventListener | undefined;

const mountStream = (
  refetch = vi.fn(async () => ({ isSuccess: true })),
  options: Parameters<typeof useInstanceLogStream>[3] = {},
) => {
  const id = ref("instance-1");
  const detail = ref<InstanceDetailResponse>();
  let stream: ReturnType<typeof useInstanceLogStream> | undefined;
  const app = renderer.createApp(
    defineComponent({
      setup() {
        stream = useInstanceLogStream(id, detail, refetch, options);
        return () => null;
      },
    }),
  );
  app.mount({});
  return {
    app,
    detail,
    id,
    logs: () => stream?.logs,
    stream: () => stream,
    refetch,
  };
};

describe("instance log stream lifecycle", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    FakeWebSocket.instances = [];
    vi.stubGlobal("WebSocket", FakeWebSocket);
    vi.stubGlobal("window", {
      location: { protocol: "https:", host: "workbench.test" },
    });
    vi.stubGlobal("document", {
      visibilityState: "visible",
      addEventListener: vi.fn((type: string, listener: EventListener) => {
        if (type === "visibilitychange") {
          visibilityChangeListener = listener;
        }
      }),
      removeEventListener: vi.fn(),
    });
  });

  afterEach(() => {
    vi.clearAllTimers();
    visibilityChangeListener = undefined;
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  test("reconnects after a closed connection", () => {
    const { app } = mountStream();
    const first = FakeWebSocket.instances[0];
    expect(first).toBeDefined();
    first?.open();
    first?.close();

    vi.advanceTimersByTime(249);
    expect(FakeWebSocket.instances).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(FakeWebSocket.instances).toHaveLength(2);
    app.unmount();
  });

  test("reconnects when opening times out", () => {
    const { app } = mountStream();
    expect(FakeWebSocket.instances).toHaveLength(1);

    vi.advanceTimersByTime(10_000);

    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(FakeWebSocket.instances[0]?.readyState).toBe(FakeWebSocket.CLOSED);
    app.unmount();
  });

  test("reconnects when a heartbeat response times out", () => {
    const { app } = mountStream();
    const first = FakeWebSocket.instances[0];
    first?.open();
    expect(first?.sent).toEqual(["ping"]);

    vi.advanceTimersByTime(30_000);

    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(first?.readyState).toBe(FakeWebSocket.CLOSED);
    app.unmount();
  });

  test("resyncs on open and visibility recovery without interval polling", async () => {
    const { app, refetch } = mountStream();
    const socket = FakeWebSocket.instances[0];
    socket?.open();
    await settle();
    expect(refetch).toHaveBeenCalledTimes(1);

    socket?.message("pong");
    vi.advanceTimersByTime(15_000);
    expect(refetch).toHaveBeenCalledTimes(1);

    await visibilityChangeListener?.(new Event("visibilitychange"));
    expect(refetch).toHaveBeenCalledTimes(2);
    app.unmount();
  });

  test("clears logs on ID changes and closes everything on unmount", async () => {
    const { app, id, logs } = mountStream();
    const first = FakeWebSocket.instances[0];
    first?.open();
    first?.message(JSON.stringify(log));
    expect(logs()?.value).toEqual([log]);

    id.value = "instance-2";
    await nextTick();

    expect(logs()?.value).toEqual([]);
    expect(first?.readyState).toBe(FakeWebSocket.CLOSED);
    expect(FakeWebSocket.instances[1]?.url).toContain("instance-2");

    app.unmount();
    expect(FakeWebSocket.instances[1]?.readyState).toBe(FakeWebSocket.CLOSED);
    vi.advanceTimersByTime(60_000);
    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  test("batches bursts of streamed logs and drops them on ID changes", async () => {
    const { app, id, logs } = mountStream();
    const socket = FakeWebSocket.instances[0];
    socket?.open();
    socket?.message(JSON.stringify({ ...log, id: "first" }));
    socket?.message(JSON.stringify({ ...log, id: "second" }));
    socket?.message(JSON.stringify({ ...log, id: "third" }));
    expect(logs()?.value.map(({ id }) => id)).toEqual(["first"]);

    vi.advanceTimersByTime(STREAM_FLUSH_INTERVAL_MS);
    expect(logs()?.value.map(({ id }) => id)).toEqual([
      "third",
      "second",
      "first",
    ]);

    socket?.message(JSON.stringify({ ...log, id: "fourth" }));
    socket?.message(JSON.stringify({ ...log, id: "stale" }));
    id.value = "instance-2";
    await nextTick();
    vi.advanceTimersByTime(STREAM_FLUSH_INTERVAL_MS * 2);
    expect(logs()?.value).toEqual([]);
    app.unmount();
  });

  test("refreshes the older cursor before compacting streamed logs", async () => {
    const refetch = vi.fn();
    const loadOlderPage = vi.fn(async () => ({ logs: [] }));
    const { app, detail, logs, stream } = mountStream(refetch, {
      loadOlderPage,
    });
    const socket = FakeWebSocket.instances[0];
    detail.value = {
      instance: {
        id: "instance-1",
        ownerId: "owner",
        createdAt: 1,
        webhookIds: [],
        public: false,
        locked: false,
        routes: [],
        raw: "HTTP/1.1 200 OK\r\n\r\nok",
      },
      logs: Array.from({ length: 100 }, (_, index) => ({
        ...log,
        id: `initial-${index + 1}`,
      })),
      olderLogsCursor: "initial-cursor",
    };
    await nextTick();
    socket?.open();
    await settle();

    let finishCompaction: (() => void) | undefined;
    refetch.mockImplementationOnce(
      () =>
        new Promise<{ isSuccess: boolean }>((resolve) => {
          finishCompaction = () => resolve({ isSuccess: true });
        }),
    );

    for (let index = 1; index <= MAX_RETAINED_RECENT_LOGS + 1; index += 1) {
      socket?.message(JSON.stringify({ ...log, id: `log-${index}` }));
    }
    vi.advanceTimersByTime(STREAM_FLUSH_INTERVAL_MS);

    expect(logs()?.value).toHaveLength(MAX_RETAINED_RECENT_LOGS);
    expect(finishCompaction).toBeDefined();

    detail.value = {
      ...detail.value,
      logs: Array.from({ length: 100 }, (_, index) => ({
        ...log,
        id: `log-${MAX_RETAINED_RECENT_LOGS - 98 + index}`,
      })),
      olderLogsCursor: "refreshed-cursor",
    } as InstanceDetailResponse;
    finishCompaction?.();
    await nextTick();
    await nextTick();

    expect(logs()?.value).toHaveLength(100);
    expect(logs()?.value[0]?.id).toBe(`log-${MAX_RETAINED_RECENT_LOGS + 1}`);
    await stream()?.loadOlder();
    expect(loadOlderPage).toHaveBeenCalledWith("refreshed-cursor", undefined);
    app.unmount();
  });

  test("normalizes detail snapshots to newest-first order", async () => {
    const { app, detail, logs } = mountStream();
    detail.value = {
      instance: {
        id: "instance-1",
        ownerId: "owner",
        createdAt: 1,
        webhookIds: [],
        public: false,
        locked: false,
        routes: [],
        raw: "HTTP/1.1 200 OK\r\n\r\nok",
      },
      logs: [
        { ...log, id: "oldest" },
        { ...log, id: "newest" },
      ],
    };
    await nextTick();

    expect(logs()?.value.map((entry) => entry.id)).toEqual([
      "newest",
      "oldest",
    ]);
    app.unmount();
  });

  test("keeps streamed logs ahead of an older opening snapshot", async () => {
    let finishRefetch: (() => void) | undefined;
    const refetch = vi.fn(
      () =>
        new Promise<{ isSuccess: boolean }>((resolve) => {
          finishRefetch = () => resolve({ isSuccess: true });
        }),
    );
    const { app, detail, logs } = mountStream(refetch);
    const socket = FakeWebSocket.instances[0];
    socket?.open();
    socket?.message(JSON.stringify(log));

    detail.value = {
      instance: {
        id: "instance-1",
        ownerId: "owner",
        createdAt: 1,
        webhookIds: [],
        public: false,
        locked: false,
        routes: [],
        raw: "HTTP/1.1 200 OK\r\n\r\nok",
      },
      logs: [{ ...log, id: "snapshot-log" }],
    };
    await nextTick();

    finishRefetch?.();
    await nextTick();
    await nextTick();

    expect(logs()?.value.map(({ id }) => id)).toEqual([
      "log-1",
      "snapshot-log",
    ]);
    app.unmount();
  });

  test("appends older pages and preserves them across recent resyncs", async () => {
    const loadOlderPage = vi.fn(async () => ({
      logs: [
        { ...log, id: "oldest" },
        { ...log, id: "older" },
      ],
      olderLogsCursor: "next-page",
    }));
    const { app, detail, logs, stream } = mountStream(vi.fn(), {
      loadOlderPage,
    });
    const socket = FakeWebSocket.instances[0];
    socket?.open();
    detail.value = {
      instance: {
        id: "instance-1",
        ownerId: "owner",
        createdAt: 1,
        webhookIds: [],
        public: false,
        locked: false,
        routes: [],
        raw: "HTTP/1.1 200 OK\r\n\r\nok",
      },
      logs: [
        { ...log, id: "recent-1" },
        { ...log, id: "recent-2" },
      ],
      olderLogsCursor: "first-page",
    } as InstanceDetailResponse;
    await nextTick();

    await stream()?.loadOlder();
    expect(loadOlderPage).toHaveBeenCalledWith("first-page", undefined);
    expect(logs()?.value.map(({ id }) => id)).toEqual([
      "recent-2",
      "recent-1",
      "older",
      "oldest",
    ]);

    for (let index = 1; index <= MAX_RETAINED_RECENT_LOGS - 3; index += 1) {
      socket?.message(JSON.stringify({ ...log, id: `stream-${index}` }));
    }
    vi.advanceTimersByTime(STREAM_FLUSH_INTERVAL_MS);
    expect(logs()?.value).toHaveLength(MAX_RETAINED_RECENT_LOGS + 1);
    expect(
      logs()
        ?.value.slice(-2)
        .map(({ id }) => id),
    ).toEqual(["older", "oldest"]);

    detail.value = {
      ...detail.value,
      logs: [
        { ...log, id: "recent-2" },
        { ...log, id: "recent-3" },
      ],
      olderLogsCursor: "first-page",
    } as InstanceDetailResponse;
    await nextTick();

    expect(logs()?.value[0]?.id).toBe("recent-3");
    expect(
      logs()
        ?.value.slice(-2)
        .map(({ id }) => id),
    ).toEqual(["older", "oldest"]);
    expect(stream()?.hasOlderLogs.value).toBe(true);
    app.unmount();
  });

  const logRange = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, index) => ({
      ...log,
      id: `log-${from + index}`,
    }));
  const newestFirstIds = (from: number, to: number) =>
    logRange(from, to)
      .map(({ id }) => id)
      .reverse();
  const instance: InstanceDetailResponse["instance"] = {
    id: "instance-1",
    ownerId: "owner",
    createdAt: 1,
    webhookIds: [],
    public: false,
    locked: false,
    routes: [],
    raw: "HTTP/1.1 200 OK\r\n\r\nok",
  };
  const reconnect = async () => {
    FakeWebSocket.instances.at(-1)?.close();
    vi.advanceTimersByTime(250);
    FakeWebSocket.instances.at(-1)?.open();
    await settle();
    await nextTick();
  };

  test("replaces loaded history when a reconnect snapshot no longer reaches it", async () => {
    const loadOlderPage = vi.fn(async (cursor: string) =>
      cursor === "before-101"
        ? { logs: logRange(1, 100) }
        : { logs: logRange(201, 300), olderLogsCursor: "before-201" },
    );
    const refetch = vi.fn();
    const { app, detail, logs, stream } = mountStream(refetch, {
      loadOlderPage,
    });
    detail.value = {
      instance,
      logs: logRange(101, 200),
      olderLogsCursor: "before-101",
    };
    await nextTick();
    FakeWebSocket.instances[0]?.open();
    await settle();
    await stream()?.loadOlder();
    expect(logs()?.value.map(({ id }) => id)).toEqual(newestFirstIds(1, 200));
    expect(stream()?.hasOlderLogs.value).toBe(false);

    refetch.mockImplementation(() => {
      detail.value = {
        instance,
        logs: logRange(301, 400),
        olderLogsCursor: "before-301",
      };
    });
    await reconnect();

    expect(logs()?.value.map(({ id }) => id)).toEqual(newestFirstIds(301, 400));
    expect(stream()?.hasOlderLogs.value).toBe(true);
    await stream()?.loadOlder();
    expect(loadOlderPage).toHaveBeenLastCalledWith("before-301", undefined);
    expect(logs()?.value.map(({ id }) => id)).toEqual(newestFirstIds(201, 400));
    app.unmount();
  });

  test("holds a reconnect snapshot that no longer reaches the logs being read", async () => {
    const reading = ref(false);
    const loadOlderPage = vi.fn(async () => ({ logs: logRange(1, 100) }));
    const refetch = vi.fn();
    const { app, detail, logs, stream } = mountStream(refetch, {
      loadOlderPage,
      holdNewLogs: () => reading.value,
    });
    detail.value = {
      instance,
      logs: logRange(101, 200),
      olderLogsCursor: "before-101",
    };
    await nextTick();
    FakeWebSocket.instances[0]?.open();
    await settle();
    reading.value = true;
    await nextTick();

    refetch.mockImplementation(() => {
      detail.value = {
        instance,
        logs: logRange(301, 400),
        olderLogsCursor: "before-301",
      };
    });
    await reconnect();

    expect(logs()?.value.map(({ id }) => id)).toEqual(newestFirstIds(101, 200));
    expect(stream()?.heldLogs.value.map(({ id }) => id)).toEqual(
      newestFirstIds(301, 400),
    );
    await stream()?.loadOlder();
    expect(loadOlderPage).toHaveBeenCalledWith("before-101", undefined);

    refetch.mockImplementation(() => {
      detail.value = {
        instance,
        logs: logRange(311, 410),
        olderLogsCursor: "before-311",
      };
    });
    reading.value = false;
    await nextTick();
    await nextTick();
    await nextTick();

    expect(logs()?.value.map(({ id }) => id)).toEqual(newestFirstIds(311, 410));
    expect(stream()?.heldLogs.value).toEqual([]);
    expect(stream()?.hasOlderLogs.value).toBe(true);
    app.unmount();
  });

  const SNAPSHOT_SIZE = 100;
  const createLogServer = (newest: number) => {
    const server = { newest };
    const snapshot = (): InstanceDetailResponse => {
      const from = Math.max(1, server.newest - SNAPSHOT_SIZE + 1);
      return {
        instance,
        logs: logRange(from, server.newest),
        olderLogsCursor: from > 1 ? `before-${from}` : undefined,
      };
    };
    const loadOlderPage = vi.fn(async (cursor: string) => {
      const before = Number(cursor.slice("before-".length));
      const from = Math.max(1, before - SNAPSHOT_SIZE);
      return {
        logs: logRange(from, before - 1),
        olderLogsCursor: from > 1 ? `before-${from}` : undefined,
      };
    });
    return { server, snapshot, loadOlderPage };
  };

  test.each([
    { arrivesDuringRefetch: false, reading: false },
    { arrivesDuringRefetch: true, reading: false },
    { arrivesDuringRefetch: false, reading: true },
    { arrivesDuringRefetch: true, reading: true },
  ])(
    "keeps every log reachable after a reconnect gap (live arrival: $arrivesDuringRefetch, reading: $reading)",
    async ({ arrivesDuringRefetch, reading }) => {
      const { server, snapshot, loadOlderPage } = createLogServer(200);
      const isReading = ref(false);
      let lastNewest = 0;
      const refetch = vi.fn(async () => {
        if (arrivesDuringRefetch && server.newest > lastNewest) {
          FakeWebSocket.instances
            .at(-1)
            ?.message(
              JSON.stringify(logRange(server.newest, server.newest)[0]),
            );
        }
        // Mirrors TanStack Query keeping the same data object when a refetch returns what it already had.
        if (server.newest !== lastNewest) {
          lastNewest = server.newest;
          detail.value = snapshot();
        }
        return { isSuccess: true };
      });
      const { app, detail, logs, stream } = mountStream(refetch, {
        loadOlderPage,
        holdNewLogs: () => isReading.value,
      });
      await nextTick();
      FakeWebSocket.instances[0]?.open();
      await settle();
      await settle();
      await stream()?.loadOlder();
      expect(logs()?.value.map(({ id }) => id)).toEqual(newestFirstIds(1, 200));
      expect(stream()?.hasOlderLogs.value).toBe(false);

      isReading.value = reading;
      await nextTick();
      server.newest = 400;
      await reconnect();
      await settle();
      isReading.value = false;
      await settle();

      for (
        let page = 0;
        page < 10 && stream()?.hasOlderLogs.value === true;
        page += 1
      ) {
        await stream()?.loadOlder();
      }
      expect(stream()?.heldLogs.value).toEqual([]);
      expect(logs()?.value.map(({ id }) => id)).toEqual(newestFirstIds(1, 400));
      app.unmount();
    },
  );

  test("clears loaded history when an empty detail snapshot arrives", async () => {
    const { app, detail, logs } = mountStream();
    detail.value = {
      instance: {
        id: "instance-1",
        ownerId: "owner",
        createdAt: 1,
        webhookIds: [],
        public: false,
        locked: false,
        routes: [],
        raw: "HTTP/1.1 200 OK\r\n\r\nok",
      },
      logs: [{ ...log, id: "existing" }],
    };
    await nextTick();
    expect(logs()?.value).toHaveLength(1);

    detail.value = { ...detail.value, logs: [] };
    await nextTick();
    expect(logs()?.value).toEqual([]);
    app.unmount();
  });

  test("holds new logs while they are being read and adds them on release", async () => {
    const reading = ref(false);
    const { app, detail, logs, stream } = mountStream(vi.fn(), {
      holdNewLogs: () => reading.value,
    });
    const socket = FakeWebSocket.instances[0];
    detail.value = {
      instance: {
        id: "instance-1",
        ownerId: "owner",
        createdAt: 1,
        webhookIds: [],
        public: false,
        locked: false,
        routes: [],
        raw: "HTTP/1.1 200 OK\r\n\r\nok",
      },
      logs: [{ ...log, id: "recent" }],
    };
    await nextTick();
    reading.value = true;
    await nextTick();

    socket?.message(JSON.stringify({ ...log, id: "new-1" }));
    socket?.message(JSON.stringify({ ...log, id: "new-2" }));
    vi.advanceTimersByTime(STREAM_FLUSH_INTERVAL_MS);
    expect(logs()?.value.map(({ id }) => id)).toEqual(["recent"]);
    expect(stream()?.heldLogs.value.map(({ id }) => id)).toEqual([
      "new-2",
      "new-1",
    ]);

    reading.value = false;
    await nextTick();
    expect(logs()?.value.map(({ id }) => id)).toEqual([
      "new-2",
      "new-1",
      "recent",
    ]);
    expect(stream()?.heldLogs.value).toEqual([]);
    app.unmount();
  });

  test("loads older pages of the filtered type from where the recent logs end", async () => {
    const type = ref<"smtp" | undefined>(undefined);
    const loadOlderPage = vi.fn(async (cursor: string) => ({
      logs: [{ ...log, id: `older-${cursor}` }],
      olderLogsCursor: `after-${cursor}`,
    }));
    const { app, detail, logs, stream } = mountStream(vi.fn(), {
      loadOlderPage,
      olderLogsType: () => type.value,
    });
    detail.value = {
      instance: {
        id: "instance-1",
        ownerId: "owner",
        createdAt: 1,
        webhookIds: [],
        public: false,
        locked: false,
        routes: [],
        raw: "HTTP/1.1 200 OK\r\n\r\nok",
      },
      logs: [{ ...log, id: "recent" }],
      olderLogsCursor: "base",
    };
    await nextTick();
    await stream()?.loadOlder();
    expect(loadOlderPage).toHaveBeenLastCalledWith("base", undefined);

    type.value = "smtp";
    await nextTick();
    expect(logs()?.value.map(({ id }) => id)).toEqual(["recent"]);
    await stream()?.loadOlder();
    expect(loadOlderPage).toHaveBeenLastCalledWith("base", "smtp");
    expect(logs()?.value.map(({ id }) => id)).toEqual(["recent", "older-base"]);
    app.unmount();
  });

  test("opens the stream only once the instance is known to exist", async () => {
    const exists = ref(false);
    const { app } = mountStream(vi.fn(), { canStream: () => exists.value });
    expect(FakeWebSocket.instances).toHaveLength(0);
    vi.advanceTimersByTime(30_000);
    expect(FakeWebSocket.instances).toHaveLength(0);

    exists.value = true;
    await nextTick();
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(FakeWebSocket.instances[0]?.url).toContain("instance-1");
    app.unmount();
  });

  test("skips the visibility resync while the instance cannot stream", async () => {
    const exists = ref(false);
    const refetch = vi.fn(async () => ({ isSuccess: true }));
    const { app } = mountStream(refetch, { canStream: () => exists.value });

    await visibilityChangeListener?.(new Event("visibilitychange"));
    expect(refetch).not.toHaveBeenCalled();
    expect(FakeWebSocket.instances).toHaveLength(0);
    app.unmount();
  });

  test("requests one compaction while retention stays unresolved", async () => {
    const refetch = vi.fn(async () => ({ isSuccess: false }));
    const { app, detail, logs } = mountStream(refetch);
    detail.value = {
      instance,
      logs: logRange(1, 100),
      olderLogsCursor: "before-1",
    };
    await nextTick();
    const socket = FakeWebSocket.instances[0];
    socket?.open();
    await settle();
    expect(refetch).toHaveBeenCalledTimes(1);

    for (let index = 101; index <= MAX_RETAINED_RECENT_LOGS + 300; index += 1) {
      socket?.message(JSON.stringify({ ...log, id: `log-${index}` }));
      vi.advanceTimersByTime(STREAM_FLUSH_INTERVAL_MS);
      await settle();
    }

    expect(logs()?.value).toHaveLength(MAX_RETAINED_RECENT_LOGS);
    expect(refetch).toHaveBeenCalledTimes(2);
    app.unmount();
  });

  test("replaces an unchanged snapshot once when compacting", async () => {
    const refetch = vi.fn(async () => ({ isSuccess: true }));
    const { app, detail, logs, stream } = mountStream(refetch);
    detail.value = {
      instance,
      logs: logRange(1, 100),
      olderLogsCursor: "before-1",
    };
    await nextTick();
    const socket = FakeWebSocket.instances[0];
    socket?.open();
    await settle();

    for (let index = 101; index <= MAX_RETAINED_RECENT_LOGS + 1; index += 1) {
      socket?.message(JSON.stringify({ ...log, id: `log-${index}` }));
    }
    vi.advanceTimersByTime(STREAM_FLUSH_INTERVAL_MS);
    await settle();

    expect(refetch).toHaveBeenCalledTimes(2);
    expect(logs()?.value.map(({ id }) => id)).toEqual(newestFirstIds(1, 100));
    expect(stream()?.hasOlderLogs.value).toBe(true);
    vi.advanceTimersByTime(60_000);
    await settle();
    expect(refetch).toHaveBeenCalledTimes(2);
    app.unmount();
  });

  test("places logs streamed during a resync above its snapshot exactly once", async () => {
    let finishRefetch: (() => void) | undefined;
    const refetch = vi.fn(
      () =>
        new Promise<{ isSuccess: boolean }>((resolve) => {
          finishRefetch = () => resolve({ isSuccess: true });
        }),
    );
    const { app, detail, logs } = mountStream(refetch);
    const socket = FakeWebSocket.instances[0];
    socket?.open();
    socket?.message(JSON.stringify({ ...log, id: "streamed-1" }));
    socket?.message(JSON.stringify({ ...log, id: "streamed-2" }));

    detail.value = {
      instance,
      logs: [
        { ...log, id: "snapshot" },
        { ...log, id: "streamed-1" },
      ],
    };
    finishRefetch?.();
    await settle();
    vi.advanceTimersByTime(STREAM_FLUSH_INTERVAL_MS * 2);

    expect(logs()?.value.map(({ id }) => id)).toEqual([
      "streamed-2",
      "streamed-1",
      "snapshot",
    ]);
    app.unmount();
  });

  test("uses the guest token WebSocket subprotocol", () => {
    const { app } = mountStream(vi.fn(), {
      getWebSocketProtocols: () => ["guest-token.secret"],
    });
    expect(FakeWebSocket.instances[0]?.protocols).toEqual([
      "guest-token.secret",
    ]);
    app.unmount();
  });
});

describe("log socket", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    FakeWebSocket.instances = [];
    vi.stubGlobal("WebSocket", FakeWebSocket);
    vi.stubGlobal("window", {
      location: { protocol: "https:", host: "workbench.test" },
    });
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const createSocket = (onOpen = vi.fn(async () => undefined)) =>
    createLogSocket({ onOpen, onLog: vi.fn() });

  test("cannot be revived after dispose", () => {
    const socket = createSocket();
    socket.connect("instance-1");
    expect(FakeWebSocket.instances).toHaveLength(1);

    socket.dispose();
    socket.connect("instance-2");
    socket.ensureConnected();
    vi.advanceTimersByTime(60_000);

    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(FakeWebSocket.instances[0]?.readyState).toBe(FakeWebSocket.CLOSED);
  });

  test("leaves a pending reconnect to its backoff during health checks", () => {
    const socket = createSocket();
    socket.connect("instance-1");
    vi.advanceTimersByTime(9_900);
    FakeWebSocket.instances[0]?.close();

    vi.advanceTimersByTime(100);
    expect(FakeWebSocket.instances).toHaveLength(1);
    vi.advanceTimersByTime(150);
    expect(FakeWebSocket.instances).toHaveLength(2);
    socket.dispose();
  });

  test("contains a failing open handler", async () => {
    vi.useRealTimers();
    const onOpen = vi.fn(async () => {
      throw new Error("resync failed");
    });
    const socket = createSocket(onOpen);
    socket.connect("instance-1");
    FakeWebSocket.instances[0]?.open();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(FakeWebSocket.instances[0]?.sent).toEqual(["ping"]);
    socket.dispose();
  });
});
