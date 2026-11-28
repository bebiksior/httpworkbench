const quotedPrintableHexPattern = /^[0-9a-fA-F]{2}$/;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: false });

export const quotedPrintableBytes = (value: string): Uint8Array => {
  // A UTF-16 code unit never encodes to more than 3 UTF-8 bytes.
  const output = new Uint8Array(value.length * 3);
  let written = 0;
  let literalStart = 0;

  const writeLiteral = (end: number) => {
    if (end > literalStart) {
      written += textEncoder.encodeInto(
        value.slice(literalStart, end),
        output.subarray(written),
      ).written;
    }
  };

  for (
    let index = value.indexOf("=");
    index !== -1;
    index = value.indexOf("=", index + 1)
  ) {
    const next = value[index + 1];
    const softBreakLength =
      next === "\r" && value[index + 2] === "\n" ? 3 : next === "\n" ? 2 : 0;
    const encodedByte = value.slice(index + 1, index + 3);

    if (softBreakLength > 0) {
      writeLiteral(index);
      literalStart = index + softBreakLength;
      index = literalStart - 1;
    } else if (quotedPrintableHexPattern.test(encodedByte)) {
      writeLiteral(index);
      output[written] = Number.parseInt(encodedByte, 16);
      written += 1;
      literalStart = index + 3;
      index = literalStart - 1;
    }
  }
  writeLiteral(value.length);

  return output.slice(0, written);
};

export const decodeQuotedPrintable = (value: string): string =>
  textDecoder.decode(quotedPrintableBytes(value));
