import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Elysia } from "elysia";
import type { ApiKeyScope } from "shared";

process.env.JWT_SECRET = "phones-test-secret";
process.env.CREDENTIALS_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
// Alice's credentials sealed by the v1 scheme with the JWT_SECRET above.
const legacyAliceCiphertext =
  "v1.TV9sLj7X8yH7oh9s.QJwRQW8ON4ylZCXR_fXMw2So0jmslmxZYHvOnFqzQ-rxAFRl86k8hJqffcaCMiaylTTTuJffF6cD2f6FFjbeGz4Xd1Ed3JCSy_I";
process.env.DOMAIN = "test.local";

type FakeSms = {
  id: string;
  from: string;
  to: string;
  createdAt: string;
  smsContent: string;
  parsedCode: string | null;
  encrypted: boolean;
};

type FakeAccount = {
  username: string;
  rentals: { id: string; number: string; alwaysOn: boolean }[];
  sms: Record<string, FakeSms[]>;
  beforeListRentals?: (signal: AbortSignal) => Promise<void>;
};

const accounts = new Map<string, FakeAccount>();
const realFetch = globalThis.fetch;

const page = (data: unknown[]) => ({
  data,
  hasNext: false,
  hasPrevious: false,
  count: data.length,
  links: { current: null, previous: null, next: null },
});

const fakeTextverified = async (request: Request): Promise<Response> => {
  const url = new URL(request.url);
  if (url.pathname === "/api/pub/v2/auth") {
    const key = request.headers.get("x-api-key") ?? "";
    const account = accounts.get(key);
    return account?.username === request.headers.get("x-api-username")
      ? Response.json({
          token: `tok_${key}`,
          expiresIn: 900,
          expiresAt: new Date(Date.now() + 900_000).toISOString(),
        })
      : new Response("", { status: 401 });
  }
  const token = request.headers
    .get("authorization")
    ?.replace("Bearer tok_", "");
  const account = accounts.get(token ?? "");
  if (account === undefined) {
    return new Response("", { status: 401 });
  }
  if (url.pathname === "/api/pub/v2/reservations/rental/renewable") {
    await account.beforeListRentals?.(request.signal);
    return Response.json(
      page(
        account.rentals.map((rental) => ({
          ...rental,
          state: "renewableActive",
        })),
      ),
    );
  }
  if (url.pathname === "/api/pub/v2/reservations/rental/nonrenewable") {
    return Response.json(page([]));
  }
  if (url.pathname === "/api/pub/v2/sms") {
    const id = url.searchParams.get("reservationId") ?? "";
    return Response.json(page([...(account.sms[id] ?? [])].reverse()));
  }
  return new Response("", { status: 404 });
};

const addSms = (account: FakeAccount, rentalId: string, text: string) => {
  const list = (account.sms[rentalId] ??= []);
  list.push({
    id: `sms_${rentalId}_${list.length + 1}`,
    from: "22000",
    to: account.rentals.find((rental) => rental.id === rentalId)?.number ?? "",
    createdAt: new Date().toISOString(),
    smsContent: text,
    parsedCode: text.match(/\d{6}/)?.[0] ?? null,
    encrypted: false,
  });
};

const [
  { addUser, closeDb, getDb, initDb },
  { issueAuthToken },
  { createApiKeyForUser },
  { phonesRoutes },
  { watchPhoneSms },
  { resealPhoneProviderCredentials },
  { closeMcpHandler, handleMcpRequest },
] = await Promise.all([
  import("../../storage"),
  import("../auth"),
  import("../apiKeyAuth"),
  import("../api/phones"),
  import("./service"),
  import("./providerConfig"),
  import("../mcp"),
]);

const app = new Elysia().use(phonesRoutes);

