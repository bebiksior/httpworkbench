import PostalMime, {
  type Address,
  type Attachment,
  type Email,
} from "postal-mime";
import type { EmailAddress, MailAttachment } from "shared";

const previewLength = 200;

export const parseEmail = (raw: string): Promise<Email> =>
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

export const htmlToText = (html: string) =>
  html
    .replace(/<(style|script|head)[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>|<\/(p|div|li|tr|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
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

const codeWord =
  /\b(?:codes?|passcode|verif\w*|otp|pin|confirm\w*|security|one[- ]time|log[- ]?in|sign[- ]?in)\b/i;

const codeCandidate =
  /(?<![\p{L}\p{N}_#$€£¥+@/=.,-]|[\d$€£¥]\s|\b(?:order|invoice|ticket|case|ref|reference|tracking|receipt|booking|account|customer|transaction)(?:\s(?:number|no|id))?[\s:.#]*)(?:\d{3}[ -]\d{3}|\d{4,8})(?![\p{L}\p{N}_@/%-]|[.,: -]\d|\s?(?:[$€£¥]|(?:USD|EUR|GBP)\b))/giu;

const looksLikeYear = /^(?:19|20)\d\d$/;

const findCode = (source: string, context = source) => {
  if (!codeWord.test(context)) {
    return undefined;
  }
  const codes = new Set(
    [...source.matchAll(codeCandidate)]
      .map(([match]) => match.replace(/\D/g, ""))
      .filter((code) => !looksLikeYear.test(code)),
  );
  return codes.size === 1 ? [...codes][0] : undefined;
};

export const extractCode = (
  subject: string,
  preview: string,
): string | undefined => {
  const head =
    preview.length < previewLength ? preview : preview.replace(/[\d -]+$/, "");
  return findCode(subject) ?? findCode(head, `${subject} ${head}`);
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

export const summarizeEmail = (email: Email) => {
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
