import type { UserNotice } from "shared";
import { UserNoticeSchema } from "shared";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { getDb } from "../db";
import { toDomainUserNotice } from "../records";
import { userNotices } from "../schema";

export function getPendingNoticesForUser(userId: string): UserNotice[] {
  return getDb()
    .select()
    .from(userNotices)
    .where(
      and(eq(userNotices.userId, userId), isNull(userNotices.acknowledgedAt)),
    )
    .orderBy(asc(userNotices.createdAt), asc(userNotices.id))
    .all()
    .map((row) => toDomainUserNotice(row));
}

export function acknowledgeUserNotice(
  noticeId: string,
  userId: string,
): UserNotice | undefined {
  const currentRow = getDb()
    .select()
    .from(userNotices)
    .where(and(eq(userNotices.id, noticeId), eq(userNotices.userId, userId)))
    .get();

  if (currentRow === undefined) {
    return undefined;
  }

  const current = toDomainUserNotice(currentRow);
  const updated: UserNotice = {
    ...current,
    acknowledgedAt: Date.now(),
  };
  UserNoticeSchema.parse(updated);

  getDb()
    .update(userNotices)
    .set({ acknowledgedAt: updated.acknowledgedAt ?? null })
    .where(and(eq(userNotices.id, noticeId), eq(userNotices.userId, userId)))
    .run();

  return updated;
}

export function acknowledgeUserNotices(userId: string, ids?: string[]): number {
  if (ids?.length === 0) {
    return 0;
  }
  return getDb()
    .update(userNotices)
    .set({ acknowledgedAt: Date.now() })
    .where(
      and(
        eq(userNotices.userId, userId),
        isNull(userNotices.acknowledgedAt),
        ids === undefined ? undefined : inArray(userNotices.id, ids),
      ),
    )
    .returning({ id: userNotices.id })
    .all().length;
}

export function getRemovalNoticeForInstance(
  instanceId: string,
  userId: string,
): UserNotice | undefined {
  const row = getDb()
    .select()
    .from(userNotices)
    .where(
      and(
        eq(userNotices.instanceId, instanceId),
        eq(userNotices.userId, userId),
      ),
    )
    .get();
  return row === undefined ? undefined : toDomainUserNotice(row);
}
