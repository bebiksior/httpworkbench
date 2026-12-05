import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Elysia } from "elysia";
import type { ApiKeyScope } from "shared";
import {
  closeDb,
  getLocalCredentialsByUsername,
  initDb,
  setLocalPassword,
} from "../../../storage";

process.env.AUTH_MODE = "password";
process.env.JWT_SECRET = "oauth-routes-test-secret";
process.env.FRONTEND_URL = "https://workbench.example";

const { oauthRoutes } = await import("./oauth");
const { createApiKeyForUser } = await import("../../auth/apiKeys");
const { userRoutes } = await import("./user");

const password = "correct horse battery staple";
const passwordHash = await Bun.password.hash(password);
let dataDir = "";
const app = new Elysia().use(oauthRoutes).use(userRoutes);

const call = (pathname: string, init?: globalThis.RequestInit) =>
  app.handle(new Request(`https://workbench.example${pathname}`, init));

const signIn = (body: { username: string; password: string }, ip = "1.1.1.1") =>
  call("/api/auth/password", {
    method: "POST",
    headers: { "content-type": "application/json", "x-internal-real-ip": ip },
    body: JSON.stringify(body),
  });

const sessionCookie = (response: Response) =>
  response.headers.get("set-cookie")?.split(";")[0] ?? "";

