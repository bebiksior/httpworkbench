import type { MailDirection, MailMessageSummary } from "shared";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  lt,
  lte,
  max,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { getDb } from "../db";
import { encodeRawMail, type RawMailEncoding } from "../rawMail";
import { mailMessages } from "../schema";

type MailMessageRow = typeof mailMessages.$inferSelect;
export type MailMessageInsert = Omit<typeof mailMessages.$inferInsert, "seq">;

export const MAX_MESSAGES_PER_MAILBOX = 500;

const summaryColumns = {
  seq: mailMessages.seq,
  id: mailMessages.id,
  mailboxId: mailMessages.mailboxId,
  direction: mailMessages.direction,
  timestamp: mailMessages.timestamp,
  isRead: mailMessages.isRead,
  fromName: mailMessages.fromName,
  fromAddress: mailMessages.fromAddress,
  toJson: mailMessages.toJson,
  subject: mailMessages.subject,
  preview: mailMessages.preview,
  attachmentCount: mailMessages.attachmentCount,
  sizeBytes: mailMessages.sizeBytes,
};

type SummaryRow = Pick<
  MailMessageRow,
  Exclude<keyof typeof summaryColumns, "seq">
>;

const toMessageSummary = (row: SummaryRow): MailMessageSummary => ({
  id: row.id,
  mailboxId: row.mailboxId,
  direction: row.direction,
  timestamp: row.timestamp,
  read: row.isRead,
  from:
    row.fromAddress === null
      ? undefined
      : { name: row.fromName ?? "", address: row.fromAddress },
  to: row.toJson,
  subject: row.subject,
  preview: row.preview,
  attachmentCount: row.attachmentCount,
  sizeBytes: row.sizeBytes,
});

export type StoredMailMessage = {
  seq: number;
  summary: MailMessageSummary;
  messageId?: string;
  envelope: { mailFrom: string; rcptTo: string[]; clientAddress?: string };
  raw: Buffer;
  rawEncoding: RawMailEncoding;
};

type MailTransaction = Parameters<
  Parameters<ReturnType<typeof getDb>["transaction"]>[0]
>[0];

const insertMailMessage = (tx: MailTransaction, message: MailMessageInsert) => {
  const inserted = tx
    .insert(mailMessages)
    .values(message)
    .returning(summaryColumns)
    .get();
  const overflow = tx
    .select({ seq: mailMessages.seq })
    .from(mailMessages)
    .where(eq(mailMessages.mailboxId, message.mailboxId))
    .orderBy(desc(mailMessages.seq))
    .limit(1)
    .offset(MAX_MESSAGES_PER_MAILBOX)
    .get();
  if (overflow !== undefined) {
    tx.delete(mailMessages)
      .where(
        and(
          eq(mailMessages.mailboxId, message.mailboxId),
          lte(mailMessages.seq, overflow.seq),
        ),
      )
      .run();
  }
  return { seq: inserted.seq, summary: toMessageSummary(inserted) };
};

export function addMailMessage(message: MailMessageInsert): {
  seq: number;
  summary: MailMessageSummary;
} {
  return getDb().transaction((tx) => insertMailMessage(tx, message), {
    behavior: "immediate",
  });
}

export function addMailMessages(messages: MailMessageInsert[]): void {
  getDb().transaction(
    (tx) => {
      for (const message of messages) {
        insertMailMessage(tx, message);
      }
    },
    { behavior: "immediate" },
  );
}

const messageQueryCondition = (query: string) =>
  or(
    ...[
      mailMessages.fromName,
      mailMessages.fromAddress,
      mailMessages.toJson,
      mailMessages.rcptToJson,
      mailMessages.subject,
    ].map((column) => sql`instr(lower(${column}), lower(${query})) > 0`),
  );

const messageFilters = (input: {
  mailboxId: string;
  direction?: MailDirection;
  query?: string;
}) => {
  const filters: (SQL | undefined)[] = [
    eq(mailMessages.mailboxId, input.mailboxId),
  ];
  if (input.direction !== undefined) {
    filters.push(eq(mailMessages.direction, input.direction));
  }
  if (input.query !== undefined && input.query !== "") {
    filters.push(messageQueryCondition(input.query));
  }
  return filters;
};

