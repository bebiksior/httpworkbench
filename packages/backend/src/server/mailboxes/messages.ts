import type { MailMessage } from "shared";
import { addMailMessage, getMailMessage } from "../../storage";
import { createKeyedWaiters } from "../waiters";
import {
  flattenAddresses,
  inlineImages,
  listAttachments,
  parseEmail,
  summarizeEmail,
} from "./parse";

const messageWaiters = createKeyedWaiters();

export const waitForMailboxMessage = messageWaiters.wait;

export const storeInboundMail = async (input: {
  mailboxId: string;
  raw: string;
  mailFrom: string;
  rcptTo: string[];
  clientAddress: string;
  timestamp: number;
}): Promise<void> => {
  const summary = await parseEmail(input.raw)
    .then(summarizeEmail)
    .catch(() => undefined);
  addMailMessage({
    id: crypto.randomUUID(),
    mailboxId: input.mailboxId,
    direction: "inbound",
    timestamp: input.timestamp,
    isRead: false,
    fromName: summary?.from?.name ?? null,
    fromAddress: summary?.from?.address ?? (input.mailFrom || null),
    toJson: summary?.to ?? input.rcptTo,
    subject: summary?.subject ?? "",
    preview: summary?.preview ?? "",
    attachmentCount: summary?.attachmentCount ?? 0,
    sizeBytes: Buffer.byteLength(input.raw, "utf8"),
    messageId: summary?.messageId ?? null,
    mailFrom: input.mailFrom,
    rcptToJson: input.rcptTo,
    clientAddress: input.clientAddress,
    raw: input.raw,
  });
  messageWaiters.notify(input.mailboxId);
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
