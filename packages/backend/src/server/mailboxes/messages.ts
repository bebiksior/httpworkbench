import {
  folderDirection,
  type MailDirection,
  type MailFolder,
  type MailMessage,
  type MailMessagesPage,
  type MailMessageSummary,
} from "shared";
import {
  addMailMessage,
  addMailMessages,
  decodeRawMail,
  getMailMessage,
  listMailMessages,
  type MailMessageInsert,
} from "../../storage";
import type { InboundMailDelivery } from "../smtp/session";
import {
  decodeLogsCursor,
  encodeLogsCursor,
} from "../pagination/logPagination";
import { createKeyedWaiters } from "../waiters";
import {
  extractCode,
  extractEmailCode,
  flattenAddresses,
  inlineImages,
  listAttachments,
  parseEmail,
  summarizeEmail,
  type ParsedEmailSummary,
} from "./parse";
import { fail, type ServiceResult } from "../serviceResult";

const messageWaiters = createKeyedWaiters();

export const waitForMailboxMessage = messageWaiters.wait;

type MailMessageInput = {
  mailboxId: string;
  direction: MailDirection;
  raw: string | Uint8Array;
  mailFrom: string;
  rcptTo: string[];
  to?: string[];
  clientAddress?: string;
  timestamp: number;
};

const toRawBytes = (raw: string | Uint8Array): Uint8Array =>
  typeof raw === "string" ? Buffer.from(raw, "utf8") : raw;

const summarizeRaw = (raw: Uint8Array) =>
  parseEmail(raw)
    .then(summarizeEmail)
    .catch(() => undefined);

const toMailMessageRow = (
  input: MailMessageInput & { raw: Uint8Array },
  summary: ParsedEmailSummary | undefined,
): MailMessageInsert => ({
  id: crypto.randomUUID(),
  mailboxId: input.mailboxId,
  direction: input.direction,
  timestamp: input.timestamp,
  isRead: input.direction === "outbound",
  fromName: summary?.from?.name ?? null,
  fromAddress:
    summary?.from?.address ?? (input.mailFrom === "" ? null : input.mailFrom),
  toJson: input.to ?? summary?.to ?? input.rcptTo,
  subject: summary?.subject ?? "",
  preview: summary?.preview ?? "",
  attachmentCount: summary?.attachmentCount ?? 0,
  sizeBytes: input.raw.byteLength,
  messageId: summary?.messageId ?? null,
  mailFrom: input.mailFrom,
  rcptToJson: input.rcptTo,
  clientAddress: input.clientAddress ?? null,
  ...decodeRawMail(input.raw),
});

// The message has already left the server, so failing to keep a copy must not
// look like a failed send that the caller would retry.
export const storeSentMailMessage = async (
  input: MailMessageInput,
): Promise<MailMessageSummary | undefined> => {
  const raw = toRawBytes(input.raw);
  const row = toMailMessageRow({ ...input, raw }, await summarizeRaw(raw));
  try {
    return addMailMessage(row).summary;
  } catch (error) {
    console.error("Failed to store a sent message", error);
    return undefined;
  }
};

// One SMTP transaction lands in every recipient mailbox or in none, so a
// sender retrying after a failure does not duplicate it where it succeeded.
export const storeInboundMail = async (
  delivery: InboundMailDelivery,
): Promise<void> => {
  const summary = await summarizeRaw(delivery.raw);
  addMailMessages(
    delivery.mailboxes.map(({ mailboxId, rcptTo }) =>
      toMailMessageRow(
        {
          mailboxId,
          direction: "inbound",
          raw: delivery.raw,
          mailFrom: delivery.mailFrom,
          rcptTo,
          clientAddress: delivery.clientAddress,
          timestamp: delivery.timestamp,
        },
        summary,
      ),
    ),
  );
  for (const { mailboxId } of delivery.mailboxes) {
    messageWaiters.notify(mailboxId);
  }
};

export const listMailboxMessages = (
  mailboxId: string,
  input: { folder: MailFolder; query?: string; limit: number; cursor?: string },
): ServiceResult<MailMessagesPage> => {
  const cursor =
    input.cursor === undefined ? undefined : decodeLogsCursor(input.cursor);
  if (input.cursor !== undefined && cursor === undefined) {
    return fail("Invalid cursor", 400);
  }
  const page = listMailMessages({
    mailboxId,
    direction: folderDirection(input.folder),
    query: input.query,
    limit: input.limit,
    beforeSeq: cursor?.seq,
  });
  return {
    ok: true,
    value: {
      messages: page.messages,
      nextCursor:
        page.nextSeq === undefined
          ? undefined
          : encodeLogsCursor({ seq: page.nextSeq }),
    },
  };
};

export const readMailMessageWithCode = async (
  mailboxId: string,
  messageId: string,
  { withInlineImages = true }: { withInlineImages?: boolean } = {},
): Promise<{ message: MailMessage; code: string | undefined } | undefined> => {
  const stored = getMailMessage(mailboxId, messageId);
  if (stored === undefined) {
    return undefined;
  }
  const email = await parseEmail(stored.raw).catch(() => undefined);
  return {
    message: {
      ...stored.summary,
      cc: flattenAddresses(email?.cc),
      replyTo: flattenAddresses(email?.replyTo),
      date: email?.date,
      text:
        email === undefined
          ? stored.raw.toString(stored.rawEncoding)
          : email.text,
      html:
        email === undefined || !withInlineImages
          ? email?.html
          : inlineImages(email),
      attachments: email === undefined ? [] : listAttachments(email),
      headers: (email?.headers ?? []).map(({ originalKey, value }) => ({
        key: originalKey,
        value,
      })),
      envelope: stored.envelope,
    },
    code:
      email === undefined
        ? extractCode(stored.summary.subject, stored.summary.preview)
        : extractEmailCode(email),
  };
};

export const readMailMessage = async (
  mailboxId: string,
  messageId: string,
  options?: { withInlineImages?: boolean },
): Promise<MailMessage | undefined> =>
  (await readMailMessageWithCode(mailboxId, messageId, options))?.message;

export const readMailAttachment = async (
  mailboxId: string,
  messageId: string,
  index: number,
) => {
  const stored = getMailMessage(mailboxId, messageId);
  if (stored === undefined) {
    return undefined;
  }
  const email = await parseEmail(stored.raw).catch(() => undefined);
  const attachment = email?.attachments[index];
  if (attachment === undefined) {
    return undefined;
  }
  return {
    filename: attachment.filename ?? `attachment-${index + 1}`,
    mimeType: attachment.mimeType,
    content: attachment.content,
  };
};
