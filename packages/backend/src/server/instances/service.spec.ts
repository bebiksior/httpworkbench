import {
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  GuestManagementTokenSchema,
  GUEST_MAX_ACTIVE_INSTANCES,
  GUEST_OWNER_ID,
} from "shared";
import { instancePolicies } from "../../config";
import {
  addMailbox,
  addWebhook,
  closeDb,
  deleteInstance,
  getDb,
  getInstanceById,
  initDb,
} from "../../storage";
import { instances } from "../../storage/schema";

process.env.JWT_SECRET = "instance-service-test-secret";

const {
  createInstance,
  deleteInstanceRoute,
  replaceInstance,
  setInstancePublic,
  setInstanceRoute,
} = await import("./service");
const { subscribeToLogStream } = await import("./logStream");
const { createGuestInstance, replaceGuestInstance } =
  await import("./guestService");

const validRaw = "HTTP/1.1 200 OK\nContent-Type: text/plain\n\nhello";
const originalInstanceLimit = instancePolicies.maxInstancesPerOwner;
const originalDefaultTtlMs = instancePolicies.defaultTtlMs;
let dataDir = "";

const addOwnedWebhook = (id: string, ownerId: string) =>
  addWebhook({
    id,
    ownerId,
    name: id,
    url: "https://discord.com/api/webhooks/123/token",
    createdAt: 1,
  });

