import { hasHeaderToken } from "./utils";

const CR = 13;
const LF = 10;
const HEADERS_SEPARATOR = new Uint8Array([CR, LF, CR, LF]);
export const MAX_HEADER_SIZE = 8 * 1024;
const MAX_BODY_SIZE = 32 * 1024 * 1024;
export const MAX_REQUEST_SIZE = MAX_HEADER_SIZE + MAX_BODY_SIZE;
const MAX_CHUNK_LINE_SIZE = 1024;
const chunkSizeLinePattern = /^([0-9a-fA-F]{1,8})[ \t]*(;.*)?$/;
const decoder = new TextDecoder();

export type ChunkedFraming = {
  kind: "chunked";
  phase: "size" | "data" | "trailer" | "done";
  position: number;
  dataEnd: number;
  bodySize: number;
  trailerSize: number;
};

type Framing = { kind: "length"; end: number } | ChunkedFraming;

export type RequestHead = {
  framing: Framing;
  method: string;
  keepAlive: boolean;
};

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

type BodyFraming = { contentLength: number; chunked: boolean };

type Line = { text: string; next: number };

export const startsWithLineBreak = (bytes: Uint8Array): boolean =>
  bytes[0] === CR && bytes[1] === LF;

export const findHeadersEnd = (bytes: Uint8Array, from: number): number => {
  const lastStart = bytes.length - HEADERS_SEPARATOR.length;
  for (let i = from; i <= lastStart; i++) {
    let found = true;
    for (let j = 0; j < HEADERS_SEPARATOR.length; j++) {
      if (bytes[i + j] !== HEADERS_SEPARATOR[j]) {
        found = false;
        break;
      }
    }
    if (found) {
      return i + HEADERS_SEPARATOR.length;
    }
  }
  return -1;
};

const parseBodyFraming = (headerLines: string[]): Parsed<BodyFraming> => {
  const contentLengths: number[] = [];
  const transferCodings: string[] = [];

  for (const line of headerLines) {
    if (line.startsWith(" ") || line.startsWith("\t")) {
      return { ok: false, error: "Obsolete folded headers are not supported" };
    }

    const separatorIndex = line.indexOf(":");
    if (separatorIndex === -1) {
      continue;
    }

    const rawName = line.slice(0, separatorIndex);
    if (rawName !== rawName.trim()) {
      return { ok: false, error: "Invalid header name" };
    }
    const name = rawName.toLowerCase();
    const value = line.slice(separatorIndex + 1).trim();
    if (name === "transfer-encoding") {
      transferCodings.push(
        ...value
          .split(",")
          .map((coding) => coding.trim().toLowerCase())
          .filter((coding) => coding !== ""),
      );
      continue;
    }
    if (name !== "content-length") {
      continue;
    }

    for (const candidate of value.split(",")) {
      const normalized = candidate.trim();
      if (!/^\d+$/.test(normalized)) {
        return { ok: false, error: "Invalid Content-Length" };
      }
      const parsed = Number(normalized);
      if (!Number.isSafeInteger(parsed)) {
        return { ok: false, error: "Invalid Content-Length" };
      }
      contentLengths.push(parsed);
    }
  }

  if (transferCodings.length > 0) {
    if (contentLengths.length > 0) {
      return {
        ok: false,
        error: "Conflicting Transfer-Encoding and Content-Length",
      };
    }
    const chunkedCount = transferCodings.filter(
      (coding) => coding === "chunked",
    ).length;
    if (transferCodings.at(-1) !== "chunked" || chunkedCount !== 1) {
      return { ok: false, error: "Transfer-Encoding is not supported" };
    }
    return { ok: true, value: { contentLength: 0, chunked: true } };
  }

  const contentLength = contentLengths[0] ?? 0;
  if (contentLengths.some((value) => value !== contentLength)) {
    return { ok: false, error: "Conflicting Content-Length headers" };
  }
  return { ok: true, value: { contentLength, chunked: false } };
};

const readConnectionHeader = (headerLines: string[]): string | undefined => {
  const values = headerLines
    .filter((line) => line.toLowerCase().startsWith("connection:"))
    .map((line) => line.slice("connection:".length));
  return values.length === 0 ? undefined : values.join(",");
};

export const parseRequestHead = (head: Uint8Array): Parsed<RequestHead> => {
  const [requestLine = "", ...headerLines] = decoder.decode(head).split("\r\n");
  const framing = parseBodyFraming(headerLines);
  if (!framing.ok) {
    return framing;
  }
  if (framing.value.contentLength > MAX_BODY_SIZE) {
    return { ok: false, error: "Body too large" };
  }

  const requestLineParts = requestLine.split(" ");
  const connection = readConnectionHeader(headerLines);
  return {
    ok: true,
    value: {
      method: requestLineParts[0] ?? "",
      keepAlive:
        requestLineParts.length === 3 &&
        requestLineParts[2] === "HTTP/1.1" &&
        (connection === undefined || !hasHeaderToken(connection, "close")),
      framing: framing.value.chunked
        ? {
            kind: "chunked",
            phase: "size",
            position: head.length,
            dataEnd: 0,
            bodySize: 0,
            trailerSize: 0,
          }
        : { kind: "length", end: head.length + framing.value.contentLength },
    },
  };
};

const readLine = (
  bytes: Uint8Array,
  from: number,
  maxLength: number,
): Line | "invalid" | undefined => {
  const index = bytes.subarray(from).indexOf(LF);
  if (index === -1) {
    return bytes.length - from > maxLength ? "invalid" : undefined;
  }
  const lineFeed = from + index;
  if (index === 0 || index > maxLength || bytes[lineFeed - 1] !== CR) {
    return "invalid";
  }
  const text = decoder.decode(bytes.subarray(from, lineFeed - 1));
  return text.includes("\r") ? "invalid" : { text, next: lineFeed + 1 };
};

export const advanceChunks = (
  bytes: Uint8Array,
  framing: ChunkedFraming,
): string | undefined => {
  while (framing.phase !== "done") {
    if (framing.position > MAX_REQUEST_SIZE) {
      return "Request too large";
    }
    if (framing.phase === "data") {
      if (bytes.length < framing.dataEnd + 2) {
        return undefined;
      }
      if (bytes[framing.dataEnd] !== CR || bytes[framing.dataEnd + 1] !== LF) {
        return "Invalid chunked body";
      }
      framing.position = framing.dataEnd + 2;
      framing.phase = "size";
      continue;
    }

    const maxLength =
      framing.phase === "trailer"
        ? MAX_HEADER_SIZE - framing.trailerSize
        : MAX_CHUNK_LINE_SIZE;
    const line = readLine(bytes, framing.position, maxLength);
    if (line === undefined) {
      return undefined;
    }
    if (line === "invalid") {
      return framing.phase === "trailer"
        ? "Invalid chunked trailer"
        : "Invalid chunked body";
    }

    if (framing.phase === "trailer") {
      framing.trailerSize += line.next - framing.position;
      framing.position = line.next;
      if (line.text === "") {
        framing.phase = "done";
      }
      continue;
    }

    const match = chunkSizeLinePattern.exec(line.text);
    if (match === null) {
      return "Invalid chunked body";
    }
    const size = Number.parseInt(match[1] ?? "", 16);
    framing.bodySize += size;
    if (framing.bodySize > MAX_BODY_SIZE) {
      return "Body too large";
    }
    framing.position = line.next;
    framing.dataEnd = line.next + size;
    framing.phase = size === 0 ? "trailer" : "data";
  }
  return undefined;
};
