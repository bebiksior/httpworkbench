import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import type { Instance } from "shared";
import { closeDb, getDb, initDb } from "../db";
import { toInstanceRow } from "../records";
import { instances } from "../schema";
import {
  addInstance,
  deleteInstance,
  getServableInstanceById,
  updateInstance,
} from "./instances";

const createInstance = (overrides?: Partial<Instance>): Instance => ({
  id: "inst-1",
  ownerId: "user-1",
  createdAt: 1,
  webhookIds: [],
  public: false,
  locked: false,
  raw: "HTTP/1.1 200 OK\r\n\r\nfirst",
  routes: [{ path: "/a", raw: "HTTP/1.1 200 OK\r\n\r\na" }],
  ...overrides,
});

let dataDir = "";

beforeEach(() => {
  dataDir = mkdtempSync(path.join(tmpdir(), "httpworkbench-instances-"));
  initDb({ dataDir, reset: true });
});

afterEach(() => {
  closeDb();
  rmSync(dataDir, { recursive: true, force: true });
});

describe("getServableInstanceById", () => {
  test("serves updated content after a cached lookup", () => {
    addInstance(createInstance());
    expect(getServableInstanceById("inst-1")?.raw).toBe(
      "HTTP/1.1 200 OK\r\n\r\nfirst",
    );

    updateInstance("inst-1", (instance) => ({
      ...instance,
      raw: "HTTP/1.1 200 OK\r\n\r\nsecond",
      routes: [],
    }));

    expect(getServableInstanceById("inst-1")).toEqual({
      id: "inst-1",
      raw: "HTTP/1.1 200 OK\r\n\r\nsecond",
      routes: [],
    });
  });

  test("stops serving a cached instance once it is deleted or expires", () => {
    addInstance(createInstance());
    addInstance(
      createInstance({ id: "inst-2", expiresAt: Date.now() + 60_000 }),
    );
    expect(getServableInstanceById("inst-1")).toBeDefined();
    expect(getServableInstanceById("inst-2")).toBeDefined();

    deleteInstance("inst-1");
    getDb()
      .update(instances)
      .set({ expiresAt: Date.now() - 1 })
      .where(eq(instances.id, "inst-2"))
      .run();

    expect(getServableInstanceById("inst-1")).toBeUndefined();
    expect(getServableInstanceById("inst-2")).toBeUndefined();
  });

  test("does not serve a cached instance from a previous database", () => {
    addInstance(createInstance());
    expect(getServableInstanceById("inst-1")).toBeDefined();

    initDb({ dataDir, reset: true });
    getDb()
      .insert(instances)
      .values(
        toInstanceRow(createInstance({ raw: "HTTP/1.1 200 OK\r\n\r\nreset" })),
      )
      .run();

    expect(getServableInstanceById("inst-1")?.raw).toBe(
      "HTTP/1.1 200 OK\r\n\r\nreset",
    );
  });
});
