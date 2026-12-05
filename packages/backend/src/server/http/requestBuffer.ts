import {
  advanceChunks,
  findHeadersEnd,
  MAX_HEADER_SIZE,
  MAX_REQUEST_SIZE,
  parseRequestHead,
  startsWithLineBreak,
  type RequestHead,
} from "./requestFraming";

const MAX_RETAINED_CAPACITY = 64 * 1024;
const BACKLOG_LIMIT = 64 * 1024;
const MAX_BUFFERED_SIZE = 2 * MAX_REQUEST_SIZE;
const decoder = new TextDecoder();

export type BufferedRequest = {
  raw: string;
  method: string;
  keepAlive: boolean;
};

export class HttpRequestBuffer {
  private buffer: Uint8Array = new Uint8Array(0);
  private start = 0;
  private length = 0;
  private headerScanIndex = 0;
  private head: RequestHead | undefined;
  private skippedLineBreak = false;
  private error: string | undefined;

  // Only the first pending request counts towards the size limit; bytes after
  // it belong to pipelined requests, which the caller holds back with
  // hasBacklog().
  append(data: Uint8Array): void {
    if (this.error !== undefined) return;

    if (this.isComplete()) {
      this.writeBacklog(data);
      return;
    }

    const room = MAX_REQUEST_SIZE - this.length;
    this.write(data.subarray(0, room));
    this.parse();
    if (this.isComplete()) {
      this.writeBacklog(data.subarray(room));
    } else if (data.length > room) {
      this.error = "Request too large";
    }
  }

  isEmpty(): boolean {
    return this.length === 0 && !this.skippedLineBreak;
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
    this.skippedLineBreak = false;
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

  private writeBacklog(data: Uint8Array): void {
    if (this.length + data.length > MAX_BUFFERED_SIZE) {
      this.error = "Too many pipelined requests";
      return;
    }
    this.write(data);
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
      // RFC 9112 lets a server skip an empty line a client sends after a body.
      // Skipping only one per request stops bare CRLFs from keeping an idle
      // connection alive.
      if (!this.skippedLineBreak && startsWithLineBreak(this.pending())) {
        this.skippedLineBreak = true;
        this.discard(2);
      }
      if (startsWithLineBreak(this.pending())) {
        this.error = "Invalid request line";
        return;
      }

      const headersEnd = findHeadersEnd(this.pending(), this.headerScanIndex);
      if (headersEnd === -1) {
        this.headerScanIndex = Math.max(0, this.length - 3);
        if (this.length > MAX_HEADER_SIZE) {
          this.error = "Headers too large";
        }
        return;
      }

      if (headersEnd > MAX_HEADER_SIZE) {
        this.error = "Headers too large";
        return;
      }

      const head = parseRequestHead(this.pending().subarray(0, headersEnd));
      if (!head.ok) {
        this.error = head.error;
        return;
      }
      this.head = head.value;
    }

    if (this.head.framing.kind === "chunked") {
      this.error = advanceChunks(this.pending(), this.head.framing);
    }
    if (
      this.error === undefined &&
      !this.isComplete() &&
      this.length > MAX_REQUEST_SIZE
    ) {
      this.error = "Request too large";
    }
  }

  private ensureCapacity(appendLength: number): void {
    const requiredLength = this.length + appendLength;
    if (this.start + requiredLength <= this.buffer.length) {
      return;
    }

    let capacity = Math.max(this.buffer.length, 1024);
    while (capacity < requiredLength * 2) {
      capacity *= 2;
    }
    const maxCapacity =
      requiredLength <= MAX_REQUEST_SIZE ? MAX_REQUEST_SIZE : MAX_BUFFERED_SIZE;
    capacity = Math.min(capacity, maxCapacity);

    if (capacity <= this.buffer.length) {
      this.buffer.copyWithin(0, this.start, this.start + this.length);
      this.start = 0;
      return;
    }

    const next = new Uint8Array(capacity);
    next.set(this.pending());
    this.buffer = next;
    this.start = 0;
  }
}
