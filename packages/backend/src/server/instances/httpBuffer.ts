import { hasHeaderToken } from "./utils";

const CR = 13;
const LF = 10;
const HEADERS_SEPARATOR = new Uint8Array([CR, LF, CR, LF]);
const MAX_HEADER_SIZE = 8 * 1024;
const MAX_BODY_SIZE = 32 * 1024 * 1024;
const MAX_REQUEST_SIZE = MAX_HEADER_SIZE + MAX_BODY_SIZE;
const MAX_CHUNK_LINE_SIZE = 1024;
const MAX_RETAINED_CAPACITY = 64 * 1024;
const BACKLOG_LIMIT = 64 * 1024;
const chunkSizeLinePattern = /^([0-9a-fA-F]{1,8})[ \t]*(;.*)?$/;
const decoder = new TextDecoder();

type ChunkedFraming = {
  kind: "chunked";
  phase: "size" | "data" | "trailer" | "done";
  position: number;
  dataEnd: number;
  bodySize: number;
  trailerSize: number;
};

type Framing = { kind: "length"; end: number } | ChunkedFraming;

type Line = { text: string; next: number };

type FramingResult =
  | { ok: true; contentLength: number; chunked: boolean }
  | { ok: false; error: string };

type RequestHead = {
  framing: Framing;
  method: string;
  keepAlive: boolean;
};

export type BufferedRequest = {
  raw: string;
  method: string;
  keepAlive: boolean;
};

// Buffers the bytes of one connection and cuts them into requests, so a
// connection can carry several requests, including pipelined ones. Positions
// in the parsed head are relative to the start of the first pending request.
export class HttpRequestBuffer {
  private buffer: Uint8Array = new Uint8Array(0);
  private start = 0;
  private length = 0;
  private headerScanIndex = 0;
  private head: RequestHead | undefined;
  private error: string | undefined;

  // Only the first pending request counts towards the size limit; bytes after
  // it belong to pipelined requests, which the caller holds back with
  // hasBacklog().
  append(data: Uint8Array): void {
    if (this.error !== undefined) return;

    if (this.isComplete()) {
      this.write(data);
      return;
    }

    const room = MAX_REQUEST_SIZE - this.length;
    this.write(data.subarray(0, room));
    this.parse();
    if (this.isComplete()) {
      this.write(data.subarray(room));
    } else if (data.length > room) {
      this.error = "Request too large";
    }
  }

  isEmpty(): boolean {
    return this.length === 0;
  }

  hasBacklog(): boolean {
    return this.isComplete() && this.length >= BACKLOG_LIMIT;
  }

  isComplete(): boolean {
    return this.completeLength() !== undefined;
  }

  hasError(): boolean {
    return this.error !== undefined && !this.isComplete();
  }

  getError(): string {
    return this.error ?? "Unknown error";
  }

  getRaw(): string {
    return decoder.decode(
      this.pending().subarray(
        0,
        this.completeLength() ?? Math.min(this.length, MAX_REQUEST_SIZE),
      ),
    );
  }

  takeRequest(): BufferedRequest | undefined {
    const end = this.completeLength();
    const head = this.head;
    if (end === undefined || head === undefined) {
      return undefined;
    }
    const request = {
      raw: decoder.decode(this.pending().subarray(0, end)),
      method: head.method,
      keepAlive: head.keepAlive,
    };
    this.discard(end);
    this.head = undefined;
    if (this.length === 0 && this.buffer.length > MAX_RETAINED_CAPACITY) {
      this.buffer = new Uint8Array(0);
    }
    if (this.error === undefined) {
      this.parse();
    }
    return request;
  }

  private pending(): Uint8Array {
    return this.buffer.subarray(this.start, this.start + this.length);
  }

  private write(data: Uint8Array): void {
    this.ensureCapacity(data.length);
    this.buffer.set(data, this.start + this.length);
    this.length += data.length;
  }

  private discard(count: number): void {
    this.start = count === this.length ? 0 : this.start + count;
    this.length -= count;
    this.headerScanIndex = 0;
  }

  private completeLength(): number | undefined {
    const framing = this.head?.framing;
    if (framing?.kind === "length") {
      return this.length >= framing.end ? framing.end : undefined;
    }
    return framing?.phase === "done" ? framing.position : undefined;
  }

  private parse(): void {
    if (this.head === undefined) {
      const pending = this.pending();
      // RFC 9112 lets a server skip empty lines a client sends after a body.
      let leadingLineBreaks = 0;
      while (
        pending[leadingLineBreaks] === CR &&
        pending[leadingLineBreaks + 1] === LF
      ) {
        leadingLineBreaks += 2;
      }
      if (leadingLineBreaks > 0) {
        this.discard(leadingLineBreaks);
      }

      const headersEnd = this.findHeadersEnd();
      if (headersEnd === -1) {
        if (this.length > MAX_HEADER_SIZE) {
          this.error = "Headers too large";
        }
        return;
      }

      if (headersEnd > MAX_HEADER_SIZE) {
        this.error = "Headers too large";
        return;
      }

      const head = this.parseHead(headersEnd);
      if (head === undefined) {
        return;
      }
      this.head = head;
    }

    if (this.head.framing.kind === "chunked") {
      this.error = this.advanceChunks(this.head.framing);
    }
    if (
      this.error === undefined &&
      !this.isComplete() &&
      this.length > MAX_REQUEST_SIZE
    ) {
      this.error = "Request too large";
    }
  }

