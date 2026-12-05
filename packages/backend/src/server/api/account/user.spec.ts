import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Elysia } from "elysia";

process.env.JWT_SECRET = "user-routes-test-secret";

const { addUser, closeDb, getDb, getPendingNoticesForUser, initDb } =
  await import("../../../storage");
const { userNotices } = await import("../../../storage/schema");
const { issueAuthToken } = await import("../../auth");
const { userRoutes } = await import("./user");

const app = new Elysia().use(userRoutes);
let dataDir = "";

const acknowledge = async (body?: unknown, userId = "user-1") => {
  const token = await issueAuthToken(userId);
  return app.handle(
    new Request("http://localhost/api/user/notices/ack", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
};

const addNotice = (id: string, userId = "user-1") =>
  getDb()
    .insert(userNotices)
    .values({
      id,
      userId,
      kind: "instance_removed_noise",
      instanceId: `inst-${id}`,
      createdAt: 1,
    })
    .run();

const pendingIds = (userId = "user-1") =>
  getPendingNoticesForUser(userId).map((notice) => notice.id);

describe("user notice routes", () => {
  beforeEach(() => {
    dataDir = mkdtempSync(path.join(tmpdir(), "httpworkbench-user-route-"));
    const result = initDb({ dataDir, reset: true });
    if (result.kind === "error") {
      throw result.error;
    }
    addUser({ id: "user-1", googleId: "google-1", createdAt: 1 });
    addUser({ id: "user-2", googleId: "google-2", createdAt: 1 });
    addNotice("n1");
    addNotice("n2");
    addNotice("n3", "user-2");
  });

  afterEach(() => {
    closeDb();
    rmSync(dataDir, { recursive: true, force: true });
  });

  test("acknowledges only the shown notices so later ones stay pending", async () => {
    const response = await acknowledge({ ids: ["n1", "n3"] });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ acknowledged: 1 });
    expect(pendingIds()).toEqual(["n2"]);
    expect(pendingIds("user-2")).toEqual(["n3"]);
  });

  test("acknowledges every pending notice without ids", async () => {
    const withoutBody = await acknowledge();
    expect(withoutBody.status).toBe(200);
    expect(await withoutBody.json()).toEqual({ acknowledged: 2 });
    expect(pendingIds()).toEqual([]);

    addNotice("n4");
    const emptyBody = await acknowledge({});
    expect(await emptyBody.json()).toEqual({ acknowledged: 1 });
    expect(pendingIds()).toEqual([]);
    expect(pendingIds("user-2")).toEqual(["n3"]);
  });

  test("an empty id list acknowledges nothing", async () => {
    const response = await acknowledge({ ids: [] });

    expect(await response.json()).toEqual({ acknowledged: 0 });
    expect(pendingIds()).toEqual(["n1", "n2"]);
  });

  test("rejects unknown fields", async () => {
    const response = await acknowledge({ all: true });

    expect(response.status).toBe(422);
    expect(pendingIds()).toEqual(["n1", "n2"]);
  });

  test("rejects nonempty payloads without a JSON content type", async () => {
    const token = await issueAuthToken("user-1");

    const missingContentType = await app.handle(
      new Request("http://localhost/api/user/notices/ack", {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        body: new TextEncoder().encode('{"ids":[]}'),
      }),
    );
    expect(missingContentType.status).toBe(415);
    expect(pendingIds()).toEqual(["n1", "n2"]);

    const octetStream = await app.handle(
      new Request("http://localhost/api/user/notices/ack", {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/octet-stream",
        },
        body: '{"ids":[]}',
      }),
    );
    expect(octetStream.status).toBe(415);
    expect(pendingIds()).toEqual(["n1", "n2"]);

    for (const invalidType of ["invalid+json", "application/+json"]) {
      const invalid = await app.handle(
        new Request("http://localhost/api/user/notices/ack", {
          method: "POST",
          headers: {
            authorization: `Bearer ${token}`,
            "content-type": invalidType,
          },
          body: "{}",
        }),
      );
      expect(invalid.status).toBe(415);
      expect(pendingIds()).toEqual(["n1", "n2"]);
    }
  });

  test("rejects malformed JSON without acknowledging notices", async () => {
    const token = await issueAuthToken("user-1");
    const response = await app.handle(
      new Request("http://localhost/api/user/notices/ack", {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: '{"ids":[',
      }),
    );

    expect(response.status).toBe(400);
    expect(pendingIds()).toEqual(["n1", "n2"]);
  });
});
