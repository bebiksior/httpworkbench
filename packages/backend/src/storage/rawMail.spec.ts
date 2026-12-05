import { describe, expect, test } from "bun:test";
import { decodeRawMail, encodeRawMail } from "./rawMail";

describe("decodeRawMail", () => {
  test("keeps UTF-8 mail as UTF-8 text", () => {
    const bytes = Buffer.from("Subject: Zażółć\r\n\r\nCześć ✓\r\n", "utf8");

    expect(decodeRawMail(bytes)).toEqual({
      raw: "Subject: Zażółć\r\n\r\nCześć ✓\r\n",
      rawEncoding: "utf8",
    });
  });

  test("keeps a leading byte order mark", () => {
    const bytes = Buffer.from("﻿hi", "utf8");
    const decoded = decodeRawMail(bytes);

    expect(encodeRawMail(decoded.raw, decoded.rawEncoding)).toEqual(bytes);
  });

  test("round-trips bytes that are not valid UTF-8", () => {
    const bytes = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0d, 0x0a, 0xff, 0x00]);
    const decoded = decodeRawMail(bytes);

    expect(decoded.rawEncoding).toBe("latin1");
    expect(decoded.raw).toBe("café\r\nÿ\u0000");
    expect(encodeRawMail(decoded.raw, decoded.rawEncoding)).toEqual(bytes);
  });

  test("decodes a view into a larger buffer", () => {
    const backing = Buffer.from([0x41, 0xe9, 0x42, 0x43]);

    expect(decodeRawMail(backing.subarray(1, 3)).raw).toBe("éB");
  });
});