  private parseHead(headersEnd: number): RequestHead | undefined {
    const headerString = decoder.decode(this.pending().subarray(0, headersEnd));
    const framing = this.parseFraming(headerString);
    if (!framing.ok) {
      this.error = framing.error;
      return undefined;
    }

    if (framing.contentLength > MAX_BODY_SIZE) {
      this.error = "Body too large";
      return undefined;
    }

    const requestLine = headerString
      .slice(0, headerString.indexOf("\r\n"))
      .split(" ");
    const connection = this.readConnectionHeader(headerString);
    return {
      method: requestLine[0] ?? "",
      keepAlive:
        requestLine.length === 3 &&
        requestLine[2] === "HTTP/1.1" &&
        (connection === undefined || !hasHeaderToken(connection, "close")),
      framing: framing.chunked
        ? {
            kind: "chunked",
            phase: "size",
            position: headersEnd,
            dataEnd: 0,
            bodySize: 0,
            trailerSize: 0,
          }
        : { kind: "length", end: headersEnd + framing.contentLength },
    };
  }

  private readConnectionHeader(headerString: string): string | undefined {
    const values = headerString
      .split("\r\n")
      .filter((line) => line.toLowerCase().startsWith("connection:"))
      .map((line) => line.slice("connection:".length));
    return values.length === 0 ? undefined : values.join(",");
  }

  private readLine(
    pending: Uint8Array,
    from: number,
    maxLength: number,
  ): Line | "invalid" | undefined {
    const index = pending.subarray(from).indexOf(LF);
    if (index === -1) {
      return pending.length - from > maxLength ? "invalid" : undefined;
    }
    const lineFeed = from + index;
    if (index === 0 || index > maxLength || pending[lineFeed - 1] !== CR) {
      return "invalid";
    }
    const text = decoder.decode(pending.subarray(from, lineFeed - 1));
    return text.includes("\r") ? "invalid" : { text, next: lineFeed + 1 };
  }

  // Returns an error message, or undefined while the body is valid so far.
  private advanceChunks(framing: ChunkedFraming): string | undefined {
    const pending = this.pending();
    while (framing.phase !== "done") {
      if (framing.position > MAX_REQUEST_SIZE) {
        return "Request too large";
      }
      if (framing.phase === "data") {
        if (pending.length < framing.dataEnd + 2) {
          return undefined;
        }
        if (
          pending[framing.dataEnd] !== CR ||
          pending[framing.dataEnd + 1] !== LF
        ) {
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
      const line = this.readLine(pending, framing.position, maxLength);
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
  }

  private findHeadersEnd(): number {
    const pending = this.pending();
    const lastStart = this.length - HEADERS_SEPARATOR.length;
    for (let i = this.headerScanIndex; i <= lastStart; i++) {
      let found = true;
      for (let j = 0; j < HEADERS_SEPARATOR.length; j++) {
        if (pending[i + j] !== HEADERS_SEPARATOR[j]) {
          found = false;
          break;
        }
      }
      if (found) {
        return i + HEADERS_SEPARATOR.length;
      }
    }
    this.headerScanIndex = Math.max(
      0,
      this.length - HEADERS_SEPARATOR.length + 1,
    );
    return -1;
  }

  // Compacting only into a buffer that stays at most half full keeps the bytes
  // moved per byte received constant, however many requests are pipelined.
  private ensureCapacity(appendLength: number): void {
    const requiredLength = this.length + appendLength;
    if (this.start + requiredLength <= this.buffer.length) {
      return;
    }

    if (requiredLength * 2 <= this.buffer.length) {
      this.buffer.copyWithin(0, this.start, this.start + this.length);
      this.start = 0;
      return;
    }

    let capacity = Math.max(this.buffer.length, 1024);
    while (capacity < requiredLength) {
      capacity *= 2;
    }
    if (requiredLength <= MAX_REQUEST_SIZE) {
      capacity = Math.min(capacity, MAX_REQUEST_SIZE);
    }

    const next = new Uint8Array(capacity);
    next.set(this.pending());
    this.buffer = next;
    this.start = 0;
  }

  private parseFraming(headerString: string): FramingResult {
    const lines = headerString.split("\r\n");
    const contentLengths: number[] = [];
    const transferCodings: string[] = [];

    for (const line of lines.slice(1)) {
      if (line.startsWith(" ") || line.startsWith("\t")) {
        return {
          ok: false,
          error: "Obsolete folded headers are not supported",
        };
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
      return { ok: true, contentLength: 0, chunked: true };
    }

    const contentLength = contentLengths[0] ?? 0;
    if (contentLengths.some((value) => value !== contentLength)) {
      return { ok: false, error: "Conflicting Content-Length headers" };
    }
    return { ok: true, contentLength, chunked: false };
  }
}
