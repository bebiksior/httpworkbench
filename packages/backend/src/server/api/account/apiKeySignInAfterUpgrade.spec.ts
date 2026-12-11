import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Database } from "bun:sqlite";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { Elysia } from "elysia";
import { closeDb, initDb, resolveSqliteDbPath } from "../../../storage";

process.env.AUTH_MODE = "password";
process.env.JWT_SECRET = "api-key-sign-in-after-upgrade-test-secret";
process.env.FRONTEND_URL = "https://workbench.example";
process.env.SMTP_ENABLED = "true";
process.env.SMTP_SENDING_ENABLED = "true";

const { oauthRoutes } = await import("./oauth");
const { createApiKeySecret, hashApiKeySecret } =
  await import("../../auth/apiKeys");

const app = new Elysia().use(oauthRoutes);

const MIGRATIONS_THROUGH_PASSWORD_AUTH = 8;
const PRE_MAILBOX_SCOPES = [
  "instances:read",
  "instances:write",
  "instances:delete",
  "logs:read",
  "logs:stream",
];

let dataDir = "";

const apiKeySignIn = (secret: string) =>
  app.handle(
    new Request("https://workbench.example/api/auth/api-key", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ apiKey: secret }),
    }),
  );

const createDatabase = (
  migrationCount: number,
  keys: Array<{ id: string; scopes: string[] }>,
) => {
  const sqlite = new Database(resolveSqliteDbPath(dataDir));
  const migrations = readMigrationFiles({
    migrationsFolder: path.join(import.meta.dir, "../../../../drizzle"),
  }).slice(0, migrationCount);
  for (const migration of migrations) {
    for (const statement of migration.sql) {
      sqlite.exec(statement);
    }
  }
  sqlite.exec(`
    CREATE TABLE __drizzle_migrations (
      id SERIAL PRIMARY KEY,
      hash TEXT NOT NULL,
      created_at NUMERIC
    );
    INSERT INTO users VALUES ('user-1', NULL, 1);
  `);
  for (const migration of migrations) {
    sqlite
      .query(
        "INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?1, ?2)",
      )
      .run(migration.hash, migration.folderMillis);
  }
  const secrets = new Map<string, string>();
  for (const key of keys) {
    const secret = createApiKeySecret();
    sqlite
      .query(
        "INSERT INTO apiKeys (id, userId, name, prefix, secretHash, scopesJson, createdAt) VALUES (?1, 'user-1', ?1, ?2, ?3, ?4, 1)",
      )
      .run(
        key.id,
        secret.prefix,
        hashApiKeySecret(secret.secret),
        JSON.stringify(key.scopes),
      );
    secrets.set(key.id, secret.rawKey);
  }
  sqlite.close();
  return secrets;
};

const storedScopes = (id: string) => {
  const sqlite = new Database(resolveSqliteDbPath(dataDir));
  const row = sqlite
    .query<{ scopesJson: string }, [string]>(
      "SELECT scopesJson FROM apiKeys WHERE id = ?1",
    )
    .get(id);
  sqlite.close();
  return row === null ? undefined : JSON.parse(row.scopesJson);
};

describe("API key sign-in across the mailbox migration", () => {
  beforeEach(() => {
    dataDir = mkdtempSync(path.join(tmpdir(), "httpworkbench-upgrade-"));
  });

  afterEach(() => {
    closeDb();
    rmSync(dataDir, { recursive: true, force: true });
  });

  test("a key with every pre-mailbox scope keeps dashboard sign-in", async () => {
    const secrets = createDatabase(MIGRATIONS_THROUGH_PASSWORD_AUTH, [
      { id: "full", scopes: PRE_MAILBOX_SCOPES },
    ]);
    expect(initDb({ dataDir }).kind).toBe("ok");

    const response = await apiKeySignIn(secrets.get("full") ?? "");
    expect(response.status).toBe(200);
  });

  test("a key missing one pre-mailbox scope gains nothing", async () => {
    const narrow = PRE_MAILBOX_SCOPES.filter(
      (scope) => scope !== "logs:stream",
    );
    const secrets = createDatabase(MIGRATIONS_THROUGH_PASSWORD_AUTH, [
      { id: "narrow", scopes: narrow },
    ]);
    expect(initDb({ dataDir }).kind).toBe("ok");

    expect(storedScopes("narrow")).toEqual(narrow);
    const response = await apiKeySignIn(secrets.get("narrow") ?? "");
    expect(response.status).toBe(403);
  });

  test("databases that already have mailboxes keep five-scope keys narrow", () => {
    const migrationsThroughPhones = 14;
    createDatabase(migrationsThroughPhones, [
      { id: "instances-and-logs", scopes: PRE_MAILBOX_SCOPES },
    ]);
    expect(initDb({ dataDir }).kind).toBe("ok");

    expect(storedScopes("instances-and-logs")).toEqual(PRE_MAILBOX_SCOPES);
  });
});
