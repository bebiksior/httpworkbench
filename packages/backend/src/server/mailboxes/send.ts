import {
  MAIL_SIZE_LIMIT_BYTES,
  type Mailbox,
  type MailMessageSummary,
  type SendMailInput,
  type SendRawMailInput,
} from "shared";
import { addressParser, type Email } from "postal-mime";
import { mailSendingConfig, smtpConfig } from "../../config";
import { getMailMessage } from "../../storage";
import { createFixedWindowRateLimiter } from "../rateLimit";
import { composeMessage } from "./compose";
import { deliverMail } from "./delivery";
import { storeMailMessage } from "./messages";
import { flattenAddresses, htmlToText, parseEmail } from "./parse";
import { fail, type ServiceResult } from "../serviceResult";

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

type SendResult = ServiceResult<{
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
      instancesDomainAliases: smtpConfig.instancesDomainAliases,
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

  const message = await storeMailMessage({
    mailboxId: mailbox.id,
    direction: "outbound",
    raw,
    mailFrom: from,
    rcptTo: result.accepted,
    to,
    timestamp: Date.now(),
  });
  return { ok: true, value: { message, rejected: result.rejected } };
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

const countRawOriginatorLines = (raw: string) => {
  const headerEnd = raw.indexOf("\r\n\r\n");
  return (
    raw
      .slice(0, headerEnd === -1 ? raw.length : headerEnd)
      .match(/^[ \t]*(?:resent-)?(?:from|sender)[ \t]*:/gim)?.length ?? 0
  );
};

// Recipients' mail clients may show any From, Sender or Resent-* address, and
// parsers disagree on which of several From headers wins, so every one is checked.
// The raw line count catches headers the parser dropped after a malformed line.
const sendsOnlyFrom = (email: Email, raw: string, host: string) => {
  const originators = email.headers.filter(({ key }) =>
    originatorHeaders.has(key.trim()),
  );
  const addresses = originators.flatMap(({ value }) =>
    flattenAddresses(addressParser(value)),
  );
  return (
    originators.length === countRawOriginatorLines(raw) &&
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
  if (email === undefined || !sendsOnlyFrom(email, raw, host)) {
    return fail(
      `Use one From header, and only addresses at ${host} in From and Sender`,
      400,
    );
  }
  return deliverFromMailbox(mailbox, [...new Set(input.to)], raw);
};
