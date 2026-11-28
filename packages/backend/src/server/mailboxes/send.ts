import {
  MAIL_SIZE_LIMIT_BYTES,
  type Mailbox,
  type MailMessageSummary,
  type SendMailInput,
  type SendRawMailInput,
} from "shared";
import { addressParser, type Email } from "postal-mime";
import { mailSendingConfig, smtpConfig } from "../../config";
import { addMailMessage, getMailMessage } from "../../storage";
import { createFixedWindowRateLimiter } from "../rateLimit";
import { composeMessage } from "./compose";
import { deliverMail } from "./delivery";
import {
  flattenAddresses,
  htmlToText,
  parseEmail,
  summarizeEmail,
} from "./parse";
import { fail, type MailboxServiceResult } from "./result";

const instancesDomain = smtpConfig.instancesDomain;
const sendsPerHour = 30;

const sendRateLimiter = createFixedWindowRateLimiter({
  maxRequests: sendsPerHour,
  windowMs: 60 * 60 * 1000,
});

const byteLength = (value: string) => Buffer.byteLength(value, "utf8");

const replyHeaders = async (
  mailboxId: string,
  inReplyTo: string | undefined,
) => {
  if (inReplyTo === undefined) {
    return {};
  }
  const original = getMailMessage(mailboxId, inReplyTo);
  if (original?.messageId === undefined) {
    return {};
  }
  const email = await parseEmail(original.raw).catch(() => undefined);
  return {
    inReplyTo: original.messageId,
    references: [email?.references, original.messageId]
      .filter((value) => value !== undefined && value !== "")
      .join(" "),
  };
};

type SendResult = MailboxServiceResult<{
  message: MailMessageSummary;
  rejected: { address: string; error: string }[];
}>;

const mailboxHost = (mailbox: Mailbox) => `${mailbox.id}.${instancesDomain}`;

const localSmtpPort = mailSendingConfig.enabled
  ? smtpConfig.smtpPort
  : undefined;

const deliverFromMailbox = async (
  mailbox: Mailbox,
  to: string[],
  raw: string,
): Promise<SendResult> => {
  if (byteLength(raw) > MAIL_SIZE_LIMIT_BYTES) {
    return fail(
      `Message exceeds ${MAIL_SIZE_LIMIT_BYTES / (1024 * 1024)} MB`,
      413,
    );
  }
  if (localSmtpPort === undefined) {
    return fail("Sending mail is disabled on this server", 403);
  }
  if (!sendRateLimiter.check(mailbox.ownerId)) {
    return fail(`Send limit reached (${sendsPerHour} per hour)`, 429);
  }

  const from = mailbox.address;
  const result = await deliverMail(
    {
      instancesDomain,
      localSmtpPort,
      heloName: instancesDomain,
      relay: mailSendingConfig.relay,
    },
    { from, to, data: raw },
  );
  if (result.accepted.length === 0) {
    return fail(
      result.rejected
        .map(({ address, error }) => `${address}: ${error}`)
        .join("; "),
      502,
    );
  }

  const summary = await parseEmail(raw)
    .then(summarizeEmail)
    .catch(() => undefined);
  const id = crypto.randomUUID();
  addMailMessage({
    id,
    mailboxId: mailbox.id,
    direction: "outbound",
    timestamp: Date.now(),
    isRead: true,
    fromName: summary?.from?.name ?? null,
    fromAddress: summary?.from?.address ?? from,
    toJson: to,
    subject: summary?.subject ?? "",
    preview: summary?.preview ?? "",
    attachmentCount: summary?.attachmentCount ?? 0,
    sizeBytes: byteLength(raw),
    messageId: summary?.messageId ?? null,
    mailFrom: from,
    rcptToJson: result.accepted,
    clientAddress: null,
    raw,
  });
  const stored = getMailMessage(mailbox.id, id);
  if (stored === undefined) {
    return fail("Mailbox not found", 404);
  }
  return {
    ok: true,
    value: { message: stored.summary, rejected: result.rejected },
  };
};

export const sendMailFromMailbox = async (
  mailbox: Mailbox,
  input: SendMailInput,
): Promise<SendResult> => {
  const to = [...new Set(input.to)];
  const raw = composeMessage({
    from: mailbox.address,
    to,
    subject: input.subject,
    text:
      input.text === "" && input.html !== undefined
        ? htmlToText(input.html)
        : input.text,
    html: input.html,
    attachments: input.attachments,
    messageId: `<${crypto.randomUUID()}@${mailboxHost(mailbox)}>`,
    date: new Date(),
    ...(await replyHeaders(mailbox.id, input.inReplyTo)),
  });
  return deliverFromMailbox(mailbox, to, raw);
};

const originatorHeaders = new Set([
  "from",
  "sender",
  "resent-from",
  "resent-sender",
]);

// Recipients' mail clients may show any From, Sender or Resent-* address, and
// parsers disagree on which of several From headers wins, so every one is checked.
const sendsOnlyFrom = (email: Email, host: string) => {
  const originators = email.headers.filter(({ key }) =>
    originatorHeaders.has(key.trim()),
  );
  const addresses = originators.flatMap(({ value }) =>
    flattenAddresses(addressParser(value)),
  );
  return (
    originators.filter(({ key }) => key.trim() === "from").length === 1 &&
    addresses.length > 0 &&
    addresses.every(
      ({ address }) =>
        address.slice(address.lastIndexOf("@") + 1).toLowerCase() === host,
    )
  );
};

export const sendRawMailFromMailbox = async (
  mailbox: Mailbox,
  input: SendRawMailInput,
): Promise<SendResult> => {
  const raw = input.raw.replace(/\r\n|\r|\n/g, "\r\n");
  const email = await parseEmail(raw).catch(() => undefined);
  const host = mailboxHost(mailbox).toLowerCase();
  if (email === undefined || !sendsOnlyFrom(email, host)) {
    return fail(
      `Use one From header, and only addresses at ${host} in From and Sender`,
      400,
    );
  }
  return deliverFromMailbox(mailbox, [...new Set(input.to)], raw);
};
