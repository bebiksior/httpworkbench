import PostalMime, {
  type Address,
  type Attachment,
  type Email,
} from "postal-mime";
import type { EmailAddress, MailAttachment } from "shared";
import { extractVerificationCode } from "../verificationCode";

const previewLength = 200;

export const parseEmail = (raw: string | Uint8Array): Promise<Email> =>
  PostalMime.parse(raw, { attachmentEncoding: "arraybuffer" });

export const flattenAddresses = (
  addresses: Address[] | Address | undefined,
): EmailAddress[] => {
  if (addresses === undefined) {
    return [];
  }
  const list = Array.isArray(addresses) ? addresses : [addresses];
  return list.flatMap((entry) =>
    entry.group === undefined
      ? [{ name: entry.name, address: entry.address }]
      : entry.group.map(({ name, address }) => ({ name, address })),
  );
};

const namedEntities = new Map([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
  ["nbsp", " "],
]);

const fromCodePoint = (codePoint: number) =>
  codePoint > 0 &&
  codePoint <= 0x10ffff &&
  (codePoint < 0xd800 || codePoint > 0xdfff)
    ? String.fromCodePoint(codePoint)
    : "\uFFFD";

// One pass, so a decoded "&" never starts another entity: "&amp;lt;" is "&lt;".
const decodeEntities = (text: string) =>
  text.replace(
    /&(?:#x([0-9a-f]{1,8})|#(\d{1,8})|([a-z]+));/gi,
    (
      match,
      hex: string | undefined,
      decimal: string | undefined,
      name: string | undefined,
    ) => {
      if (hex !== undefined) {
        return fromCodePoint(Number.parseInt(hex, 16));
      }
      if (decimal !== undefined) {
        return fromCodePoint(Number.parseInt(decimal, 10));
      }
      return namedEntities.get(name?.toLowerCase() ?? "") ?? match;
    },
  );

export const htmlToText = (html: string) =>
  decodeEntities(
    html
      .replace(/<(style|script|head)[^>]*>[\s\S]*?<\/\1>/gi, "")
      .replace(/<br\s*\/?>|<\/(p|div|li|tr|h[1-6])>/gi, "\n")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/\n{3,}/g, "\n\n")
    .trim();

const invisiblePadding =
  /[\u034F\u00AD\u061C\u180E\u200B-\u200F\u2060-\u2064\u2800\u3164\uFEFF]/g;

export const cleanPreview = (text: string) =>
  text.replace(invisiblePadding, "").replace(/\s+/g, " ").trim();

export const buildPreview = (email: Pick<Email, "text" | "html">): string => {
  const source =
    email.text ?? (email.html === undefined ? "" : htmlToText(email.html));
  return cleanPreview(source).slice(0, previewLength);
};

export const extractCode = (
  subject: string,
  preview: string,
): string | undefined => {
  const head =
    preview.length < previewLength ? preview : preview.replace(/[\d -]+$/, "");
  return extractVerificationCode(`${subject}\n${head}`);
};

const emailCodeWindowLength = 2_000;
const emailCodeWindowStep = 1_600;
const maxEmailCodeScanLength = 20_000;

export const extractEmailCode = (
  email: Pick<Email, "otp" | "subject" | "text" | "html">,
): string | undefined => {
  const otp = email.otp?.code;
  if (otp !== undefined && otp !== "") {
    return otp;
  }
  const body =
    email.text ?? (email.html === undefined ? "" : htmlToText(email.html));
  const cleanedBody = cleanPreview(body);
  const headCode = extractVerificationCode(
    `${email.subject ?? ""}\n${cleanedBody.slice(0, emailCodeWindowLength)}`,
  );
  if (headCode !== undefined) {
    return headCode;
  }

  const scanLimit = Math.min(cleanedBody.length, maxEmailCodeScanLength);
  for (
    let offset = emailCodeWindowStep;
    offset < scanLimit;
    offset += emailCodeWindowStep
  ) {
    let start = offset;
    if (cleanedBody[start - 1] !== " ") {
      const nextSpace = cleanedBody.indexOf(" ", start);
      if (nextSpace === -1 || nextSpace >= scanLimit) {
        break;
      }
      start = nextSpace + 1;
    }
    const windowCode = extractVerificationCode(
      cleanedBody.slice(
        start,
        Math.min(start + emailCodeWindowLength, scanLimit),
      ),
    );
    if (windowCode !== undefined) {
      return windowCode;
    }
  }
  return undefined;
};

const attachmentSize = (attachment: Attachment) =>
  typeof attachment.content === "string"
    ? attachment.content.length
    : attachment.content.byteLength;

export const listAttachments = (email: Email): MailAttachment[] =>
  email.attachments.map((attachment, index) => ({
    index,
    filename: attachment.filename ?? undefined,
    mimeType: attachment.mimeType,
    sizeBytes: attachmentSize(attachment),
  }));

export type ParsedEmailSummary = {
  from?: EmailAddress;
  to: string[];
  subject: string;
  preview: string;
  attachmentCount: number;
  messageId?: string;
};

export const summarizeEmail = (email: Email): ParsedEmailSummary => {
  const [from] = flattenAddresses(email.from);
  return {
    from,
    to: flattenAddresses(email.to).map(({ address }) => address),
    subject: email.subject ?? "",
    preview: buildPreview(email),
    attachmentCount: email.attachments.length,
    messageId: email.messageId,
  };
};

export const extractLinks = (email: Pick<Email, "text" | "html">) => {
  const links = new Set<string>();
  for (const match of `${email.text ?? ""}\n${email.html ?? ""}`.matchAll(
    /https?:\/\/[^\s"'<>()]+/gi,
  )) {
    links.add(match[0].replace(/[.,;:!?]+$/, "").replace(/&amp;/g, "&"));
  }
  return [...links];
};

const contentIdKey = (value: string) =>
  value.replace(/^<|>$/g, "").trim().toLowerCase();

const decodeContentId = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

const maxInlinedImageBytes = 5 * 1024 * 1024;

export const inlineImages = (email: Email): string | undefined => {
  const images = new Map(
    email.attachments.flatMap((attachment) =>
      attachment.contentId !== undefined &&
      attachment.mimeType.startsWith("image/")
        ? [[contentIdKey(attachment.contentId), attachment] as const]
        : [],
    ),
  );
  if (email.html === undefined || images.size === 0) {
    return email.html;
  }
  const encoded = new Map<string, string>();
  let inlinedBytes = 0;
  return email.html.replace(/cid:([^"'\s)>]+)/gi, (match, id: string) => {
    const key = contentIdKey(decodeContentId(id));
    const image = images.get(key);
    if (image === undefined) {
      return match;
    }
    let dataUrl = encoded.get(key);
    if (dataUrl === undefined) {
      const content =
        image.content instanceof ArrayBuffer
          ? new Uint8Array(image.content)
          : image.content;
      dataUrl = `data:${image.mimeType};base64,${Buffer.from(content).toString("base64")}`;
      encoded.set(key, dataUrl);
    }
    if (inlinedBytes + dataUrl.length > maxInlinedImageBytes) {
      return match;
    }
    inlinedBytes += dataUrl.length;
    return dataUrl;
  });
};
