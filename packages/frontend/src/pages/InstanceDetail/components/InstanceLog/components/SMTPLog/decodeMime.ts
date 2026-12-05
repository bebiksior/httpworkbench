import { decodeWords } from "postal-mime";
import { byteStringToBytes, quotedPrintableBytes } from "./quotedPrintable";
import { isByteStringLog, splitSmtpLog } from "./smtpLogMessage";

const maxDepth = 8;

type DecodeContext = { isByteString: boolean };

const strictUtf8 = new TextDecoder("utf-8", { fatal: true });

const charsetDecoder = (charset: string | undefined) => {
  if (charset === undefined || charset === "") {
    return undefined;
  }
  try {
    return new TextDecoder(charset);
  } catch {
    return undefined;
  }
};

export const decodeBytes = (bytes: Uint8Array, charset?: string): string => {
  const decoder = charsetDecoder(charset);
  if (decoder !== undefined) {
    return decoder.decode(bytes);
  }
  try {
    return strictUtf8.decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
};

export const base64Bytes = (value: string): Uint8Array | undefined => {
  let clean = value.replace(/[^A-Za-z0-9+/]/g, "");
  if (clean.length % 4 === 1) {
    clean = clean.slice(0, -1);
  }
  if (clean === "") {
    return undefined;
  }
  try {
    return Uint8Array.from(
      atob(clean.padEnd(Math.ceil(clean.length / 4) * 4, "=")),
      (character) => character.charCodeAt(0),
    );
  } catch {
    return undefined;
  }
};

const decodeHeaderBlock = (block: string, context: DecodeContext) =>
  decodeWords(
    context.isByteString ? decodeBytes(byteStringToBytes(block)) : block,
  );

const parseHeaders = (block: string): Map<string, string> => {
  const headers = new Map<string, string>();
  for (const line of block.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
    const colon = line.indexOf(":");
    const name = line.slice(0, colon).trim().toLowerCase();
    if (colon > 0 && !headers.has(name)) {
      headers.set(name, line.slice(colon + 1).trim());
    }
  }
  return headers;
};

const headerParam = (value: string, name: string): string | undefined => {
  const match = new RegExp(
    `;\\s*${name}\\s*=\\s*(?:"([^"]*)"|([^;\\s]+))`,
    "i",
  ).exec(value);
  return match?.[1] ?? match?.[2];
};

const decodeMultipart = (
  body: string,
  boundary: string,
  depth: number,
  context: DecodeContext,
): string => {
  const delimiter = `--${boundary}`;
  let output = "";
  let current = "";
  let inPart = false;
  let closed = false;

  for (const line of body.split(/(?<=\n)/)) {
    const content = line.trimEnd();
    if (!closed && (content === delimiter || content === `${delimiter}--`)) {
      output += inPart ? decodeEntity(current, depth, context) : current;
      output += line;
      current = "";
      inPart = content === delimiter;
      closed = !inPart;
      continue;
    }
    current += line;
  }

  return output + (inPart ? decodeEntity(current, depth, context) : current);
};

const decodeBody = (
  body: string,
  headers: Map<string, string>,
  depth: number,
  context: DecodeContext,
): string => {
  const contentType = headers.get("content-type") ?? "text/plain";
  const mediaType = (contentType.split(";")[0] ?? "").trim().toLowerCase();
  const encoding = headers.get("content-transfer-encoding")?.toLowerCase();
  const charset = headerParam(contentType, "charset");

  if (depth < maxDepth) {
    const boundary = mediaType.startsWith("multipart/")
      ? headerParam(contentType, "boundary")
      : undefined;
    if (boundary !== undefined && boundary !== "") {
      return decodeMultipart(body, boundary, depth + 1, context);
    }
    if (mediaType === "message/rfc822" && encoding !== "base64") {
      return decodeEntity(body, depth + 1, context);
    }
  }

  if (encoding === "quoted-printable") {
    return decodeBytes(
      quotedPrintableBytes(body, context.isByteString),
      charset,
    );
  }

  if (encoding === "base64" && mediaType.startsWith("text/")) {
    const bytes = base64Bytes(body);
    const lineEnd = /\r?\n$/.exec(body)?.[0] ?? "";
    return bytes === undefined ? body : decodeBytes(bytes, charset) + lineEnd;
  }

  if (context.isByteString && mediaType.startsWith("text/")) {
    return decodeBytes(byteStringToBytes(body), charset);
  }

  return body;
};

const decodeEntity = (
  entity: string,
  depth: number,
  context: DecodeContext,
): string => {
  const separator = /^\r?\n/.exec(entity) ?? /\r?\n\r?\n/.exec(entity);
  if (separator === null) {
    return decodeHeaderBlock(entity, context);
  }

  const headerBlock = entity.slice(0, separator.index);
  const body = entity.slice(separator.index + separator[0].length);
  return `${decodeHeaderBlock(headerBlock, context)}${separator[0]}${decodeBody(body, parseHeaders(headerBlock), depth, context)}`;
};

export const decodeSmtpLog = (raw: string): string => {
  const { envelope, message } = splitSmtpLog(raw);
  return `${envelope}${decodeEntity(message, 0, {
    isByteString: isByteStringLog(envelope),
  })}`;
};
