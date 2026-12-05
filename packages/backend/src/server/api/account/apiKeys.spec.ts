import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Elysia } from "elysia";
import { addUser, closeDb, getDb, initDb } from "../../../storage";

process.env.JWT_SECRET = "api-key-routes-test-secret";

const { issueAuthToken } = await import("../../auth");
const {
  authenticateApiKeyValue,
  createApiKeyForUser,
  createApiKeySecret,
  hashApiKeySecret,
} = await import("../../auth/apiKeys");
const { apiKeysRoutes } = await import("./apiKeys");
const app = new Elysia().use(apiKeysRoutes);
const userId = "user-1";
let dataDir = "";

const call = async (pathName: string, method: string, body?: unknown) =>
  app.handle(
    new Request(`http://localhost${pathName}`, {
      method,
      headers: {
        authorization: `Bearer ${await issueAuthToken(userId)}`,
        "content-type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );

const insertLegacyKey = (id: string, scopesJson: string) => {
  const secret = createApiKeySecret();
  getDb()
    .$client.query(
      "INSERT INTO apiKeys (id, userId, name, prefix, secretHash, scopesJson, createdAt) VALUES (?1, ?2, ?1, ?3, ?4, ?5, 1)",
    )
    .run(
      id,
      userId,
      secret.prefix,
      hashApiKeySecret(secret.secret),
      scopesJson,
    );
  return secret.rawKey;
};

describe("API key routes", () => {
  beforeEach(() => {
    dataDir = mkdtempSync(path.join(tmpdir(), "httpworkbench-api-keys-"));
    const result = initDb({ dataDir, reset: true });
    if (result.kind === "error") {
      throw result.error;
    }
    addUser({ id: userId, googleId: "google-1", createdAt: 1 });
  });

  afterEach(() => {
    closeDb();
    rmSync(dataDir, { recursive: true, force: true });
  });

  test("cannot revoke another user's key", async () => {
    const owner = addUser({ id: "user-2", googleId: "google-2", createdAt: 1 });
    const { apiKey, secret } = createApiKeyForUser({
      userId: owner.id,
      name: "private",
    });

    expect((await call(`/api/api-keys/${apiKey.id}`, "DELETE")).status).toBe(
      404,
    );
    expect(authenticateApiKeyValue(secret)?.user.id).toBe(owner.id);
  });

  test("keys with unreadable scopes have none but can be listed and revoked", async () => {
    const invalidJson = insertLegacyKey("invalid", "invalid json");
    insertLegacyKey("unknown-scope", '["instances:read","admin"]');

    const listed = await call("/api/api-keys", "GET");
    expect(listed.status).toBe(200);
    expect(
      ((await listed.json()) as Array<{ id: string; scopes: string[] }>).map(
        ({ id, scopes }) => ({ id, scopes }),
      ),
    ).toEqual([
      { id: "invalid", scopes: [] },
      { id: "unknown-scope", scopes: [] },
    ]);
    expect(authenticateApiKeyValue(invalidJson)?.apiKey.scopes).toEqual([]);

    const created = await call("/api/api-keys", "POST", { name: "new" });
    expect(created.status).toBe(201);

    expect((await call("/api/api-keys/invalid", "DELETE")).status).toBe(200);
    expect(
      (
        (await (await call("/api/api-keys", "GET")).json()) as Array<{
          id: string;
        }>
      ).some(({ id }) => id === "invalid"),
    ).toBe(false);
  });
});
