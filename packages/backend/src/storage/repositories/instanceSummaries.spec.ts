import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { closeDb, getDb, initDb } from "../db";
import { logs } from "../schema";
import { addInstance } from "./instances";
import {
  deleteUnlockedInstancesMatching,
  getInstanceSummariesByOwner,
  listInstanceSummaries,
} from "./instanceSummaries";
import { removeUnusedApiKeyInstances } from "./instanceExpiry";

let dataDir = "";

const seed = (logCounts: number[]) => {
  logCounts.forEach((logCount, index) => {
    const id = `inst-${index}`;
    addInstance({
      id,
      ownerId: "user-1",
      createdAt: index,
      webhookIds: [],
      raw: "HTTP/1.1 200 OK\r\n\r\nok",
      createdByApiKeyId: "key-1",
    });
    for (let log = 0; log < logCount; log += 1) {
      getDb()
        .insert(logs)
        .values({
          id: `${id}-log-${log}`,
          instanceId: id,
          type: "http",
          timestamp: log,
          address: "127.0.0.1",
          raw: "GET / HTTP/1.1",
        })
        .run();
    }
  });
};

const ids = (summaries: { id: string }[]) => summaries.map(({ id }) => id);

beforeEach(() => {
  dataDir = mkdtempSync(path.join(tmpdir(), "httpworkbench-summaries-"));
  initDb({ dataDir, reset: true });
});

afterEach(() => {
  closeDb();
  rmSync(dataDir, { recursive: true, force: true });
});

describe("instance summaries", () => {
  test("counts logs for every listed instance and page", () => {
    seed([0, 3, 1]);

    expect(
      getInstanceSummariesByOwner("user-1").map((summary) => summary.logCount),
    ).toEqual([0, 3, 1]);

    const first = listInstanceSummaries({
      ownerId: "user-1",
      filters: {},
      limit: 2,
    });
    expect(first.instances.map(({ id, logCount }) => [id, logCount])).toEqual([
      ["inst-2", 1],
      ["inst-1", 3],
    ]);
    expect(first.total).toBe(3);

    const second = listInstanceSummaries({
      ownerId: "user-1",
      filters: {},
      limit: 2,
      after: first.next,
    });
    expect(second.instances.map(({ id, logCount }) => [id, logCount])).toEqual([
      ["inst-0", 0],
    ]);
    expect(second.next).toBeUndefined();
  });

  test("filters by log presence and an inclusive maximum log count", () => {
    seed([0, 2, 3]);
    const list = (filters: { hasLogs?: boolean; maxLogCount?: number }) =>
      listInstanceSummaries({ ownerId: "user-1", filters, limit: 10 });

    expect(ids(list({ hasLogs: true }).instances)).toEqual([
      "inst-2",
      "inst-1",
    ]);
    expect(ids(list({ hasLogs: false }).instances)).toEqual(["inst-0"]);
    expect(list({ maxLogCount: 2 }).total).toBe(2);
    expect(ids(list({ maxLogCount: 2 }).instances)).toEqual([
      "inst-1",
      "inst-0",
    ]);
    expect(ids(list({ maxLogCount: 0 }).instances)).toEqual(["inst-0"]);
    expect(
      deleteUnlockedInstancesMatching({
        ownerId: "user-1",
        filters: { maxLogCount: 2, hasLogs: true },
        dryRun: true,
      }),
    ).toEqual(["inst-1"]);
  });

  test("reaps only unused API key instances", () => {
    seed([0, 1]);

    expect(removeUnusedApiKeyInstances(10)).toEqual(["inst-0"]);
    expect(ids(getInstanceSummariesByOwner("user-1"))).toEqual(["inst-1"]);
  });
});
