import type { Log } from "shared";
import { LogSchema } from "shared";
import { and, asc, desc, eq, gt, gte, lt, sql } from "drizzle-orm";
import { getDb, preparedStatement } from "../db";
import {
  flushDiscordNotificationQueue,
  queueDiscordNotification,
} from "../../server/webhooks";
import { getActiveWebhookIdsForInstance } from "./instances";
import {
  isDiscordMutedForInstance,
  recordRequestAndMaybeTombstoneInTransaction,
} from "./moderation";
import { logs } from "../schema";
import { getWebhooksByIds } from "./webhooks";

const notifyWebhooks = (log: Log, now: number): void => {
  try {
    const webhookIds = getActiveWebhookIdsForInstance(log.instanceId, now);
    if (webhookIds.length === 0) {
      return;
    }
    if (isDiscordMutedForInstance(log.instanceId, now)) {
      return;
    }
    const webhooks = getWebhooksByIds(webhookIds);
    for (const webhook of webhooks) {
      queueDiscordNotification(webhook, log);
    }
  } catch (error) {
    console.error("Error sending webhook notifications:", error);
  }
};

const toLog = ({
  route,
  seq: _seq,
  ...log
}: Omit<Log, "route"> & { route: string | null; seq?: number }): Log =>
  route === null ? log : { ...log, route };

export type AddLogOutcome = { log: Log; tombstoned: boolean };

const insertLogStatement = preparedStatement((db) =>
  db
    .insert(logs)
    .values({
      id: sql.placeholder("id"),
      instanceId: sql.placeholder("instanceId"),
      type: sql.placeholder("type"),
      timestamp: sql.placeholder("timestamp"),
      address: sql.placeholder("address"),
      raw: sql.placeholder("raw"),
      route: sql.placeholder("route"),
    })
    .prepare(),
);

type LogTransaction = Parameters<
  typeof recordRequestAndMaybeTombstoneInTransaction
>[0];

const recordLogInTransaction = (tx: LogTransaction, log: Log): boolean => {
  const outcome = recordRequestAndMaybeTombstoneInTransaction(
    tx,
    log.instanceId,
    log.timestamp,
  );
  if (outcome === "counted") {
    insertLogStatement().run({ ...log, route: log.route ?? null });
  }
  return outcome !== "counted";
};

const completeLog = (log: Log, tombstoned: boolean): AddLogOutcome => {
  if (!tombstoned) {
    notifyWebhooks(log, log.timestamp);
  }
  return { log, tombstoned };
};

export function addLogWithOutcome(log: Log): AddLogOutcome {
  const parsed = LogSchema.parse(log);
  const tombstoned = getDb().transaction(
    (tx) => recordLogInTransaction(tx, parsed),
    { behavior: "immediate" },
  );
  return completeLog(parsed, tombstoned);
}

type PendingLog = {
  log: Log;
  resolve: (outcome: AddLogOutcome) => void;
  reject: (error: unknown) => void;
};

let pendingLogs: PendingLog[] = [];

// A WAL commit costs more than the inserts it carries, so logs queued in the
// same event-loop turn share one transaction. A failed batch is retried one
// log at a time so a single bad log only fails itself.
export function flushPendingLogs(): void {
  const batch = pendingLogs;
  pendingLogs = [];
  if (batch.length === 0) {
    return;
  }
  let tombstoned: boolean[];
  try {
    tombstoned = getDb().transaction(
      (tx) => batch.map(({ log }) => recordLogInTransaction(tx, log)),
      { behavior: "immediate" },
    );
  } catch {
    for (const { log, resolve, reject } of batch) {
      try {
        resolve(addLogWithOutcome(log));
      } catch (error) {
        reject(error);
      }
    }
    return;
  }
  batch.forEach(({ log, resolve }, index) => {
    resolve(completeLog(log, tombstoned[index] === true));
  });
}

export function queueLog(log: Log): Promise<AddLogOutcome> {
  const parsed = LogSchema.parse(log);
  return new Promise((resolve, reject) => {
    if (pendingLogs.length === 0) {
      setImmediate(flushPendingLogs);
    }
    pendingLogs.push({ log: parsed, resolve, reject });
  });
}

