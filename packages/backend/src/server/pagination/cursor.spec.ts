import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { createCursorCodec } from "./cursor";

const codec = createCursorCodec(
  z.object({ createdAt: z.number().int(), id: z.string() }),
);
const b64 = (value: string) => Buffer.from(value, "utf8").toString("base64url");

describe("createCursorCodec", () => {
  test("round-trips a cursor through an opaque base64url string", () => {
    const encoded = codec.encode({ createdAt: 5, id: "abc" });
    expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(codec.decode(encoded)).toEqual({ createdAt: 5, id: "abc" });
  });

  test("rejects invalid JSON, noncanonical base64url, and values the schema refuses", () => {
    const encoded = codec.encode({ createdAt: 5, id: "abc" });
    expect(codec.decode("%%%")).toBeUndefined();
    expect(codec.decode(`${encoded}!`)).toBeUndefined();
    expect(codec.decode(`${encoded}=`)).toBeUndefined();
    expect(codec.decode(b64("{"))).toBeUndefined();
    expect(codec.decode(b64("null"))).toBeUndefined();
    expect(
      codec.decode(b64(JSON.stringify({ createdAt: 1.5, id: "a" }))),
    ).toBeUndefined();
    expect(codec.decode(b64(JSON.stringify({ createdAt: 1 })))).toBeUndefined();
  });

  test("strips unknown fields", () => {
    expect(
      codec.decode(b64(JSON.stringify({ createdAt: 1, id: "a", extra: true }))),
    ).toEqual({ createdAt: 1, id: "a" });
  });
});
