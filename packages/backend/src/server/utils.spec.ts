import { describe, expect, test } from "bun:test";
import {
  clampLogLimit,
  decodeLogsCursor,
  encodeLogsCursor,
  validateStaticRaw,
} from "./utils";

describe("validateStaticRaw", () => {
  test("accepts a minimal response and normalizes LF headers while preserving the body", () => {
    const minimalRaw = "HTTP/1.1 200 OK\r\n\r\n";
    expect(validateStaticRaw(minimalRaw)).toEqual({
      ok: true,
      raw: minimalRaw,
    });
    expect(validateStaticRaw("HTTP/1.1 200 OK\nA: b\n\nhello\nworld")).toEqual({
      ok: true,
      raw: "HTTP/1.1 200 OK\r\nA: b\r\n\r\nhello\nworld",
    });
  });

  test.each([
    ["a body without a status line", "<script></script>", "HTTP status line"],
    ["a missing separator", "HTTP/1.1 200 OK\r\n", "blank line"],
    [
      "an invalid status line",
      "HTTP/1.1 OK\r\n\r\n",
      "Invalid HTTP status line",
    ],
  ])("rejects %s", (_description, raw, message) => {
    expect(validateStaticRaw(raw)).toMatchObject({
      ok: false,
      status: 400,
      error: expect.stringContaining(message),
    });
  });

  test("rejects a response that exceeds the byte limit", () => {
    expect(
      validateStaticRaw(
        "HTTP/1.1 200 OK\r\n\r\n" + "a".repeat(11 * 1024 * 1024),
      ),
    ).toMatchObject({ ok: false, status: 413 });
  });
});

describe("clampLogLimit", () => {
  test("defaults to 50 and clamps into the 1..500 range", () => {
    expect(clampLogLimit(undefined)).toBe(50);
    expect(clampLogLimit(0)).toBe(1);
    expect(clampLogLimit(10)).toBe(10);
    expect(clampLogLimit(99999)).toBe(500);
  });
});

describe("log cursor codec", () => {
  test("round-trips a cursor through the opaque wire format", () => {
    const encoded = encodeLogsCursor({ seq: 42 });
    expect(typeof encoded).toBe("string");
    expect(decodeLogsCursor(encoded)).toEqual({ seq: 42 });
  });

  test("rejects malformed or out-of-domain cursors", () => {
    const b64 = (value: unknown) =>
      Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
    expect(decodeLogsCursor("not-base64url-json")).toBeUndefined();
    expect(decodeLogsCursor(b64({ seq: -1 }))).toBeUndefined();
    expect(decodeLogsCursor(b64({ seq: 1.5 }))).toBeUndefined();
    expect(decodeLogsCursor(b64({ seq: "1" }))).toBeUndefined();
    expect(decodeLogsCursor(b64({ nope: 1 }))).toBeUndefined();
  });
});
