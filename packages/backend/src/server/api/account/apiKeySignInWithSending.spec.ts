import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Elysia } from "elysia";
import { API_KEY_SCOPES } from "shared";
import type { ApiKeyScope } from "shared";
import { addUser, closeDb, initDb } from "../../../storage";

process.env.AUTH_MODE = "password";
process.env.JWT_SECRET = "api-key-sign-in-sending-test-secret";
process.env.FRONTEND_URL = "https://workbench.example";
process.env.SMTP_ENABLED = "true";
process.env.SMTP_SENDING_ENABLED = "true";

const { oauthRoutes } = await import("./oauth");
const { createApiKeyForUser } = await import("../../auth/apiKeys");
const { userRoutes } = await import("./user");

const app = new Elysia().use(oauthRoutes).use(userRoutes);
const userId = "user-1";
let dataDir = "";

const call = (pathname: string, init?: globalThis.RequestInit) =>
  app.handle(new Request(`https://workbench.example${pathname}`, init));

const createKey = (scopes?: ApiKeyScope[]) =>
  createApiKeyForUser({ userId, name: "dashboard", scopes });

const apiKeySignIn = (secret: string) =>
  call("/api/auth/api-key", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ apiKey: secret }),
  });

const withoutSend = API_KEY_SCOPES.filter(
  (scope) => scope !== "mailboxes:send",
);

describe("API key sign-in with mail sending enabled", () => {
  beforeEach(() => {
    dataDir = mkdtempSync(path.join(tmpdir(), "httpworkbench-sign-in-"));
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

  test("requires the send scope once sending is offered", async () => {
    expect((await apiKeySignIn(createKey().secret)).status).toBe(200);
    expect(
      (await apiKeySignIn(createKey([...API_KEY_SCOPES]).secret)).status,
    ).toBe(200);
    expect((await apiKeySignIn(createKey(withoutSend).secret)).status).toBe(
      403,
    );
  });

  test("grants the send scope to keys created without explicit scopes", () => {
    expect(createKey().apiKey.scopes).toEqual([...API_KEY_SCOPES]);
  });
});