const call = async (
  userId: string,
  pathName: string,
  method = "GET",
  body?: unknown,
) =>
  app.handle(
    new Request(`http://localhost${pathName}`, {
      method,
      headers: {
        authorization: `Bearer ${await issueAuthToken(userId)}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );

const saveTextverified = (userId: string, username: string, apiKey: string) =>
  call(userId, "/api/phone-providers", "POST", {
    provider: "textverified",
    credentials: { username, apiKey },
  });

type ToolResult = {
  isError?: boolean;
  content?: { text?: string }[];
  structuredContent?: Record<string, unknown>;
};

const connectMcp = async (userId: string, scopes?: ApiKeyScope[]) => {
  const apiKey = createApiKeyForUser({
    userId,
    name: "MCP phones",
    scopes,
  }).secret;
  const transport = new StreamableHTTPClientTransport(
    new URL("http://test.local/mcp"),
    {
      requestInit: { headers: { Authorization: `Bearer ${apiKey}` } },
      fetch: async (url, init) => {
        const headers = new Headers(init?.headers);
        headers.set("host", "test.local");
        return handleMcpRequest(
          new Request(url.toString(), { ...init, headers }),
        );
      },
    },
  );
  const client = new Client(
    { name: "test", version: "1.0.0" },
    { versionNegotiation: { mode: { pin: "2026-07-28" } } },
  );
  await client.connect(transport);
  return {
    apiKey,
    client,
    call: async (name: string, args: Record<string, unknown> = {}) =>
      (await client.callTool({ name, arguments: args })) as ToolResult,
  };
};

describe("phones", () => {
  let dataDir = "";
  let alice: FakeAccount;
  let bob: FakeAccount;

  beforeAll(() => {
    globalThis.fetch = (async (
      input: string | URL,
      init?: ConstructorParameters<typeof Request>[1],
    ) =>
      fakeTextverified(
        new Request(input.toString(), init),
      )) as unknown as typeof fetch;
  });

  afterAll(async () => {
    globalThis.fetch = realFetch;
    await closeMcpHandler();
  });

  beforeEach(() => {
    dataDir = mkdtempSync(path.join(tmpdir(), "httpworkbench-phones-"));
    initDb({ dataDir, reset: true });
    addUser({ id: "alice", googleId: "google-a", createdAt: 1 });
    addUser({ id: "bob", googleId: "google-b", createdAt: 1 });
    accounts.clear();
    alice = {
      username: "alice@example.com",
      rentals: [{ id: "lr_alice", number: "3305550100", alwaysOn: true }],
      sms: {},
    };
    bob = {
      username: "bob@example.com",
      rentals: [{ id: "lr_bob", number: "3155550100", alwaysOn: false }],
      sms: {},
    };
    accounts.set("alice-key-0001", alice);
    accounts.set("bob-key-0002", bob);
  });

  afterEach(() => {
    closeDb();
    rmSync(dataDir, { recursive: true, force: true });
  });

  test("stores credentials encrypted and only returns them masked", async () => {
    const saved = await saveTextverified(
      "alice",
      "alice@example.com",
      "alice-key-0001",
    );
    expect(saved.status).toBe(201);
    expect(await saved.json()).toMatchObject({
      provider: "textverified",
      credentials: { username: "alice@example.com", apiKey: "••••0001" },
    });

    const listed = await (await call("alice", "/api/phone-providers")).json();
    expect(JSON.stringify(listed)).not.toContain("alice-key-0001");
    const stored = getDb()
      .$client.query<{ credentialsCiphertext: string }, []>(
        "SELECT credentialsCiphertext FROM phoneProviders",
      )
      .get();
    expect(stored?.credentialsCiphertext).toStartWith("v2.");
    expect(stored?.credentialsCiphertext).not.toContain("alice-key");
    expect(stored?.credentialsCiphertext).not.toContain("alice@example.com");

    const tested = await call(
      "alice",
      "/api/phone-providers/textverified/test",
      "POST",
    );
    expect(await tested.json()).toEqual({ phoneCount: 1 });

    alice.username = "new-login@example.com";
    const revoked = await call(
      "alice",
      "/api/phone-providers/textverified/test",
      "POST",
    );
    expect(revoked.status).toBe(400);
  });

  test("re-encrypts v1 credentials with the credentials key on start", async () => {
    const insert = getDb().$client.prepare(
      "INSERT INTO phoneProviders VALUES (?, 'textverified', ?, 1)",
    );
    insert.run("alice", legacyAliceCiphertext);
    insert.run("bob", legacyAliceCiphertext);
    const storedFor = (userId: string) =>
      getDb()
        .$client.query<{ credentialsCiphertext: string }, [string]>(
          "SELECT credentialsCiphertext FROM phoneProviders WHERE userId = ?",
        )
        .get(userId)?.credentialsCiphertext;

    expect(
      await (await call("alice", "/api/phone-providers")).json(),
    ).toMatchObject([
      { credentials: { username: "alice@example.com", apiKey: "••••0001" } },
    ]);

    const server = new Elysia().use(phonesRoutes).listen(0);
    await server.stop();

    expect(storedFor("alice")).toStartWith("v2.");
    expect(storedFor("bob")).toBe(legacyAliceCiphertext);
    expect((await call("alice", "/api/phones")).status).toBe(200);
    expect(resealPhoneProviderCredentials()).toEqual({
      resealed: 0,
      stale: 0,
      unreadable: 1,
    });
  });

  test("flags credentials it can no longer decrypt instead of masking them", async () => {
    getDb()
      .$client.prepare(
        "INSERT INTO phoneProviders VALUES ('alice', 'textverified', 'v2.unknown.key', 1)",
      )
      .run();

    expect(await (await call("alice", "/api/phone-providers")).json()).toEqual([
      {
        provider: "textverified",
        credentials: {},
        unreadable: true,
        createdAt: 1,
      },
    ]);
  });

  test("fully masks credentials shorter than the displayed suffix", async () => {
    accounts.set("abcd", bob);
    const saved = await saveTextverified("bob", bob.username, "abcd");
    expect(await saved.json()).toMatchObject({
      credentials: { apiKey: "••••" },
    });
    expect(
      await (await call("bob", "/api/phone-providers")).json(),
    ).toMatchObject([{ credentials: { apiKey: "••••" } }]);
  });

  test("rejects an encrypted configuration copied from another user", async () => {
    await saveTextverified("alice", alice.username, "alice-key-0001");
    await saveTextverified("bob", bob.username, "bob-key-0002");
    getDb().$client.run(`
      UPDATE phoneProviders SET credentialsCiphertext = (
        SELECT credentialsCiphertext FROM phoneProviders WHERE userId = 'alice'
      ) WHERE userId = 'bob'
    `);
    const response = await call("bob", "/api/phones");
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: expect.stringContaining("can no longer be decrypted"),
    });
  });

  test("rejects credentials the provider refuses", async () => {
    const saved = await saveTextverified("alice", "alice@example.com", "wrong");
    expect(saved.status).toBe(400);
    expect(await (await call("alice", "/api/phone-providers")).json()).toEqual(
      [],
    );
  });

  test("keeps each user's numbers and SMS to that user", async () => {
    await saveTextverified("alice", "alice@example.com", "alice-key-0001");
    await saveTextverified("bob", "bob@example.com", "bob-key-0002");
    addSms(alice, "lr_alice", "Alice code 111111");

    const alicePhones = await (await call("alice", "/api/phones")).json();
    expect(alicePhones).toEqual([
      {
        id: "lr_alice",
        provider: "textverified",
        number: "+13305550100",
        state: "renewableActive",
        alwaysOn: true,
      },
    ]);
    const bobPhones = (await (await call("bob", "/api/phones")).json()) as {
      id: string;
    }[];
    expect(bobPhones.map((phone) => phone.id)).toEqual(["lr_bob"]);

    expect((await call("bob", "/api/phones/lr_alice/sms")).status).toBe(404);
    expect(
      (await call("bob", "/api/phones/lr_alice/wake", "POST")).status,
    ).toBe(404);
    const aliceSms = (await (
      await call("alice", "/api/phones/lr_alice/sms")
    ).json()) as { messages: { parsedCode?: string }[] };
    expect(aliceSms.messages.map((sms) => sms.parsedCode)).toEqual(["111111"]);

    const bobMcp = await connectMcp("bob");
    try {
      const sms = await bobMcp.call("list_sms", { phoneId: "lr_alice" });
      expect(sms.isError).toBe(true);
      const phones = await bobMcp.call("list_phones");
      expect(JSON.stringify(phones.structuredContent)).not.toContain(
        "lr_alice",
      );
    } finally {
      await bobMcp.client.close();
    }
  });

  test("only a dashboard session can read, replace or remove a user's own provider", async () => {
    await saveTextverified("alice", alice.username, "alice-key-0001");
    const providerRequest = (token: string, method = "GET", suffix = "") =>
      app.handle(
        new Request(`http://localhost/api/phone-providers${suffix}`, {
          method,
          headers: { authorization: `Bearer ${token}` },
        }),
      );
    const phoneKey = createApiKeyForUser({
      userId: "alice",
      name: "phones only",
      scopes: ["phones:read", "phones:write"],
    });
    const fullKey = createApiKeyForUser({ userId: "alice", name: "full" });

    expect((await providerRequest(phoneKey.secret)).status).toBe(401);
    expect((await providerRequest(fullKey.secret)).status).toBe(401);
    expect(
      (await providerRequest(await issueAuthToken("alice", phoneKey))).status,
    ).toBe(401);
    expect(
      (await providerRequest(await issueAuthToken("alice", fullKey))).status,
    ).toBe(200);

    const bobToken = await issueAuthToken("bob");
    expect(await (await providerRequest(bobToken)).json()).toEqual([]);
    expect(
      (await providerRequest(bobToken, "POST", "/textverified/test")).status,
    ).toBe(404);
    expect(
      (await providerRequest(bobToken, "DELETE", "/textverified")).status,
    ).toBe(404);
    expect((await call("alice", "/api/phones")).status).toBe(200);

    const mcp = await connectMcp("alice");
    try {
      const { tools } = await mcp.client.listTools();
      expect(tools.filter((tool) => tool.name.includes("provider"))).toEqual(
        [],
      );
      const phones = await mcp.call("list_phones");
      expect(JSON.stringify(phones)).not.toContain("alice-key");
    } finally {
      await mcp.client.close();
    }
  });

  test("forgets numbers when the provider is removed", async () => {
    await saveTextverified("alice", "alice@example.com", "alice-key-0001");
    expect(
      (await call("alice", "/api/phone-providers/textverified", "DELETE"))
        .status,
    ).toBe(200);
    const phones = await call("alice", "/api/phones");
    expect(phones.status).toBe(409);
  });

  test("an in-flight inventory request cannot repopulate a removed provider", async () => {
    await saveTextverified("bob", bob.username, "bob-key-0002");
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    bob.beforeListRentals = () => {
      started.resolve();
      return release.promise;
    };

    const inFlight = call("bob", "/api/phones");
    await started.promise;
    try {
      expect(
        (await call("bob", "/api/phone-providers/textverified", "DELETE"))
          .status,
      ).toBe(200);
    } finally {
      release.resolve();
      await inFlight;
    }
    expect((await call("bob", "/api/phones")).status).toBe(409);
  });

  test("an update awaiting verification cannot restore deleted credentials", async () => {
    await saveTextverified("bob", bob.username, "bob-key-0002");
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    alice.beforeListRentals = () => {
      started.resolve();
      return release.promise;
    };
    const updating = saveTextverified("bob", alice.username, "alice-key-0001");
    await started.promise;
    try {
      expect(
        (await call("bob", "/api/phone-providers/textverified", "DELETE"))
          .status,
      ).toBe(200);
    } finally {
      release.resolve();
    }
    expect((await updating).status).toBe(409);
    expect(await (await call("bob", "/api/phone-providers")).json()).toEqual(
      [],
    );
  });

  test("bounds a cold watch while the provider is fetching the phone inventory", async () => {
    await saveTextverified("bob", bob.username, "bob-key-0002");
    bob.beforeListRentals = (signal) => delay(500, undefined, { signal });
    const watch = await watchPhoneSms("bob", "lr_bob", {
      timeoutMs: 30,
      signal: new AbortController().signal,
    });
    expect(watch).toMatchObject({ ok: false, error: { status: 504 } });
  });

  test("reports a cancelled watch instead of an empty or timed out one", async () => {
    await saveTextverified("bob", bob.username, "bob-key-0002");
    const controller = new AbortController();
    const watching = watchPhoneSms("bob", "lr_bob", {
      cursor: { at: 0, id: "" },
      timeoutMs: 10_000,
      signal: controller.signal,
    });
    await delay(50);
    controller.abort();

    expect(await watching).toEqual({
      ok: false,
      error: { message: "Watch cancelled", status: 499 },
    });
  });

  test("ends a watch with no new SMS as an empty result when it times out", async () => {
    await saveTextverified("bob", bob.username, "bob-key-0002");
    const watch = await watchPhoneSms("bob", "lr_bob", {
      cursor: { at: 0, id: "" },
      timeoutMs: 50,
      signal: new AbortController().signal,
    });

    expect(watch).toEqual({
      ok: true,
      value: { messages: [], cursor: { at: 0, id: "" } },
    });
  });

  test("rejects a malformed watch_phone cursor as a tool error", async () => {
    await saveTextverified("alice", "alice@example.com", "alice-key-0001");
    const mcp = await connectMcp("alice");
    try {
      const result = await mcp.call("watch_phone", {
        phoneId: "lr_alice",
        cursor: Buffer.from('{"at":"x"}').toString("base64url"),
      });
      expect(result.isError).toBe(true);
      expect(result.content?.[0]?.text).toBe("Invalid cursor");
    } finally {
      await mcp.client.close();
    }
  });

  test("tells agents when no provider is configured", async () => {
    const mcp = await connectMcp("alice");
    try {
      const phones = await mcp.call("list_phones");
      expect(phones.isError).toBe(true);
      expect(phones.content?.[0]?.text).toContain(
        "No phone provider configured",
      );
    } finally {
      await mcp.client.close();
    }
  });

  test("checks the browser origin before mutating a phone provider", async () => {
    const cookie = `auth_token=${await issueAuthToken("alice")}`;
    const testProvider = (origin: string, authorization?: string) =>
      app.handle(
        new Request(
          "https://workbench.example/api/phone-providers/textverified/test",
          {
            method: "POST",
            headers: {
              cookie,
              origin,
              ...(authorization === undefined ? {} : { authorization }),
            },
          },
        ),
      );

    for (const authorization of [
      undefined,
      "Basic x",
      "",
      "Bearer ",
      "Bearer a b",
    ]) {
      expect(
        (
          await testProvider(
            "https://instance.workbench.example",
            authorization,
          )
        ).status,
      ).toBe(403);
      expect(
        (await testProvider("https://workbench.example", authorization)).status,
      ).toBe(404);
    }
  });

  test("testing a provider preserves cached phone inventory when verification fails", async () => {
    await saveTextverified("alice", "alice@example.com", "alice-key-0001");
    const first = await call("alice", "/api/phones");
    expect(first.status).toBe(200);
    expect(await first.json()).toHaveLength(1);

    alice.beforeListRentals = async () => {
      throw new Error("temporary upstream outage");
    };
    const tested = await call(
      "alice",
      "/api/phone-providers/textverified/test",
      "POST",
    );
    expect(tested.status).toBe(502);

    const cached = await call("alice", "/api/phones");
    expect(cached.status).toBe(200);
    expect(await cached.json()).toHaveLength(1);
  });

  test("requires phone scopes", async () => {
    await saveTextverified("alice", "alice@example.com", "alice-key-0001");
    const mcp = await connectMcp("alice", ["mailboxes:read"]);
    try {
      const phones = await mcp.call("list_phones");
      expect(phones.isError).toBe(true);
    } finally {
      await mcp.client.close();
    }
  });

  test("a phone read key can list SMS but cannot wake or configure a phone", async () => {
    await saveTextverified("bob", bob.username, "bob-key-0002");
    const mcp = await connectMcp("bob", ["phones:read"]);
    try {
      const headers = { authorization: `Bearer ${mcp.apiKey}` };
      const request = (path: string, method = "GET") =>
        app.handle(
          new Request(`http://localhost/api/${path}`, { method, headers }),
        );
      expect((await request("phones/lr_bob/sms")).status).toBe(200);
      expect((await request("phones/lr_bob/wake", "POST")).status).toBe(403);
      expect(
        (await request("phone-providers/textverified", "DELETE")).status,
      ).toBe(401);
      const result = await mcp.call("wake_phone", { phoneId: "lr_bob" });
      expect(result.isError).toBe(true);
      expect(result.content?.[0]?.text).toContain("phones:write");
    } finally {
      await mcp.client.close();
    }
  });

  test(
    "watch_phone waits for new SMS and resumes from its cursor",
    async () => {
      await saveTextverified("alice", "alice@example.com", "alice-key-0001");
      addSms(alice, "lr_alice", "Old code 000000");
      await call("alice", "/api/phones/lr_alice/sms?limit=20");
      addSms(alice, "lr_alice", "Already received 000001");
      const mcp = await connectMcp("alice");
      try {
        const watching = mcp.call("watch_phone", { phoneId: "lr_alice" });
        await Bun.sleep(300);
        addSms(alice, "lr_alice", "Your code is 123456");

        const watched = await watching;
        const messages = watched.structuredContent?.messages as {
          parsedCode?: string;
        }[];
        expect(messages.map((sms) => sms.parsedCode)).toEqual(["123456"]);
        expect(watched.structuredContent?.pollAfterMs).toBe(1000);

        const burst = Array.from({ length: 25 }, (_, i) => String(100000 + i));
        for (const code of burst)
          addSms(alice, "lr_alice", `Next code ${code}`);
        const resumed = await mcp.call("watch_phone", {
          phoneId: "lr_alice",
          cursor: watched.structuredContent?.resumeCursor,
        });
        expect(
          (
            resumed.structuredContent?.messages as { parsedCode?: string }[]
          ).map((sms) => sms.parsedCode),
        ).toEqual(burst.slice(0, 20));
        const remaining = await mcp.call("watch_phone", {
          phoneId: "lr_alice",
          cursor: resumed.structuredContent?.resumeCursor,
        });
        expect(
          (
            remaining.structuredContent?.messages as { parsedCode?: string }[]
          ).map((sms) => sms.parsedCode),
        ).toEqual(burst.slice(20));
      } finally {
        await mcp.client.close();
      }
    },
    { timeout: 15_000 },
  );
});
