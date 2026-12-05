import { describe, expect, test } from "bun:test";
import {
  clampLogLimit,
  decodeLogsCursor,
  encodeLogsCursor,
} from "./logPagination";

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
