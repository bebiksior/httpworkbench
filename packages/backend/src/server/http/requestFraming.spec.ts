import { describe, expect, test } from "bun:test";
import {
  advanceChunks,
  findHeadersEnd,
  parseRequestHead,
  type ChunkedFraming,
} from "./requestFraming";

const encode = (value: string) => new TextEncoder().encode(value);

const head = (lines: string[]) =>
  parseRequestHead(encode(`${lines.join("\r\n")}\r\n\r\n`));

describe("findHeadersEnd", () => {
  test("returns the offset after the blank line, or -1", () => {
    const bytes = encode("GET / HTTP/1.1\r\nHost: a\r\n\r\nbody");
    expect(findHeadersEnd(bytes, 0)).toBe(27);
    expect(findHeadersEnd(bytes, 23)).toBe(27);
    expect(findHeadersEnd(bytes, 24)).toBe(-1);
    expect(findHeadersEnd(encode("GET / HTTP/1.1\r\n"), 0)).toBe(-1);
  });
});

describe("parseRequestHead", () => {
  test("frames length-delimited and chunked bodies", () => {
    const length = head(["POST / HTTP/1.1", "Content-Length: 5"]);
    expect(length).toEqual({
      ok: true,
      value: {
        method: "POST",
        keepAlive: true,
        framing: { kind: "length", end: 43 },
      },
    });

    const chunked = head(["POST / HTTP/1.1", "Transfer-Encoding: chunked"]);
    expect(chunked.ok && chunked.value.framing.kind).toBe("chunked");
  });

  test("ignores the request line when reading Connection headers", () => {
    const parsed = head(["connection:close / HTTP/1.1", "Host: a"]);
    expect(parsed.ok && parsed.value.keepAlive).toBe(true);

    const closing = head(["GET / HTTP/1.1", "Connection: close"]);
    expect(closing.ok && closing.value.keepAlive).toBe(false);
  });

  test("rejects ambiguous or oversized framing", () => {
    expect(
      head(["POST / HTTP/1.1", "Content-Length: 1", "Content-Length: 2"]),
    ).toEqual({ ok: false, error: "Conflicting Content-Length headers" });
    expect(head(["POST / HTTP/1.1", "Content-Length: 99999999999"])).toEqual({
      ok: false,
      error: "Body too large",
    });
    expect(head(["POST / HTTP/1.1", "Transfer-Encoding: gzip"])).toEqual({
      ok: false,
      error: "Transfer-Encoding is not supported",
    });
  });
});

describe("advanceChunks", () => {
  const framing = (): ChunkedFraming => ({
    kind: "chunked",
    phase: "size",
    position: 0,
    dataEnd: 0,
    bodySize: 0,
    trailerSize: 0,
  });

  test("walks a complete chunked body to its end", () => {
    const state = framing();
    const body = encode("5\r\nhello\r\n0\r\nX-T: 1\r\n\r\n");
    expect(advanceChunks(body, state)).toBeUndefined();
    expect(state).toMatchObject({ phase: "done", position: body.length });
  });

  test("waits for more bytes and reports malformed chunks", () => {
    const partial = framing();
    expect(advanceChunks(encode("5\r\nhel"), partial)).toBeUndefined();
    expect(partial.phase).toBe("data");

    expect(advanceChunks(encode("zz\r\n"), framing())).toBe(
      "Invalid chunked body",
    );
    expect(advanceChunks(encode("1\r\nab\r\n"), framing())).toBe(
      "Invalid chunked body",
    );
  });
});