export function addLog(log: Log): Log {
  return addLogWithOutcome(log).log;
}

export async function flushPendingWebhookNotifications(): Promise<void> {
  await flushDiscordNotificationQueue();
}

export function getLogsForInstance(instanceId: string): Log[] {
  return getDb()
    .select({
      id: logs.id,
      instanceId: logs.instanceId,
      type: logs.type,
      timestamp: logs.timestamp,
      address: logs.address,
      raw: logs.raw,
      route: logs.route,
    })
    .from(logs)
    .where(eq(logs.instanceId, instanceId))
    .orderBy(asc(logs.seq))
    .all()
    .map(toLog);
}

export function getRecentLogsForInstance(
  instanceId: string,
  limit: number,
): Log[] {
  return getRecentLogsForInstancePage({ instanceId, limit }).logs;
}

type GetRecentLogsPageInput = {
  instanceId: string;
  limit: number;
  before?: LogsPageCursor;
  type?: Log["type"];
};

type RecentLogsPage = {
  logs: Log[];
  olderCursor?: LogsPageCursor;
};

export function getRecentLogsForInstancePage(
  input: GetRecentLogsPageInput,
): RecentLogsPage {
  const filters = [eq(logs.instanceId, input.instanceId)];
  if (input.before !== undefined) {
    filters.push(lt(logs.seq, input.before.seq));
  }
  if (input.type !== undefined) {
    filters.push(eq(logs.type, input.type));
  }
  const rows = getDb()
    .select({
      seq: logs.seq,
      id: logs.id,
      instanceId: logs.instanceId,
      type: logs.type,
      timestamp: logs.timestamp,
      address: logs.address,
      raw: logs.raw,
      route: logs.route,
    })
    .from(logs)
    .where(and(...filters))
    .orderBy(desc(logs.seq))
    .limit(input.limit + 1)
    .all();

  const pageRows = rows.slice(0, input.limit);
  const oldestIncluded = pageRows.at(-1);
  return {
    logs: pageRows.map(toLog).reverse(),
    olderCursor:
      rows.length > input.limit && oldestIncluded !== undefined
        ? { seq: oldestIncluded.seq }
        : undefined,
  };
}

export type LogsPageCursor = {
  seq: number;
};

type GetLogsPageInput = {
  instanceId: string;
  limit: number;
  cursor?: LogsPageCursor;
  type?: Log["type"];
  sinceTimestamp?: number;
};

type LogsPage = {
  logs: Log[];
  nextCursor?: LogsPageCursor;
  resumeCursor?: LogsPageCursor;
};

export function getLogsForInstancePage(input: GetLogsPageInput): LogsPage {
  const filters = [eq(logs.instanceId, input.instanceId)];
  if (input.cursor !== undefined) {
    filters.push(gt(logs.seq, input.cursor.seq));
  }
  if (input.type !== undefined) {
    filters.push(eq(logs.type, input.type));
  }
  if (input.sinceTimestamp !== undefined) {
    filters.push(gte(logs.timestamp, input.sinceTimestamp));
  }

  const rows = getDb()
    .select({
      seq: logs.seq,
      id: logs.id,
      instanceId: logs.instanceId,
      type: logs.type,
      timestamp: logs.timestamp,
      address: logs.address,
      raw: logs.raw,
      route: logs.route,
    })
    .from(logs)
    .where(and(...filters))
    .orderBy(asc(logs.seq))
    .limit(input.limit + 1)
    .all();

  const pageRows = rows.slice(0, input.limit);
  const lastRow = pageRows.at(-1);

  return {
    logs: pageRows.map(toLog),
    resumeCursor:
      lastRow === undefined
        ? input.cursor
        : {
            seq: lastRow.seq,
          },
    nextCursor:
      rows.length > input.limit && lastRow !== undefined
        ? { seq: lastRow.seq }
        : undefined,
  };
}

export function clearLogsForInstance(instanceId: string): void {
  getDb().delete(logs).where(eq(logs.instanceId, instanceId)).run();
}
