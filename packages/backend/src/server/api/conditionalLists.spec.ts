import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Elysia } from "elysia";

process.env.JWT_SECRET = "conditional-list-test-secret";
process.env.SMTP_ENABLED = "true";

const { addInstance, addMailbox, addUser, closeDb, initDb } =
  await import("../../storage");
const { issueAuthToken } = await import("../auth");
const { instancesRoutes } = await import("./instances/routes");
const { mailboxesRoutes } = await import("./mailboxes/routes");

const app = new Elysia().use(instancesRoutes).use(mailboxesRoutes);
let dataDir = "";

const list = async (pathName: string, userId: string, ifNoneMatch?: string) => {
  const headers = new Headers({
    authorization: `Bearer ${await issueAuthToken(userId)}`,
  });
  if (ifNoneMatch !== undefined) {
    headers.set("if-none-match", ifNoneMatch);
  }
  return app.handle(new Request(`http://localhost${pathName}`, { headers }));
};

const addOwnedInstance = (id: string) =>
  addInstance({
    id,
    ownerId: "owner-1",
    createdAt: Date.now(),
    webhookIds: [],
    public: false,
    locked: false,
    raw: "HTTP/1.1 200 OK\r\n\r\nok",
    routes: [],
  });

const addOwnedMailbox = (id: string) =>
  addMailbox({
    id,
    ownerId: "owner-1",
    localPart: id,
    createdAt: Date.now(),
  });

describe.each([
  { pathName: "/api/instances", add: addOwnedInstance },
  { pathName: "/api/mailboxes", add: addOwnedMailbox },
])("conditional GET $pathName", ({ pathName, add }) => {
  beforeEach(() => {
    dataDir = mkdtempSync(path.join(tmpdir(), "httpworkbench-conditional-"));
    const result = initDb({ dataDir, reset: true });
    if (result.kind === "error") {
      throw result.error;
    }
    addUser({ id: "owner-1", googleId: "google-1", createdAt: 1 });
    addUser({ id: "owner-2", googleId: "google-2", createdAt: 1 });
    add("first001");
  });

  afterEach(() => {
    closeDb();
    rmSync(dataDir, { recursive: true, force: true });
  });

  test("makes browsers revalidate a private response", async () => {
    const response = await list(pathName, "owner-1");

    expect(response.status).toBe(200);
    expect(response.headers.get("etag")).toMatch(/^W\/"[\w-]+"$/);
    expect(response.headers.get("cache-control")).toBe("private, no-cache");
    expect(response.headers.get("vary")).toBe("Authorization, Cookie");
    expect(response.headers.get("content-type")).toStartWith(
      "application/json",
    );
    expect(await response.json()).toHaveLength(1);
  });

  test("answers an unchanged list with an empty 304", async () => {
    const etag = (await list(pathName, "owner-1")).headers.get("etag") ?? "";

    const response = await list(pathName, "owner-1", etag);

    expect(response.status).toBe(304);
    expect(response.headers.get("etag")).toBe(etag);
    expect(response.headers.get("cache-control")).toBe("private, no-cache");
    expect(await response.text()).toBe("");
    expect((await list(pathName, "owner-1", `"other", ${etag}`)).status).toBe(
      304,
    );
  });

  test("sends the list again once it changes", async () => {
    const etag = (await list(pathName, "owner-1")).headers.get("etag") ?? "";
    add("second01");

    const response = await list(pathName, "owner-1", etag);

    expect(response.status).toBe(200);
    expect(response.headers.get("etag")).not.toBe(etag);
    expect(await response.json()).toHaveLength(2);
  });

  test("does not confirm another user's cached list", async () => {
    const etag = (await list(pathName, "owner-1")).headers.get("etag") ?? "";

    const response = await list(pathName, "owner-2", etag);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([]);
  });

  test("still requires authentication", async () => {
    const etag = (await list(pathName, "owner-1")).headers.get("etag") ?? "";

    const response = await app.handle(
      new Request(`http://localhost${pathName}`, {
        headers: { "if-none-match": etag },
      }),
    );

    expect(response.status).toBe(401);
  });
});
