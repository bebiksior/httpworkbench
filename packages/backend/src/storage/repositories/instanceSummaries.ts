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

const summaryColumns = {
  id: instances.id,
  ownerId: instances.ownerId,
  createdAt: instances.createdAt,
  expiresAt: instances.expiresAt,
  label: instances.label,
  isPublic: instances.isPublic,
  isLocked: instances.isLocked,
  createdByApiKeyId: instances.createdByApiKeyId,
};

// Drizzle leaves columns unqualified in select lists, where "id" would resolve
// to logs.id inside the subquery.
const logsOfInstance = sql`${logs} where ${logs}."instanceId" = ${instances}."id"`;

const logCountExpression = sql<number>`(select count(*) from ${logsOfInstance})`;

export const instanceHasLogs = sql`exists (select 1 from ${logsOfInstance})`;

const logCountAtMost = (max: number) =>
  sql`(select count(*) from (select 1 from ${logsOfInstance} limit ${max + 1})) <= ${max}`;

const logCountsByInstanceId = (ids: string[]) =>
  new Map(
    ids.length === 0
      ? []
      : getDb()
          .select({ instanceId: logs.instanceId, count: count() })
          .from(logs)
          .where(inArray(logs.instanceId, ids))
          .groupBy(logs.instanceId)
          .all()
          .map((row) => [row.instanceId, row.count] as const),
  );

export function getInstanceSummariesByOwner(
  ownerId: string,
): InstanceSummary[] {
  const rows = getDb()
    .select({ ...summaryColumns, logCount: logCountExpression })
    .from(instances)
    .where(
      and(eq(instances.ownerId, ownerId), activeInstanceCondition(Date.now())),
    )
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
    .select({ ...summaryColumns, logCount: logCountExpression })
    .from(instances)
    .where(
      and(
        inArray(instances.id, ids),
        eq(instances.ownerId, ownerId),
        activeInstanceCondition(Date.now()),
      ),
    )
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
      filters.hasLogs ? instanceHasLogs : sql`not ${instanceHasLogs}`,
    );
  }
  if (filters.maxLogCount !== undefined) {
    conditions.push(logCountAtMost(filters.maxLogCount));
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
    .select(summaryColumns)
    .from(instances)
    .where(and(...pageConditions))
    .orderBy(desc(instances.createdAt), desc(instances.id))
    .limit(input.limit + 1)
    .all();
  const pageRows = rows.slice(0, input.limit);
  const logCounts = logCountsByInstanceId(pageRows.map((row) => row.id));
  const page = pageRows.map((row) =>
    toDomainInstanceSummary({ ...row, logCount: logCounts.get(row.id) ?? 0 }),
  );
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

export type DeleteMatchingInstancesInput = {
  ownerId: string;
  filters: InstanceFilters;
  dryRun?: boolean;
};

export function deleteUnlockedInstancesMatching(
  input: DeleteMatchingInstancesInput,
): string[] {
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
