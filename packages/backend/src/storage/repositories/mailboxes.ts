import type { Mailbox, MailboxSummary } from "shared";
import {
  and,
  count,
  desc,
  eq,
  gt,
  isNotNull,
  isNull,
  lte,
  max,
  or,
  sql,
  type Placeholder,
} from "drizzle-orm";
import { getDb, preparedStatement } from "../db";
import { mailboxes, mailMessages } from "../schema";

type MailboxRow = typeof mailboxes.$inferSelect;

export type MailboxRecord = Omit<Mailbox, "address">;
export type MailboxSummaryRecord = Omit<MailboxSummary, "address">;

const activeMailboxCondition = (now: number | Placeholder) =>
  or(isNull(mailboxes.expiresAt), gt(mailboxes.expiresAt, now));

const toMailbox = (row: MailboxRow): MailboxRecord => ({
  id: row.id,
  ownerId: row.ownerId,
  localPart: row.localPart,
  label: row.label ?? undefined,
  createdAt: row.createdAt,
  expiresAt: row.expiresAt ?? undefined,
  locked: row.isLocked,
  public: row.isPublic,
});

export function addMailbox(
  mailbox: Omit<MailboxRecord, "locked" | "public"> & {
    locked?: boolean;
    public?: boolean;
  },
): MailboxRecord {
  const row = getDb()
    .insert(mailboxes)
    .values({
      id: mailbox.id,
      ownerId: mailbox.ownerId,
      localPart: mailbox.localPart,
      label: mailbox.label ?? null,
      createdAt: mailbox.createdAt,
      expiresAt: mailbox.expiresAt ?? null,
      isLocked: mailbox.locked ?? false,
      isPublic: mailbox.public ?? false,
    })
    .returning()
    .get();
  return toMailbox(row);
}

export function getMailboxById(id: string): MailboxRecord | undefined {
  const row = getDb()
    .select()
    .from(mailboxes)
    .where(and(eq(mailboxes.id, id), activeMailboxCondition(Date.now())))
    .get();
  return row === undefined ? undefined : toMailbox(row);
}

const activeMailboxIdStatement = preparedStatement((db) =>
  db
    .select({ id: mailboxes.id })
    .from(mailboxes)
    .where(
      and(
        eq(mailboxes.id, sql.placeholder("id")),
        activeMailboxCondition(sql.placeholder("now")),
      ),
    )
    .prepare(),
);

export function hasActiveMailbox(id: string): boolean {
  return activeMailboxIdStatement().get({ id, now: Date.now() }) !== undefined;
}

export function mailboxIdExists(id: string): boolean {
  return (
    getDb()
      .select({ id: mailboxes.id })
      .from(mailboxes)
      .where(eq(mailboxes.id, id))
      .get() !== undefined
  );
}

export function countActiveMailboxesByOwner(ownerId: string): number {
  return (
    getDb()
      .select({ count: count() })
      .from(mailboxes)
      .where(
        and(eq(mailboxes.ownerId, ownerId), activeMailboxCondition(Date.now())),
      )
      .get()?.count ?? 0
  );
}

export function getMailboxSummariesByOwner(
  ownerId: string,
): MailboxSummaryRecord[] {
  const inbound = eq(mailMessages.direction, "inbound");
  const rows = getDb()
    .select({
      mailbox: mailboxes,
      messageCount: sql<number>`count(${mailMessages.seq})`,
      unreadCount: sql<number>`coalesce(sum(case when ${mailMessages.isRead} = 0 then 1 else 0 end), 0)`,
      lastMessageAt: max(mailMessages.timestamp),
    })
    .from(mailboxes)
    .leftJoin(
      mailMessages,
      and(eq(mailMessages.mailboxId, mailboxes.id), inbound),
    )
    .where(
      and(eq(mailboxes.ownerId, ownerId), activeMailboxCondition(Date.now())),
    )
    .groupBy(mailboxes.id)
    .orderBy(desc(mailboxes.createdAt), desc(mailboxes.id))
    .all();

  return rows.map((row) => ({
    ...toMailbox(row.mailbox),
    messageCount: row.messageCount,
    unreadCount: row.unreadCount,
    lastMessageAt: row.lastMessageAt ?? undefined,
  }));
}

export function updateMailbox(
  id: string,
  patch: Partial<
    Pick<
      MailboxRecord,
      "localPart" | "label" | "expiresAt" | "locked" | "public"
    >
  >,
): MailboxRecord | undefined {
  const values = {
    ...(patch.localPart === undefined ? {} : { localPart: patch.localPart }),
    ...("label" in patch ? { label: patch.label ?? null } : {}),
    ...("expiresAt" in patch ? { expiresAt: patch.expiresAt ?? null } : {}),
    ...(patch.locked === undefined ? {} : { isLocked: patch.locked }),
    ...(patch.public === undefined ? {} : { isPublic: patch.public }),
  };
  if (Object.keys(values).length > 0) {
    getDb()
      .update(mailboxes)
      .set(values)
      .where(and(eq(mailboxes.id, id), activeMailboxCondition(Date.now())))
      .run();
  }
  return getMailboxById(id);
}

export function deleteMailbox(id: string): void {
  getDb().delete(mailboxes).where(eq(mailboxes.id, id)).run();
}

export function removeExpiredMailboxes(now: number): string[] {
  return getDb()
    .delete(mailboxes)
    .where(and(isNotNull(mailboxes.expiresAt), lte(mailboxes.expiresAt, now)))
    .returning({ id: mailboxes.id })
    .all()
    .map(({ id }) => id);
}