export function listMailMessages(input: {
  mailboxId: string;
  direction?: MailDirection;
  query?: string;
  limit: number;
  beforeSeq?: number;
}): { messages: MailMessageSummary[]; nextSeq?: number } {
  const filters = messageFilters(input);
  if (input.beforeSeq !== undefined) {
    filters.push(lt(mailMessages.seq, input.beforeSeq));
  }
  const rows = getDb()
    .select(summaryColumns)
    .from(mailMessages)
    .where(and(...filters))
    .orderBy(desc(mailMessages.seq))
    .limit(input.limit + 1)
    .all();
  const page = rows.slice(0, input.limit);
  return {
    messages: page.map(toMessageSummary),
    nextSeq: rows.length > input.limit ? page.at(-1)?.seq : undefined,
  };
}

export function listMailMessagesAfter(input: {
  mailboxId: string;
  direction?: MailDirection;
  query?: string;
  afterSeq: number;
  limit: number;
}): { messages: MailMessageSummary[]; lastSeq: number } {
  const filters = [
    ...messageFilters(input),
    gt(mailMessages.seq, input.afterSeq),
  ];
  const rows = getDb()
    .select(summaryColumns)
    .from(mailMessages)
    .where(and(...filters))
    .orderBy(asc(mailMessages.seq))
    .limit(input.limit)
    .all();
  return {
    messages: rows.map(toMessageSummary),
    lastSeq: rows.at(-1)?.seq ?? input.afterSeq,
  };
}

export function latestMailMessageSeq(
  mailboxId: string,
  direction: MailDirection,
): number {
  return (
    getDb()
      .select({ seq: max(mailMessages.seq) })
      .from(mailMessages)
      .where(
        and(
          eq(mailMessages.mailboxId, mailboxId),
          eq(mailMessages.direction, direction),
        ),
      )
      .get()?.seq ?? 0
  );
}

export function getMailMessage(
  mailboxId: string,
  messageId: string,
): StoredMailMessage | undefined {
  const row = getDb()
    .select()
    .from(mailMessages)
    .where(
      and(
        eq(mailMessages.mailboxId, mailboxId),
        eq(mailMessages.id, messageId),
      ),
    )
    .get();
  if (row === undefined) {
    return undefined;
  }
  return {
    seq: row.seq,
    summary: toMessageSummary(row),
    messageId: row.messageId ?? undefined,
    envelope: {
      mailFrom: row.mailFrom,
      rcptTo: row.rcptToJson,
      clientAddress: row.clientAddress ?? undefined,
    },
    raw: encodeRawMail(row.raw, row.rawEncoding),
    rawEncoding: row.rawEncoding,
  };
}

export function setMailMessageRead(
  mailboxId: string,
  messageId: string,
  read: boolean,
): boolean {
  return (
    getDb()
      .update(mailMessages)
      .set({ isRead: read })
      .where(
        and(
          eq(mailMessages.mailboxId, mailboxId),
          eq(mailMessages.id, messageId),
        ),
      )
      .returning({ id: mailMessages.id })
      .all().length > 0
  );
}

export function deleteMailMessage(
  mailboxId: string,
  messageId: string,
): boolean {
  return (
    getDb()
      .delete(mailMessages)
      .where(
        and(
          eq(mailMessages.mailboxId, mailboxId),
          eq(mailMessages.id, messageId),
        ),
      )
      .returning({ id: mailMessages.id })
      .all().length > 0
  );
}

export function clearMailMessages(
  mailboxId: string,
  direction?: MailDirection,
): void {
  const filters = [eq(mailMessages.mailboxId, mailboxId)];
  if (direction !== undefined) {
    filters.push(eq(mailMessages.direction, direction));
  }
  getDb()
    .delete(mailMessages)
    .where(and(...filters))
    .run();
}
