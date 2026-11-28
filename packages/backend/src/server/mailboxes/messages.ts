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
  getMailMessage,
  listMailMessages,
} from "../../storage";
import { decodeLogsCursor, encodeLogsCursor } from "../utils";
import { createKeyedWaiters } from "../waiters";
import {
  flattenAddresses,
  inlineImages,
  listAttachments,
  parseEmail,
  summarizeEmail,
} from "./parse";
import { fail, type MailboxServiceResult } from "./result";

const messageWaiters = createKeyedWaiters();

export const waitForMailboxMessage = messageWaiters.wait;

export const storeMailMessage = async (input: {
  mailboxId: string;
  direction: MailDirection;
  raw: string;
  mailFrom: string;
  rcptTo: string[];
  to?: string[];
  clientAddress?: string;
  timestamp: number;
}): Promise<MailMessageSummary> => {
  const summary = await parseEmail(input.raw)
    .then(summarizeEmail)
    .catch(() => undefined);
  const stored = addMailMessage({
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
    sizeBytes: Buffer.byteLength(input.raw, "utf8"),
    messageId: summary?.messageId ?? null,
    mailFrom: input.mailFrom,
    rcptToJson: input.rcptTo,
    clientAddress: input.clientAddress ?? null,
    raw: input.raw,
  });
  if (input.direction === "inbound") {
    messageWaiters.notify(input.mailboxId);
  }
  return stored.summary;
};

export const storeInboundMail = async (input: {
  mailboxId: string;
  raw: string;
  mailFrom: string;
  rcptTo: string[];
  clientAddress: string;
  timestamp: number;
}): Promise<void> => {
  await storeMailMessage({ ...input, direction: "inbound" });
};

export const listMailboxMessages = (
  mailboxId: string,
  input: { folder: MailFolder; query?: string; limit: number; cursor?: string },
): MailboxServiceResult<MailMessagesPage> => {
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

export const readMailMessage = async (
  mailboxId: string,
  messageId: string,
  { withInlineImages = true }: { withInlineImages?: boolean } = {},
): Promise<MailMessage | undefined> => {
  const stored = getMailMessage(mailboxId, messageId);
  if (stored === undefined) {
    return undefined;
  }
  const email = await parseEmail(stored.raw).catch(() => undefined);
  return {
    ...stored.summary,
    cc: flattenAddresses(email?.cc),
    replyTo: flattenAddresses(email?.replyTo),
    date: email?.date,
    text: email === undefined ? stored.raw : email.text,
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
  };
};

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
