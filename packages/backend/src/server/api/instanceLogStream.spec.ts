import {
  afterEach,
  beforeEach,
  describe,
  expect,
  type Mock,
  spyOn,
  test,
} from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Elysia } from "elysia";
import type { Instance } from "shared";
import {
  addInstance,
  addUser,
  closeDb,
  deleteInstance,
  getDb,
  initDb,
} from "../../storage";
import { instances } from "../../storage/schema";

process.env.JWT_SECRET = "instance-log-stream-test-secret";

const authModule = await import("../auth");
const guestAccessModule = await import("../guestAccess");
const { issueAuthToken } = authModule;
const { broadcastLog, closeLogStreams } =
  await import("../instances/logStream");
const { runInstanceMaintenance } = await import("../instances/maintenance");
const { createGuestInstance } = await import("../instances/guestService");
const { deleteOwnedInstance, setInstanceLocked, setInstancePublic } =
  await import("../instances/service");
const { instanceLogStreamRoutes } = await import("./instanceLogStream");

const ownerId = "owner-1";
let dataDir = "";
const startServer = () => new Elysia().use(instanceLogStreamRoutes).listen(0);
let server: ReturnType<typeof startServer> | undefined;
let spies: Array<Mock<(...args: never[]) => unknown>> = [];

const createInstance = (overrides: Partial<Instance> = {}): Instance =>
  addInstance({
    id: "inst-1",
    ownerId,
    createdAt: Date.now(),
    webhookIds: [],
    public: false,
    locked: false,
    raw: "HTTP/1.1 200 OK\r\n\r\nok",
    routes: [],
    ...overrides,
  });

const duringAccountAuth = (change: () => void) => {
  const original = authModule.resolveOptionalAccess;
  spies.push(
    spyOn(authModule, "resolveOptionalAccess").mockImplementation(
      async (...args) => {
        const access = await original(...args);
        change();
        return access;
      },
    ),
  );
};

const duringGuestAuth = (change: () => void) => {
  const original = guestAccessModule.authenticateGuestInstance;
  spies.push(
    spyOn(guestAccessModule, "authenticateGuestInstance").mockImplementation(
      async (...args) => {
        const authenticated = await original(...args);
        change();
        return authenticated;
      },
    ),
  );
};

type StreamResult = { opened: boolean; closeCode: number; logs: string[] };

// Opens the stream, broadcasts a log once it is open, and reports what the
// client saw until the server closes the socket or the log arrives.
const streamOnce = (
  instanceId: string,
  options: { headers?: Record<string, string>; protocols?: string[] } = {},
) =>
  new Promise<StreamResult>((resolve) => {
    const result: StreamResult = { opened: false, closeCode: 0, logs: [] };
    const ws = new WebSocket(
      `ws://127.0.0.1:${server?.server?.port}/api/instances/${instanceId}/stream`,
      options,
    );
    ws.onopen = () => {
      result.opened = true;
      setTimeout(() => {
        broadcastLog({
          id: crypto.randomUUID(),
          instanceId,
          type: "http",
          timestamp: Date.now(),
          address: "127.0.0.1",
          raw: "GET /private HTTP/1.1",
        });
      }, 50);
    };
    ws.onmessage = (event) => {
      result.logs.push(String(event.data));
      ws.close();
    };
    ws.onclose = (event) => {
      result.closeCode = event.code;
      resolve(result);
    };
  });

describe("instance log stream access", () => {
  beforeEach(() => {
    dataDir = mkdtempSync(path.join(tmpdir(), "httpworkbench-log-stream-"));
    const result = initDb({ dataDir, reset: true });
    if (result.kind === "error") {
      throw result.error;
    }
    addUser({ id: ownerId, googleId: "google-1", createdAt: 1 });
    server = startServer();
  });

  afterEach(() => {
    for (const spy of spies) {
      spy.mockRestore();
    }
    spies = [];
    server?.stop(true);
    server = undefined;
    closeDb();
    rmSync(dataDir, { recursive: true, force: true });
  });

  test("streams logs to a viewer whose access holds", async () => {
    createInstance({ public: true });

    const result = await streamOnce("inst-1");

    expect(result.logs).toHaveLength(1);
  });

  test("drops an anonymous viewer of an instance unpublished mid-upgrade", async () => {
    createInstance({ public: true });
    duringAccountAuth(() => {
      setInstancePublic({ instanceId: "inst-1", ownerId, public: false });
    });

    const result = await streamOnce("inst-1");

    expect(result).toMatchObject({ closeCode: 1008, logs: [] });
  });

  test("drops the owner when the instance is deleted mid-upgrade", async () => {
    createInstance();
    const token = await issueAuthToken(ownerId);
    duringAccountAuth(() => {
      deleteOwnedInstance({ instanceId: "inst-1", ownerId });
    });

    const result = await streamOnce("inst-1", {
      headers: { authorization: `Bearer ${token}` },
    });

    expect(result).toMatchObject({ closeCode: 1008, logs: [] });
  });

  test("drops the owner when the instance expires mid-upgrade", async () => {
    createInstance({ expiresAt: Date.now() + 60_000 });
    const token = await issueAuthToken(ownerId);
    duringAccountAuth(() => {
      getDb()
        .update(instances)
        .set({ expiresAt: Date.now() - 1 })
        .run();
      runInstanceMaintenance(Date.now());
    });

    const result = await streamOnce("inst-1", {
      headers: { authorization: `Bearer ${token}` },
    });

    expect(result).toMatchObject({ closeCode: 1008, logs: [] });
  });

  test("keeps streaming when the instance is locked mid-upgrade", async () => {
    createInstance();
    const token = await issueAuthToken(ownerId);
    duringAccountAuth(() => {
      setInstanceLocked({ instanceId: "inst-1", ownerId, locked: true });
    });

    const result = await streamOnce("inst-1", {
      headers: { authorization: `Bearer ${token}` },
    });

    expect(result.logs).toHaveLength(1);
  });

  test("drops a guest whose instance is deleted mid-upgrade", async () => {
    const created = await createGuestInstance("HTTP/1.1 200 OK\n\nguest");
    if (!created.ok) {
      throw new Error("guest instance was not created");
    }
    const { instance, token } = created.value;
    duringGuestAuth(() => {
      deleteInstance(instance.id);
      closeLogStreams(instance.id);
    });

    const result = await streamOnce(instance.id, {
      protocols: [`guest-token.${token}`],
    });

    expect(result).toMatchObject({ closeCode: 1008, logs: [] });
  });
});
