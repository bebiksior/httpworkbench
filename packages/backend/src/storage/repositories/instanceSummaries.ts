import type { InstanceSummary } from "shared";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  lt,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { getDb } from "../db";
import { toDomainInstanceSummary } from "../records";
import { instances, logs } from "../schema";
import { activeInstanceCondition } from "./instances";

export function getInstanceSummariesByOwner(
  ownerId: string,
): InstanceSummary[] {
  const rows = getDb()
    .select({
      id: instances.id,
      ownerId: instances.ownerId,
      createdAt: instances.createdAt,
      expiresAt: instances.expiresAt,
      label: instances.label,
      isPublic: instances.isPublic,
      isLocked: instances.isLocked,
      createdByApiKeyId: instances.createdByApiKeyId,
      logCount: count(logs.id),
    })
    .from(instances)
    .leftJoin(logs, eq(logs.instanceId, instances.id))
    .where(
      and(eq(instances.ownerId, ownerId), activeInstanceCondition(Date.now())),
    )
    .groupBy(instances.id)
    .orderBy(asc(instances.createdAt), asc(instances.id))
    .all();

  return rows.map(toDomainInstanceSummary);
}

export function getInstanceSummariesByIds(
  ids: string[],
  ownerId: string,
): InstanceSummary[] {
  if (ids.length === 0) {
    return [];
  }

  const rows = getDb()
    .select({
      id: instances.id,
      ownerId: instances.ownerId,
      createdAt: instances.createdAt,
      expiresAt: instances.expiresAt,
      label: instances.label,
      isPublic: instances.isPublic,
      isLocked: instances.isLocked,
      createdByApiKeyId: instances.createdByApiKeyId,
      logCount: count(logs.id),
    })
    .from(instances)
    .leftJoin(logs, eq(logs.instanceId, instances.id))
    .where(
      and(
        inArray(instances.id, ids),
        eq(instances.ownerId, ownerId),
        activeInstanceCondition(Date.now()),
      ),
    )
    .groupBy(instances.id)
    .all();

  const summariesById = new Map(
    rows.map((row) => {
      const summary = toDomainInstanceSummary(row);
      return [summary.id, summary] as const;
    }),
  );
  return ids.flatMap((id) => {
    const summary = summariesById.get(id);
    return summary === undefined ? [] : [summary];
  });
}

export type InstanceFilters = {
  query?: string;
  labelPrefix?: string;
  createdAfter?: number;
  createdBefore?: number;
  hasLogs?: boolean;
  maxLogCount?: number;
  locked?: boolean;
  createdByApiKeyId?: string;
};

export const logCountExpression = sql<number>`(select count(*) from ${logs} where ${logs.instanceId} = ${instances.id})`;

const instanceFilterConditions = (
  ownerId: string,
  filters: InstanceFilters,
  now: number,
): SQL[] => {
  const conditions: (SQL | undefined)[] = [
    eq(instances.ownerId, ownerId),
    activeInstanceCondition(now),
  ];
  const query = filters.query?.trim().toLowerCase();
  if (query !== undefined && query !== "") {
    conditions.push(
      or(
        sql`instr(lower(${instances.label}), ${query}) > 0`,
        sql`instr(${instances.id}, ${query}) > 0`,
      ),
    );
  }
  if (filters.labelPrefix !== undefined && filters.labelPrefix !== "") {
    conditions.push(sql`instr(${instances.label}, ${filters.labelPrefix}) = 1`);
  }
  if (filters.createdAfter !== undefined) {
    conditions.push(gte(instances.createdAt, filters.createdAfter));
  }
  if (filters.createdBefore !== undefined) {
    conditions.push(lt(instances.createdAt, filters.createdBefore));
  }
  if (filters.hasLogs !== undefined) {
    conditions.push(
      filters.hasLogs
        ? sql`${logCountExpression} > 0`
        : sql`${logCountExpression} = 0`,
    );
  }
  if (filters.maxLogCount !== undefined) {
    conditions.push(sql`${logCountExpression} <= ${filters.maxLogCount}`);
  }
  if (filters.locked !== undefined) {
    conditions.push(eq(instances.isLocked, filters.locked));
  }
  if (filters.createdByApiKeyId !== undefined) {
    conditions.push(eq(instances.createdByApiKeyId, filters.createdByApiKeyId));
  }
  return conditions.filter((condition) => condition !== undefined);
};

export type InstanceListCursor = { createdAt: number; id: string };

export function listInstanceSummaries(input: {
  ownerId: string;
  filters: InstanceFilters;
  limit: number;
  after?: InstanceListCursor;
}): { instances: InstanceSummary[]; total: number; next?: InstanceListCursor } {
  const now = Date.now();
  const conditions = instanceFilterConditions(
    input.ownerId,
    input.filters,
    now,
  );
  const total =
    getDb()
      .select({ count: count() })
      .from(instances)
      .where(and(...conditions))
      .get()?.count ?? 0;
  const pageConditions =
    input.after === undefined
      ? conditions
      : [
          ...conditions,
          or(
            lt(instances.createdAt, input.after.createdAt),
            and(
              eq(instances.createdAt, input.after.createdAt),
              lt(instances.id, input.after.id),
            ),
          ),
        ];
  const rows = getDb()
    .select({
      id: instances.id,
      ownerId: instances.ownerId,
      createdAt: instances.createdAt,
      expiresAt: instances.expiresAt,
      label: instances.label,
      isPublic: instances.isPublic,
      isLocked: instances.isLocked,
      createdByApiKeyId: instances.createdByApiKeyId,
      logCount: logCountExpression,
    })
    .from(instances)
    .where(and(...pageConditions))
    .orderBy(desc(instances.createdAt), desc(instances.id))
    .limit(input.limit + 1)
    .all();
  const page = rows.slice(0, input.limit).map(toDomainInstanceSummary);
  const last = page[page.length - 1];
  return {
    instances: page,
    total,
    next:
      rows.length > input.limit && last !== undefined
        ? { createdAt: last.createdAt, id: last.id }
        : undefined,
  };
}

export function deleteUnlockedInstancesMatching(input: {
  ownerId: string;
  filters: InstanceFilters;
  dryRun?: boolean;
}): string[] {
  const conditions = [
    ...instanceFilterConditions(input.ownerId, input.filters, Date.now()),
    eq(instances.isLocked, false),
  ];
  if (input.dryRun === true) {
    return getDb()
      .select({ id: instances.id })
      .from(instances)
      .where(and(...conditions))
      .orderBy(asc(instances.createdAt), asc(instances.id))
      .all()
      .map(({ id }) => id);
  }
  return getDb()
    .delete(instances)
    .where(and(...conditions))
    .returning({ id: instances.id })
    .all()
    .map(({ id }) => id);
}
