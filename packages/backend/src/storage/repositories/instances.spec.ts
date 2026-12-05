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
  getInstanceById,
  getServableInstanceById,
  mutateInstance,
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

describe("updateInstance", () => {
  test("writes updates inside a transaction and refreshes the servable cache", () => {
    addInstance(createInstance());
    expect(getServableInstanceById("inst-1")?.raw).toContain("first");

    const saved = updateInstance("inst-1", (instance) => ({
      ...instance,
      label: "renamed",
      routes: [],
    }));

    expect(saved?.label).toBe("renamed");
    expect(getInstanceById("inst-1")?.label).toBe("renamed");
    expect(getServableInstanceById("inst-1")?.routes).toEqual([]);
  });

  test("does not write instances that expired or were deleted", () => {
    addInstance(createInstance({ expiresAt: Date.now() + 60_000 }));
    getDb()
      .update(instances)
      .set({ expiresAt: Date.now() - 1 })
      .where(eq(instances.id, "inst-1"))
      .run();

    expect(
      updateInstance("inst-1", (instance) => ({ ...instance, label: "late" })),
    ).toBeUndefined();
    deleteInstance("inst-1");
    expect(
      updateInstance("inst-1", (instance) => ({ ...instance, label: "gone" })),
    ).toBeUndefined();
    expect(getDb().select().from(instances).all()).toEqual([]);
  });

  test("returns decision result without writing when mutateInstance declines", () => {
    addInstance(createInstance());
    const outcome = mutateInstance("inst-1", (current) => ({
      result: current?.ownerId,
    }));
    expect(outcome).toBe("user-1");
    expect(getInstanceById("inst-1")?.raw).toContain("first");
  });
});