describe("password sign-in", () => {
  beforeEach(() => {
    dataDir = mkdtempSync(path.join(tmpdir(), "httpworkbench-oauth-"));
    const result = initDb({ dataDir, reset: true });
    if (result.kind === "error") {
      throw result.error;
    }
    setLocalPassword("admin", passwordHash);
  });

  afterEach(() => {
    closeDb();
    rmSync(dataDir, { recursive: true, force: true });
  });

  test("issues a session cookie for valid credentials", async () => {
    const response = await signIn({ username: " Admin ", password });
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toContain("HttpOnly");

    const user = await call("/api/user", {
      headers: { cookie: sessionCookie(response) },
    });
    expect(user.status).toBe(200);
  });

  test("rejects wrong passwords and unknown users alike", async () => {
    const wrong = await signIn(
      { username: "admin", password: "nope" },
      "2.2.2.2",
    );
    const unknown = await signIn({ username: "ghost", password }, "2.2.2.2");
    expect(wrong.status).toBe(401);
    expect(await wrong.json()).toEqual(await unknown.json());
  });

  test("rejects cross-site form login while allowing same-origin JSON login", async () => {
    for (const headers of [
      { origin: "https://untrusted.example", "sec-fetch-site": "same-origin" },
      { origin: "https://workbench.example", "sec-fetch-site": "cross-site" },
    ]) {
      const response = await call("/api/auth/password", {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          "x-internal-real-ip": "5.5.5.5",
          ...headers,
        },
        body: new URLSearchParams({ username: "admin", password }).toString(),
      });
      expect(response.status).toBe(403);
      expect(response.headers.get("set-cookie")).toBeNull();
    }

    const response = await call("/api/auth/password", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-internal-real-ip": "5.5.5.5",
        origin: "https://workbench.example",
        "sec-fetch-site": "same-origin",
      },
      body: JSON.stringify({ username: "admin", password }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toContain("HttpOnly");
  });

  test("revokes existing sessions when the password is reset", async () => {
    const session = sessionCookie(
      await signIn({ username: "admin", password }, "3.3.3.3"),
    );
    setLocalPassword("admin", passwordHash);

    const user = await call("/api/user", { headers: { cookie: session } });
    expect(user.status).toBe(401);
  });

  test("rate limits attempts per client", async () => {
    const attempts = [];
    for (let i = 0; i < 6; i += 1) {
      attempts.push(
        (await signIn({ username: "admin", password: "nope" }, "4.4.4.4"))
          .status,
      );
    }
    expect(attempts).toEqual([401, 401, 401, 401, 401, 429]);
  });

  test("checks unknown usernames with the same Argon2 parameters as local passwords", async () => {
    const verify = spyOn(Bun.password, "verify");
    try {
      const response = await signIn({ username: "ghost", password }, "6.6.6.6");
      expect(response.status).toBe(401);
      expect(verify).toHaveBeenCalledTimes(1);
      // The PHC prefix contains the algorithm, version, and cost parameters.
      const parameters = passwordHash.split("$").slice(0, 4).join("$");
      expect(verify).toHaveBeenCalledWith(
        password,
        expect.stringContaining(parameters + "$"),
      );
    } finally {
      verify.mockRestore();
    }
  });

  test("limits concurrent password checks", async () => {
    let release: (valid: boolean) => void = () => undefined;
    const pending = new Promise<boolean>((resolve) => {
      release = resolve;
    });
    const verify = spyOn(Bun.password, "verify").mockImplementation(
      () => pending,
    );
    try {
      const inFlight = [1, 2, 3, 4].map((index) =>
        signIn({ username: "admin", password }, `7.7.7.${index}`),
      );
      await Bun.sleep(0);
      expect(
        (await signIn({ username: "admin", password }, "7.7.7.5")).status,
      ).toBe(429);
      release(false);
      expect(
        (await Promise.all(inFlight)).map((response) => response.status),
      ).toEqual([401, 401, 401, 401]);
    } finally {
      verify.mockRestore();
    }
  });

  test("rate limits API key sign-in attempts per client", async () => {
    const attempt = (ip: string) =>
      call("/api/auth/api-key", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-internal-real-ip": ip,
        },
        body: JSON.stringify({ apiKey: "hwb_not-a-real-key" }),
      });
    const statuses = [];
    for (let i = 0; i < 31; i += 1) {
      statuses.push((await attempt("9.9.9.9")).status);
    }
    expect(statuses.slice(0, 30).every((status) => status === 401)).toBe(true);
    expect(statuses[30]).toBe(429);
    expect((await attempt("9.9.9.10")).status).toBe(401);
  });

  test("rejects API key sign-in from another origin", async () => {
    const credentials = getLocalCredentialsByUsername("admin");
    if (credentials === undefined) {
      throw new Error("Expected seeded credentials");
    }
    const { secret } = createApiKeyForUser({
      userId: credentials.userId,
      name: "dashboard",
    });
    const apiKeySignIn = (origin: string) =>
      call("/api/auth/api-key", {
        method: "POST",
        headers: { "content-type": "application/json", origin },
        body: JSON.stringify({ apiKey: secret }),
      });

    const crossOrigin = await apiKeySignIn("https://evil.example");
    expect(crossOrigin.status).toBe(403);
    expect(crossOrigin.headers.get("set-cookie")).toBeNull();
    expect((await apiKeySignIn("https://workbench.example")).status).toBe(200);
  });

  test("signs in with a key holding every scope offered while mail is off", async () => {
    const credentials = getLocalCredentialsByUsername("admin");
    if (credentials === undefined) {
      throw new Error("Expected seeded credentials");
    }
    const apiKeySignIn = (scopes?: ApiKeyScope[]) => {
      const { secret } = createApiKeyForUser({
        userId: credentials.userId,
        name: "dashboard",
        scopes,
      });
      return call("/api/auth/api-key", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ apiKey: secret }),
      });
    };
    const offered: ApiKeyScope[] = [
      "instances:read",
      "instances:write",
      "instances:delete",
      "logs:read",
      "logs:stream",
      "phones:read",
      "phones:write",
    ];

    const signedIn = await apiKeySignIn(offered);
    expect(signedIn.status).toBe(200);
    const user = await call("/api/user", {
      headers: { cookie: sessionCookie(signedIn) },
    });
    expect(user.status).toBe(200);

    expect((await apiKeySignIn()).status).toBe(200);
    expect(
      (await apiKeySignIn(offered.filter((scope) => scope !== "phones:write")))
        .status,
    ).toBe(403);
  });

  test("creates keys with only the scopes this deployment offers by default", () => {
    const credentials = getLocalCredentialsByUsername("admin");
    if (credentials === undefined) {
      throw new Error("Expected seeded credentials");
    }
    const { apiKey } = createApiKeyForUser({
      userId: credentials.userId,
      name: "default",
    });
    expect(apiKey.scopes.some((scope) => scope.startsWith("mailboxes:"))).toBe(
      false,
    );
  });

  test("disables Google sign-in", async () => {
    expect((await call("/api/auth/google")).status).toBe(404);
  });
});
