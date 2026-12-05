export type RawMailEncoding = "utf8" | "latin1";

const strictUtf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

// 8BITMIME mail may carry bytes that are not UTF-8. Latin-1 maps every byte to
// one code point, so such a message still fits a text column and round-trips.
export const decodeRawMail = (
  bytes: Uint8Array,
): { raw: string; rawEncoding: RawMailEncoding } => {
  try {
    return { raw: strictUtf8.decode(bytes), rawEncoding: "utf8" };
  } catch {
    return {
      raw: Buffer.from(
        bytes.buffer,
        bytes.byteOffset,
        bytes.byteLength,
      ).toString("latin1"),
      rawEncoding: "latin1",
    };
  }
};

export const encodeRawMail = (raw: string, encoding: RawMailEncoding): Buffer =>
  Buffer.from(raw, encoding);
