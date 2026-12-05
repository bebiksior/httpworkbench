import type { Address, Attachment } from "postal-mime";
import type { EmailAddress } from "shared";
import { byteStringToBytes } from "./quotedPrintable";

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

const envelopeAddresses = (envelope: string, command: string) =>
  [...envelope.matchAll(new RegExp(`^${command}: <(.*)>$`, "gm"))].flatMap(
    ([, address]) => (address === undefined || address === "" ? [] : [address]),
  );

const nonEmpty = (value: string | undefined) =>
  value?.trim() === "" ? undefined : value;

export const isByteStringLog = (envelope: string) =>
  /^ENCODING: latin1$/m.test(envelope);

const MAX_INLINED_IMAGE_BYTES = 5 * 1024 * 1024;
const INLINE_IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/bmp",
  "image/x-icon",
  "image/vnd.microsoft.icon",
]);

const CID_ATTR_OR_CSS_URL =
  /((?:^|[\s<])(?:src|background|poster)\s*=\s*(?:["']\s*)?|url\(\s*(?:["']\s*)?)cid:([^"'\s)>]+)/gi;
const SRCSET_ATTR = /((?:^|[\s<])srcset\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi;

const contentIdKey = (value: string) =>
  value.replace(/^<|>$/g, "").trim().toLowerCase();

const decodeContentId = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

const bytesToBase64 = (bytes: Uint8Array) => {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
};

const attachmentBytes = (content: Attachment["content"]) =>
  typeof content === "string"
    ? new TextEncoder().encode(content)
    : new Uint8Array(content);

export const inlineCidImages = (
  html: string,
  attachments: readonly Pick<
    Attachment,
    "contentId" | "mimeType" | "content"
  >[],
): string => {
  const images = new Map(
    attachments.flatMap((attachment) =>
      attachment.contentId !== undefined &&
      INLINE_IMAGE_TYPES.has(attachment.mimeType.toLowerCase())
        ? [[contentIdKey(attachment.contentId), attachment] as const]
        : [],
    ),
  );
  if (images.size === 0) {
    return html;
  }
  const encoded = new Map<string, string>();
  let inlinedBytes = 0;

  const resolveCid = (cidToken: string, rawId: string) => {
    const key = contentIdKey(decodeContentId(rawId));
    const image = images.get(key);
    if (image === undefined) {
      return cidToken;
    }
    let dataUrl = encoded.get(key);
    if (dataUrl === undefined) {
      const bytes = attachmentBytes(image.content);
      const prefix = `data:${image.mimeType.toLowerCase()};base64,`;
      if (
        inlinedBytes + prefix.length + Math.ceil(bytes.length / 3) * 4 >
        MAX_INLINED_IMAGE_BYTES
      ) {
        return cidToken;
      }
      dataUrl = `${prefix}${bytesToBase64(bytes)}`;
      encoded.set(key, dataUrl);
    }
    if (inlinedBytes + dataUrl.length > MAX_INLINED_IMAGE_BYTES) {
      return cidToken;
    }
    inlinedBytes += dataUrl.length;
    return dataUrl;
  };

  return html
    .replace(
      CID_ATTR_OR_CSS_URL,
      (match, prefix: string, id: string) =>
        `${prefix}${resolveCid(match.slice(prefix.length), id)}`,
    )
    .replace(
      SRCSET_ATTR,
      (
        _match,
        prefix: string,
        doubleQuoted?: string,
        singleQuoted?: string,
      ) => {
        const quote = doubleQuoted !== undefined ? '"' : "'";
        const value = doubleQuoted ?? singleQuoted ?? "";
        const replaced = value.replace(
          /(^|[\s,])cid:([^"'\s,]+)/gi,
          (entryMatch, sep: string, id: string) =>
            `${sep}${resolveCid(entryMatch.slice(sep.length), id)}`,
        );
        return `${prefix}${quote}${replaced}${quote}`;
      },
    );
};

export const parseSmtpLogPreview = async (
  raw: string,
): Promise<SmtpLogPreview> => {
  const { default: PostalMime } = await import("postal-mime");
  const { envelope, message } = splitSmtpLog(raw);
  const source = isByteStringLog(envelope)
    ? byteStringToBytes(message)
    : message;
  const email = await PostalMime.parse(source, {
    attachmentEncoding: "arraybuffer",
  });
  const [from] = flattenAddresses(email.from === undefined ? [] : [email.from]);
  const [mailFrom] = envelopeAddresses(envelope, "MAIL FROM");
  const to = flattenAddresses(email.to ?? []).map(({ address }) => address);
  const rcptTo = envelopeAddresses(envelope, "RCPT TO");
  const html = nonEmpty(email.html);
  return {
    from:
      from ??
      (mailFrom === undefined ? undefined : { name: "", address: mailFrom }),
    to: to.length === 0 ? rcptTo : to,
    subject: nonEmpty(email.subject),
    attachments: email.attachments.map((attachment) => ({
      filename: attachment.filename ?? undefined,
      mimeType: attachment.mimeType,
      sizeBytes:
        typeof attachment.content === "string"
          ? attachment.content.length
          : attachment.content.byteLength,
    })),
    html:
      html === undefined ? undefined : inlineCidImages(html, email.attachments),
    text: nonEmpty(email.text),
  };
};
