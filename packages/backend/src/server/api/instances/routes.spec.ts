import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Elysia } from "elysia";
import {
  addUser,
  addWebhook,
  closeDb,
  getDb,
  getInstanceById,
  initDb,
} from "../../../storage";
import { logs } from "../../../storage/schema";

process.env.JWT_SECRET = "instance-routes-test-secret";

const { issueAuthToken } = await import("../../auth");
const { createApiKeyForUser } = await import("../../auth/apiKeys");
const { createGuestInstance } = await import("../../instances/guestService");
const { subscribeToLogStream } = await import("../../instances/logStream");
const { instancesRoutes } = await import("./routes");
const { instanceLogsRoutes } = await import("./logs");
const app = new Elysia().use(instancesRoutes).use(instanceLogsRoutes);
let dataDir = "";

const call = async (
  pathName: string,
  method: string,
  userId: string,
  body: unknown,
) => {
  const token = await issueAuthToken(userId);
  return app.handle(
    new Request(`http://localhost${pathName}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    }),
  );
};

describe("authenticated instance routes", () => {
  beforeEach(() => {
    dataDir = mkdtempSync(path.join(tmpdir(), "httpworkbench-route-"));
    const result = initDb({ dataDir, reset: true });
    if (result.kind === "error") {
      throw result.error;
    }
    addUser({ id: "owner-1", googleId: "google-1", createdAt: 1 });
    addUser({ id: "owner-2", googleId: "google-2", createdAt: 1 });
  });

  afterEach(() => {
    closeDb();
    rmSync(dataDir, { recursive: true, force: true });
  });

  test("creates and updates a static-only instance", async () => {
    const createdResponse = await call("/api/instances", "POST", "owner-1", {
      raw: "HTTP/1.1 200 OK\n\ncreated",
    });
    expect(createdResponse.status).toBe(201);
    const created = (await createdResponse.json()) as {
      id: string;
      raw: string;
      kind?: unknown;
    };
    expect(created.raw).toBe("HTTP/1.1 200 OK\r\n\r\ncreated");
    expect(created.kind).toBeUndefined();

    const updatedResponse = await call(
      `/api/instances/${created.id}`,
      "PUT",
      "owner-1",
      { raw: "HTTP/1.1 204 No Content\n\n" },
    );
    expect(updatedResponse.status).toBe(200);
    const updated = (await updatedResponse.json()) as {
      raw: string;
      kind?: unknown;
    };
    expect(updated.raw).toBe("HTTP/1.1 204 No Content\r\n\r\n");
    expect(updated.kind).toBeUndefined();
  });

  test("returns domain errors for duplicate webhooks and wrong owners", async () => {
    addWebhook({
      id: "webhook-1",
      ownerId: "owner-1",
      name: "Alerts",
      url: "https://discord.com/api/webhooks/123/token",
      createdAt: 1,
    });
    const duplicateResponse = await call("/api/instances", "POST", "owner-1", {
      raw: "HTTP/1.1 200 OK\n\nok",
      webhookIds: ["webhook-1", "webhook-1"],
    });
    expect(duplicateResponse.status).toBe(400);
    expect(await duplicateResponse.json()).toEqual({
      error: "Invalid webhook selection",
    });

    const ownerTwoResponse = await call("/api/instances", "POST", "owner-2", {
      raw: "HTTP/1.1 200 OK\n\nowner two",
    });
    const ownerTwo = (await ownerTwoResponse.json()) as { id: string };
    const forbiddenResponse = await call(
      `/api/instances/${ownerTwo.id}`,
      "PUT",
      "owner-1",
      { raw: "HTTP/1.1 200 OK\n\nforbidden" },
    );
    expect(forbiddenResponse.status).toBe(403);
    expect(await forbiddenResponse.json()).toEqual({ error: "Forbidden" });
  });

  test("lists lightweight instance summaries", async () => {
    const createdResponse = await call("/api/instances", "POST", "owner-1", {
      raw: "HTTP/1.1 200 OK\n\nlarge response body",
    });
    const created = (await createdResponse.json()) as { id: string };
    getDb()
      .insert(logs)
      .values({
        id: "summary-log",
        instanceId: created.id,
        type: "http",
        timestamp: 1,
        address: "127.0.0.1",
        raw: "GET / HTTP/1.1",
      })
      .run();
    const token = await issueAuthToken("owner-1");

    const response = await app.handle(
      new Request("http://localhost/api/instances", {
        headers: { authorization: `Bearer ${token}` },
      }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([
      {
        id: created.id,
        ownerId: "owner-1",
        createdAt: expect.any(Number),
        public: false,
        locked: false,
        logCount: 1,
      },
    ]);
  });

  test("bounds embedded detail logs to the 100 most recent entries", async () => {
    const createdResponse = await call("/api/instances", "POST", "owner-1", {
      raw: "HTTP/1.1 200 OK\n\nok",
    });
    const created = (await createdResponse.json()) as { id: string };
    getDb()
      .insert(logs)
      .values(
        Array.from({ length: 105 }, (_, index) => ({
          id: `log-${index + 1}`,
          instanceId: created.id,
          type: "http" as const,
          timestamp: index + 1,
          address: "127.0.0.1",
          raw: `GET /${index + 1} HTTP/1.1`,
        })),
      )
      .run();
    const token = await issueAuthToken("owner-1");

    const response = await app.handle(
      new Request(`http://localhost/api/instances/${created.id}`, {
        headers: { authorization: `Bearer ${token}` },
      }),
    );
    const detail = (await response.json()) as {
      logs: Array<{ id: string }>;
      olderLogsCursor: string;
    };

    expect(response.status).toBe(200);
    expect(detail.logs).toHaveLength(100);
    expect(detail.logs[0]?.id).toBe("log-6");
    expect(detail.logs.at(-1)?.id).toBe("log-105");
    expect(detail.olderLogsCursor).toBeString();

    const older = await app.handle(
      new Request(
        `http://localhost/api/instances/${created.id}/logs/recent?cursor=${detail.olderLogsCursor}`,
        { headers: { authorization: `Bearer ${token}` } },
      ),
    );
    const olderPage = (await older.json()) as {
      logs: Array<{ id: string }>;
      olderLogsCursor?: string;
    };
    expect(older.status).toBe(200);
    expect(olderPage.logs.map(({ id }) => id)).toEqual([
      "log-1",
      "log-2",
      "log-3",
      "log-4",
      "log-5",
    ]);
    expect(olderPage.olderLogsCursor).toBeUndefined();
  });

  test("keeps private instance detail and recent log scopes independent", async () => {
    const createdResponse = await call("/api/instances", "POST", "owner-1", {
      raw: "HTTP/1.1 200 OK\n\nok",
    });
    const created = (await createdResponse.json()) as { id: string };
    getDb()
      .insert(logs)
      .values({
        id: "private-log",
        instanceId: created.id,
        type: "http",
        timestamp: 1,
        address: "127.0.0.1",
        raw: "GET / HTTP/1.1",
      })
      .run();

    const instanceKey = createApiKeyForUser({
      userId: "owner-1",
      name: "instance detail",
      scopes: ["instances:read"],
    });
    const logsKey = createApiKeyForUser({
      userId: "owner-1",
      name: "recent logs",
      scopes: ["logs:read"],
    });
    const get = (suffix: string, secret: string) =>
      app.handle(
        new Request(`http://localhost/api/instances/${created.id}${suffix}`, {
          headers: { authorization: `Bearer ${secret}` },
        }),
      );

    const detail = await get("", instanceKey.secret);
    expect(detail.status).toBe(200);
    expect(await detail.json()).toMatchObject({ logs: [] });
    expect((await get("/logs/recent", instanceKey.secret)).status).toBe(403);
    expect((await get("", logsKey.secret)).status).toBe(403);

    const recent = await get("/logs/recent", logsKey.secret);
    expect(recent.status).toBe(200);
    expect(await recent.json()).toMatchObject({
      logs: [{ id: "private-log" }],
    });
  });

  test("deletes all unlocked instances owned by the user", async () => {
    const create = async (ownerId: string) => {
      const response = await call("/api/instances", "POST", ownerId, {
        raw: "HTTP/1.1 200 OK\n\nok",
      });
      return ((await response.json()) as { id: string }).id;
    };
    const unlockedIds = [await create("owner-1"), await create("owner-1")];
    const lockedId = await create("owner-1");
    const otherOwnerId = await create("owner-2");
    await call(`/api/instances/${lockedId}/lock`, "PATCH", "owner-1", {
      locked: true,
    });

    const response = await call("/api/instances", "DELETE", "owner-1", {});

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      deleted: 2,
      ids: expect.arrayContaining(unlockedIds),
    });
    for (const id of unlockedIds) {
      expect(getInstanceById(id)).toBeUndefined();
    }
    expect(getInstanceById(lockedId)?.locked).toBe(true);
    expect(getInstanceById(otherOwnerId)).toBeDefined();
  });

  test("bulk deletes only instances matching the filters", async () => {
    const create = async (label?: string) => {
      const response = await call("/api/instances", "POST", "owner-1", {
        raw: "HTTP/1.1 200 OK\n\nok",
      });
      const id = ((await response.json()) as { id: string }).id;
      if (label !== undefined) {
        await call(`/api/instances/${id}/rename`, "PATCH", "owner-1", {
          label,
        });
      }
      return id;
    };
    const runIds = [await create("run-7 a"), await create("run-7 b")];
    const keptId = await create("other");

    const preview = await call(
      "/api/instances?labelPrefix=run-7&dryRun=true",
      "DELETE",
      "owner-1",
      {},
    );
    expect(await preview.json()).toEqual({
      wouldDelete: 2,
      ids: expect.arrayContaining(runIds),
    });
    expect(getInstanceById(runIds[0] ?? "")).toBeDefined();

    const response = await call(
      "/api/instances?labelPrefix=run-7&hasLogs=false",
      "DELETE",
      "owner-1",
      {},
    );
    expect(await response.json()).toMatchObject({ deleted: 2 });
    expect(getInstanceById(runIds[0] ?? "")).toBeUndefined();
    expect(getInstanceById(keptId)).toBeDefined();
  });

  test("rejects blank, invalid, or unknown bulk delete filters instead of deleting everything", async () => {
    const response = await call("/api/instances", "POST", "owner-1", {
      raw: "HTTP/1.1 200 OK\n\nok",
    });
    const id = ((await response.json()) as { id: string }).id;

    for (const filter of [
      "query=%20",
      "query=",
      "labelPrefix=",
      "maxLogCount=",
      "maxLogCount=%20",
      "createdBefore=",
      "createdBefore=%20",
      "dryrun=true",
    ]) {
      const rejected = await call(
        `/api/instances?${filter}`,
        "DELETE",
        "owner-1",
        {},
      );
      expect(rejected.status).toBe(422);
    }
    expect(getInstanceById(id)).toBeDefined();

    const zeroLogs = await call(
      "/api/instances?maxLogCount=0&dryRun=true",
      "DELETE",
      "owner-1",
      {},
    );
    expect(zeroLogs.status).toBe(200);
    expect(await zeroLogs.json()).toEqual({ wouldDelete: 1, ids: [id] });
    expect(getInstanceById(id)).toBeDefined();
  });

  test("bulk delete closes live log streams of deleted instances", async () => {
    const create = async () => {
      const response = await call("/api/instances", "POST", "owner-1", {
        raw: "HTTP/1.1 200 OK\n\nok",
      });
      return ((await response.json()) as { id: string }).id;
    };
    const deletedId = await create();
    const lockedId = await create();
    await call(`/api/instances/${lockedId}/lock`, "PATCH", "owner-1", {
      locked: true,
    });
    const deletedViewer = { readyState: 1, send: mock(), close: mock() };
    const lockedViewer = { readyState: 1, send: mock(), close: mock() };
    subscribeToLogStream(deletedId, deletedViewer);
    subscribeToLogStream(lockedId, lockedViewer);

    await call("/api/instances?dryRun=true", "DELETE", "owner-1", {});
    expect(deletedViewer.close).not.toHaveBeenCalled();

    const response = await call("/api/instances", "DELETE", "owner-1", {});

    expect(await response.json()).toEqual({ deleted: 1, ids: [deletedId] });
    expect(deletedViewer.close).toHaveBeenCalledWith(
      1008,
      "Instance access changed",
    );
    expect(lockedViewer.close).not.toHaveBeenCalled();
  });

  test("stores per-path responses and rejects duplicates", async () => {
    const createdResponse = await call("/api/instances", "POST", "owner-1", {
      raw: "HTTP/1.1 200 OK\n\nfallback",
      routes: [
        { path: "/a", raw: "HTTP/1.1 302 Found\nLocation: /b\n\n" },
        { method: "POST", path: "/a", raw: "HTTP/1.1 201 Created\n\n" },
      ],
    });
    expect(createdResponse.status).toBe(201);
    const created = (await createdResponse.json()) as {
      id: string;
      routes: Array<{ path: string; raw: string }>;
    };
    expect(created.routes[0]?.raw).toBe(
      "HTTP/1.1 302 Found\r\nLocation: /b\r\n\r\n",
    );

    const duplicate = await call(
      `/api/instances/${created.id}`,
      "PUT",
      "owner-1",
      {
        raw: "HTTP/1.1 200 OK\n\nfallback",
        routes: [
          { path: "/a", raw: "HTTP/1.1 200 OK\n\n" },
          { path: "/a", raw: "HTTP/1.1 204 No Content\n\n" },
        ],
      },
    );
    expect(duplicate.status).toBe(400);

    const invalidPath = await call(
      `/api/instances/${created.id}`,
      "PUT",
      "owner-1",
      {
        raw: "HTTP/1.1 200 OK\n\nfallback",
        routes: [{ path: "/a?x=1", raw: "HTTP/1.1 200 OK\n\n" }],
      },
    );
    expect(invalidPath.status).toBe(422);
    expect(getInstanceById(created.id)?.routes).toHaveLength(2);
  });

  test("renames, publishes and deletes only owned unlocked instances", async () => {
    const created = (await (
      await call("/api/instances", "POST", "owner-1", {
        raw: "HTTP/1.1 200 OK\n\nok",
      })
    ).json()) as { id: string };
    const instancePath = `/api/instances/${created.id}`;

    expect(
      await (
        await call(`${instancePath}/rename`, "PATCH", "owner-1", {
          label: "probe",
        })
      ).json(),
    ).toMatchObject({ label: "probe" });
    expect(
      await (
        await call(`${instancePath}/public`, "PATCH", "owner-1", {
          public: true,
        })
      ).json(),
    ).toMatchObject({ public: true });
    expect(
      (
        await call(`${instancePath}/public`, "PATCH", "owner-2", {
          public: false,
        })
      ).status,
    ).toBe(403);

    await call(`${instancePath}/lock`, "PATCH", "owner-1", { locked: true });
    const lockedDelete = await call(instancePath, "DELETE", "owner-1", {});
    expect(lockedDelete.status).toBe(409);
    expect(await lockedDelete.json()).toEqual({ error: "Instance is locked" });

    await call(`${instancePath}/lock`, "PATCH", "owner-1", { locked: false });
    expect((await call(instancePath, "DELETE", "owner-2", {})).status).toBe(
      403,
    );
    expect(
      await (await call(instancePath, "DELETE", "owner-1", {})).json(),
    ).toEqual({ message: "Deleted" });
  });

  test("leaves instances without an expiry unchanged when extending", async () => {
    const createdResponse = await call("/api/instances", "POST", "owner-1", {
      raw: "HTTP/1.1 200 OK\n\nok",
    });
    const { id } = (await createdResponse.json()) as { id: string };
    const neverExpires = await call(
      `/api/instances/${id}/extend`,
      "POST",
      "owner-1",
      {},
    );
    expect(neverExpires.status).toBe(200);
    expect(getInstanceById(id)?.expiresAt).toBeUndefined();
  });

  test("does not expose guest details through the public instance route", async () => {
    const created = await createGuestInstance("HTTP/1.1 200 OK\n\nsecret");
    expect(created.ok).toBe(true);
    if (!created.ok) {
      return;
    }

    const response = await app.handle(
      new Request(
        `http://localhost/api/instances/${created.value.instance.id}`,
      ),
    );
    expect(response.status).toBe(404);
  });

  test("allows anonymous backward log paging only for public non-guest instances", async () => {
    const createdResponse = await call("/api/instances", "POST", "owner-1", {
      raw: "HTTP/1.1 200 OK\n\nok",
    });
    const created = (await createdResponse.json()) as { id: string };
    const publicResponse = await call(
      `/api/instances/${created.id}/public`,
      "PATCH",
      "owner-1",
      { public: true },
    );
    expect(publicResponse.status).toBe(200);
    getDb()
      .insert(logs)
      .values({
        id: "public-log",
        instanceId: created.id,
        type: "http",
        timestamp: 1,
        address: "127.0.0.1",
        raw: "GET / HTTP/1.1",
      })
      .run();

    const response = await app.handle(
      new Request(`http://localhost/api/instances/${created.id}/logs/recent`),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      logs: [
        {
          id: "public-log",
          instanceId: created.id,
          type: "http",
          timestamp: 1,
          address: "127.0.0.1",
          raw: "GET / HTTP/1.1",
        },
      ],
    });
  });
});
