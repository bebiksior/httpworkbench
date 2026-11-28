import type { Address } from "postal-mime";
import type { EmailAddress } from "shared";

export type SmtpLogParts = { envelope: string; message: string };

export type SmtpLogAttachment = {
  filename?: string;
  mimeType: string;
  sizeBytes: number;
};

export type SmtpLogPreview = {
  from?: EmailAddress;
  to: string[];
  subject?: string;
  attachments: SmtpLogAttachment[];
  html?: string;
  text?: string;
};

const findMessageSeparator = (raw: string) =>
  ["\r\n\r\n", "\n\n"]
    .map((separator) => ({ index: raw.indexOf(separator), separator }))
    .filter((entry) => entry.index !== -1)
    .sort((left, right) => left.index - right.index)[0];

export const splitSmtpLog = (raw: string): SmtpLogParts => {
  const separator = findMessageSeparator(raw);
  if (separator === undefined) {
    return { envelope: "", message: raw };
  }
  const messageStart = separator.index + separator.separator.length;
  return {
    envelope: raw.slice(0, messageStart),
    message: raw.slice(messageStart),
  };
};

const flattenAddresses = (addresses: Address[]): EmailAddress[] =>
  addresses.flatMap((entry) =>
    entry.group === undefined
      ? [{ name: entry.name, address: entry.address }]
      : entry.group.map(({ name, address }) => ({ name, address })),
  );

const envelopeAddress = (envelope: string, command: string) => {
  const address = new RegExp(`^${command}: <(.*)>$`, "m").exec(envelope)?.[1];
  return address === undefined || address === "" ? undefined : address;
};

const nonEmpty = (value: string | undefined) =>
  value?.trim() === "" ? undefined : value;

export const parseSmtpLogPreview = async (
  raw: string,
): Promise<SmtpLogPreview> => {
  const { default: PostalMime } = await import("postal-mime");
  const { envelope, message } = splitSmtpLog(raw);
  const email = await PostalMime.parse(message, {
    attachmentEncoding: "arraybuffer",
  });
  const [from] = flattenAddresses(email.from === undefined ? [] : [email.from]);
  const mailFrom = envelopeAddress(envelope, "MAIL FROM");
  const to = flattenAddresses(email.to ?? []).map(({ address }) => address);
  const rcptTo = envelopeAddress(envelope, "RCPT TO");
  return {
    from:
      from ??
      (mailFrom === undefined ? undefined : { name: "", address: mailFrom }),
    to: to.length === 0 && rcptTo !== undefined ? [rcptTo] : to,
    subject: nonEmpty(email.subject),
    attachments: email.attachments.map((attachment) => ({
      filename: attachment.filename ?? undefined,
      mimeType: attachment.mimeType,
      sizeBytes:
        typeof attachment.content === "string"
          ? attachment.content.length
          : attachment.content.byteLength,
    })),
    html: nonEmpty(email.html),
    text: nonEmpty(email.text),
  };
};
