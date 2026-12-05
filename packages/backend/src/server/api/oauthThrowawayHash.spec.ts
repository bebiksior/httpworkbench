import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Elysia } from "elysia";
import { closeDb, initDb, setLocalPassword } from "../../storage";

process.env.AUTH_MODE = "password";
process.env.JWT_SECRET = "oauth-throwaway-hash-test-secret";
process.env.FRONTEND_URL = "https://workbench.example";

const { oauthRoutes } = await import("./oauth");

const app = new Elysia().use(oauthRoutes);
let dataDir = "";

const signIn = (ip: string, username: string, password: string) =>
  app.handle(
    new Request("https://workbench.example/api/auth/password", {
      method: "POST",
      headers: { "content-type": "application/json", "x-internal-real-ip": ip },
      body: JSON.stringify({ username, password }),
    }),
  );

beforeEach(() => {
  dataDir = mkdtempSync(path.join(tmpdir(), "httpworkbench-oauth-hash-"));
  const result = initDb({ dataDir, reset: true });
  if (result.kind === "error") {
    throw result.error;
  }
});

afterEach(() => {
  closeDb();
  rmSync(dataDir, { recursive: true, force: true });
});

test("does not create the throwaway hash for known users", async () => {
  const passwordHash = await Bun.password.hash("correct-password");
  setLocalPassword("alice", passwordHash);

  const hash = spyOn(Bun.password, "hash").mockImplementation(() =>
    Promise.reject(new Error("should not be called")),
  );
  try {
    expect((await signIn("8.8.8.10", "alice", "correct-password")).status).toBe(
      200,
    );
    expect(hash).not.toHaveBeenCalled();
  } finally {
    hash.mockRestore();
  }
});

test("creates the throwaway hash again after a failed attempt", async () => {
  const hash = spyOn(Bun.password, "hash").mockImplementationOnce(() =>
    Promise.reject(new Error("hash failed")),
  );
  try {
    expect((await signIn("8.8.8.1", "ghost", "irrelevant")).status).toBe(500);
    expect((await signIn("8.8.8.2", "ghost", "irrelevant")).status).toBe(401);
    expect(hash).toHaveBeenCalledTimes(2);
  } finally {
    hash.mockRestore();
  }
});
