import { GUEST_OWNER_ID } from "shared";
import { and, asc, eq, isNotNull, lt, lte, ne, sql } from "drizzle-orm";
import { getDb } from "../db";
import { instances } from "../schema";
import { logCountExpression } from "./instanceSummaries";

export function removeUnusedApiKeyInstances(createdBefore: number): string[] {
  return getDb()
    .delete(instances)
    .where(
      and(
        isNotNull(instances.createdByApiKeyId),
        lt(instances.createdAt, createdBefore),
        eq(instances.isLocked, false),
        eq(instances.isPublic, false),
        ne(instances.ownerId, GUEST_OWNER_ID),
        sql`${logCountExpression} = 0`,
      ),
    )
    .returning({ id: instances.id })
    .all()
    .map(({ id }) => id);
}

export function removeExpiredInstances(now: number): string[] {
  const expiredCondition = and(
    isNotNull(instances.expiresAt),
    lte(instances.expiresAt, now),
  );
  const rows = getDb()
    .select({ id: instances.id })
    .from(instances)
    .where(expiredCondition)
    .orderBy(asc(instances.expiresAt), asc(instances.id))
    .all();

  const removedIds = rows.map((row) => row.id);
  if (removedIds.length === 0) {
    return [];
  }

  getDb().delete(instances).where(expiredCondition).run();

  return removedIds;
}
