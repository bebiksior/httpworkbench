import { describe, expect, test } from "bun:test";
import { validateStaticRaw } from "./staticResponse";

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