describe("instance service", () => {
  beforeEach(() => {
    dataDir = mkdtempSync(path.join(tmpdir(), "httpworkbench-service-"));
    const result = initDb({ dataDir, reset: true });
    if (result.kind === "error") {
      throw result.error;
    }
    instancePolicies.maxInstancesPerOwner = undefined;
  });

  afterEach(() => {
    instancePolicies.maxInstancesPerOwner = originalInstanceLimit;
    instancePolicies.defaultTtlMs = originalDefaultTtlMs;
    closeDb();
    rmSync(dataDir, { recursive: true, force: true });
  });

  test.each([undefined, 14 * 24 * 60 * 60 * 1000])(
    "uses the configured expiry when no TTL is supplied (%s)",
    (ttlMs) => {
      instancePolicies.defaultTtlMs = ttlMs;
      const result = createInstance({ ownerId: "owner-1", raw: validRaw });
      if (!result.ok) {
        throw new Error(result.error.message);
      }
      expect(result.value.expiresAt).toBe(
        ttlMs === undefined ? undefined : result.value.createdAt + ttlMs,
      );
    },
  );

  test("drops live log viewers when an instance stops being public", () => {
    const created = createInstance({ ownerId: "owner-1", raw: validRaw });
    if (!created.ok) {
      throw new Error(created.error.message);
    }
    const instanceId = created.value.id;
    setInstancePublic({ instanceId, ownerId: "owner-1", public: true });
    const viewer = { readyState: 1, send: mock(), close: mock() };
    subscribeToLogStream(instanceId, viewer);

    setInstancePublic({ instanceId, ownerId: "owner-1", public: true });
    expect(viewer.close).not.toHaveBeenCalled();

    setInstancePublic({ instanceId, ownerId: "owner-1", public: false });
    expect(viewer.close).toHaveBeenCalledWith(1008, "Instance access changed");
  });

  test("normalizes raw responses and persists owned webhooks", () => {
    addOwnedWebhook("webhook-1", "owner-1");

    const result = createInstance({
      ownerId: "owner-1",
      raw: validRaw,
      webhookIds: ["webhook-1"],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.value.raw).toBe(
      "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\n\r\nhello",
    );
    expect(result.value.webhookIds).toEqual(["webhook-1"]);
    expect("kind" in result.value).toBe(false);
  });

  test("creates token-protected guests and enforces the smaller raw limit", async () => {
    const created = await createGuestInstance(validRaw);
    expect(created.ok).toBe(true);
    if (!created.ok) {
      return;
    }
    expect(
      GuestManagementTokenSchema.safeParse(created.value.token).success,
    ).toBe(true);
    expect(getInstanceById(created.value.instance.id)).toEqual(
      created.value.instance,
    );

    const tooLarge = replaceGuestInstance(
      created.value.instance.id,
      `HTTP/1.1 200 OK\r\n\r\n${"x".repeat(1024 * 1024)}`,
    );
    expect(tooLarge).toEqual({
      ok: false,
      error: {
        code: "invalid_raw",
        message: "Guest response exceeds 1MB limit",
        status: 413,
      },
    });

    deleteInstance(created.value.instance.id);
    expect(getInstanceById(created.value.instance.id)).toBeUndefined();
  });

  test("enforces the global active guest quota", async () => {
    getDb()
      .insert(instances)
      .values(
        Array.from({ length: GUEST_MAX_ACTIVE_INSTANCES }, (_, index) => ({
          id: index.toString(36).padStart(8, "0"),
          ownerId: GUEST_OWNER_ID,
          createdAt: index,
          expiresAt: Date.now() + 60_000,
          isPublic: false,
          isLocked: false,
          raw: "HTTP/1.1 200 OK\r\n\r\nok",
        })),
      )
      .run();

    expect(await createGuestInstance(validRaw)).toEqual({
      ok: false,
      error: {
        code: "instance_limit",
        message: "Guest instance limit reached",
        status: 503,
      },
    });
  });

  test("enforces the guest quota atomically across concurrent creates", async () => {
    getDb()
      .insert(instances)
      .values(
        Array.from({ length: GUEST_MAX_ACTIVE_INSTANCES - 1 }, (_, index) => ({
          id: index.toString(36).padStart(8, "0"),
          ownerId: GUEST_OWNER_ID,
          createdAt: index,
          expiresAt: Date.now() + 60_000,
          isPublic: false,
          isLocked: false,
          raw: "HTTP/1.1 200 OK\r\n\r\nok",
        })),
      )
      .run();

    const results = await Promise.all([
      createGuestInstance(validRaw),
      createGuestInstance(validRaw),
    ]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok)).toEqual([
      {
        ok: false,
        error: {
          code: "instance_limit",
          message: "Guest instance limit reached",
          status: 503,
        },
      },
    ]);
  });

  test("rejects webhooks owned by another user and duplicate ids", () => {
    addOwnedWebhook("owned", "owner-1");
    addOwnedWebhook("foreign", "owner-2");

    const foreign = createInstance({
      ownerId: "owner-1",
      raw: validRaw,
      webhookIds: ["foreign"],
    });
    expect(foreign).toEqual({
      ok: false,
      error: {
        code: "invalid_webhooks",
        message: "Invalid webhook selection",
        status: 400,
      },
    });

    const duplicate = createInstance({
      ownerId: "owner-1",
      raw: validRaw,
      webhookIds: ["owned", "owned"],
    });
    expect(duplicate).toEqual({
      ok: false,
      error: {
        code: "invalid_webhooks",
        message: "Invalid webhook selection",
        status: 400,
      },
    });
  });

  test("enforces the active instance quota without hydrating instances", () => {
    instancePolicies.maxInstancesPerOwner = 1;
    expect(createInstance({ ownerId: "owner-1", raw: validRaw }).ok).toBe(true);

    expect(createInstance({ ownerId: "owner-1", raw: validRaw })).toEqual({
      ok: false,
      error: {
        code: "instance_limit",
        message: expect.stringContaining("Instance limit reached (1 active)"),
        status: 403,
      },
    });
  });

  test("returns a typed forbidden result for wrong-owner updates", () => {
    const created = createInstance({ ownerId: "owner-1", raw: validRaw });
    if (!created.ok) {
      throw new Error(created.error.message);
    }

    expect(
      replaceInstance({
        instanceId: created.value.id,
        ownerId: "owner-2",
        raw: "HTTP/1.1 204 No Content\n\n",
      }),
    ).toEqual({
      ok: false,
      error: { code: "forbidden", message: "Forbidden", status: 403 },
    });
  });

  test("adds, replaces and removes path responses on owned instances", () => {
    const created = createInstance({ ownerId: "owner-1", raw: validRaw });
    if (!created.ok) {
      throw new Error(created.error.message);
    }
    const instanceId = created.value.id;
    const route = (raw: string) => ({ path: "/a", raw });

    setInstanceRoute({
      instanceId,
      ownerId: "owner-1",
      route: route(validRaw),
    });
    const replaced = setInstanceRoute({
      instanceId,
      ownerId: "owner-1",
      route: route("HTTP/1.1 204 No Content\n\n"),
    });
    expect(replaced.ok && replaced.value.routes).toEqual([
      { path: "/a", raw: "HTTP/1.1 204 No Content\r\n\r\n" },
    ]);
    expect(getInstanceById(instanceId)?.routes).toHaveLength(1);

    expect(
      setInstanceRoute({
        instanceId,
        ownerId: "owner-1",
        route: route("not http"),
      }).ok,
    ).toBe(false);
    expect(
      deleteInstanceRoute({
        instanceId,
        ownerId: "owner-2",
        route: { path: "/a" },
      }),
    ).toEqual({
      ok: false,
      error: { code: "forbidden", message: "Forbidden", status: 403 },
    });

    expect(
      deleteInstanceRoute({
        instanceId,
        ownerId: "owner-1",
        route: { path: "/a" },
      }).ok,
    ).toBe(true);
    expect(getInstanceById(instanceId)?.routes).toEqual([]);
    expect(
      deleteInstanceRoute({
        instanceId,
        ownerId: "owner-1",
        route: { path: "/a" },
      }),
    ).toEqual({
      ok: false,
      error: {
        code: "not_found",
        message: "No path response for /a",
        status: 404,
      },
    });
  });

  test("skips IDs already taken by mailboxes or expired instances", async () => {
    addMailbox({
      id: "00000000",
      ownerId: "owner-1",
      localPart: "inbox",
      createdAt: 1,
      expiresAt: Date.now() + 60_000,
    });
    getDb()
      .insert(instances)
      .values({
        id: "11111111",
        ownerId: "owner-1",
        createdAt: 1,
        expiresAt: 2,
        isPublic: false,
        isLocked: false,
        raw: "HTTP/1.1 200 OK\r\n\r\nok",
      })
      .run();
    let attempt = 0;
    const random = spyOn(crypto, "getRandomValues").mockImplementation(
      <T extends ArrayBufferView | null>(array: T): T => {
        if (array instanceof Uint8Array) {
          array.fill(attempt % 3);
          attempt += 1;
        }
        return array;
      },
    );
    try {
      const created = createInstance({ ownerId: "owner-1", raw: validRaw });
      expect(created.ok && created.value.id).toBe("22222222");

      attempt = 0;
      deleteInstance("22222222");
      const retried = await createGuestInstance(validRaw);
      expect(retried.ok && retried.value.instance.id).toBe("22222222");
    } finally {
      random.mockRestore();
    }
  });

  test("gives up instead of looping when every generated ID is taken", () => {
    addMailbox({
      id: "00000000",
      ownerId: "owner-1",
      localPart: "inbox",
      createdAt: 1,
      expiresAt: Date.now() + 60_000,
    });
    const random = spyOn(crypto, "getRandomValues").mockImplementation(
      <T extends ArrayBufferView | null>(array: T): T => {
        if (array instanceof Uint8Array) {
          array.fill(0);
        }
        return array;
      },
    );
    try {
      expect(() =>
        createInstance({ ownerId: "owner-1", raw: validRaw }),
      ).toThrow("Could not generate an unused instance ID");
    } finally {
      random.mockRestore();
    }
  });
});
