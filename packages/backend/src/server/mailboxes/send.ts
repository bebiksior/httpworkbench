import {
  MAIL_SIZE_LIMIT_BYTES,
  type Mailbox,
  type MailMessageSummary,
  type SendMailInput,
  type SendRawMailInput,
} from "shared";
import { mailSendingConfig, smtpConfig } from "../../config";
import { getMailMessage } from "../../storage";
import { createFixedWindowRateLimiter } from "../rateLimit";
import { composeMessage } from "./compose";
import { deliverMail } from "./delivery";
import { storeSentMailMessage } from "./messages";
import { sendsOnlyFrom } from "./originators";
import { htmlToText, parseEmail } from "./parse";
import { fail, type ServiceResult } from "../serviceResult";

const instancesDomain = smtpConfig.instancesDomain;
const sendsPerHour = 30;

const sendRateLimiter = createFixedWindowRateLimiter({
  maxRequests: sendsPerHour,
  windowMs: 60 * 60 * 1000,
});

const byteLength = (value: string) => Buffer.byteLength(value, "utf8");

const maxReplyIdBytes = 980;

const fittingReplyId = (value: string) => {
  const trimmed = value.trim();
  return trimmed !== "" && byteLength(trimmed) <= maxReplyIdBytes
    ? trimmed
    : undefined;
};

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
  const messageId = fittingReplyId(original.messageId);
  const references = [
    ...(email?.references ?? "").split(/\s+/),
    original.messageId,
  ]
    .map(fittingReplyId)
    .filter((value): value is string => value !== undefined)
    .join(" ");
  return {
    ...(messageId === undefined ? {} : { inReplyTo: messageId }),
    ...(references === "" ? {} : { references }),
  };
};

type SendResult = ServiceResult<{
  message?: MailMessageSummary;
  saved: boolean;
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

  const message = await storeSentMailMessage({
    mailboxId: mailbox.id,
    direction: "outbound",
    raw,
    mailFrom: from,
    rcptTo: result.accepted,
    to,
    timestamp: Date.now(),
  });
  return {
    ok: true,
    value: {
      ...(message === undefined ? {} : { message }),
      saved: message !== undefined,
      rejected: result.rejected,
    },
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
