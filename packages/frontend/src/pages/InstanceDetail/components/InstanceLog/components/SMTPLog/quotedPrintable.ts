const quotedPrintableHexPattern = /^[0-9a-fA-F]{2}$/;

const textEncoder = new TextEncoder();

const softBreakLength = (value: string, index: number) => {
  let end = index + 1;
  while (value[end] === " " || value[end] === "\t") {
    end += 1;
  }
  if (value[end] === "\r" && value[end + 1] === "\n") {
    return end + 2 - index;
  }
  return value[end] === "\n" ? end + 1 - index : 0;
};

export const byteStringToBytes = (value: string): Uint8Array => {
  const bytes = new Uint8Array(value.length);
  for (let index = 0; index < value.length; index += 1) {
    bytes[index] = value.charCodeAt(index) & 0xff;
  }
  return bytes;
};

export const quotedPrintableBytes = (
  value: string,
  isByteString = false,
): Uint8Array => {
  // A UTF-16 code unit never encodes to more than 3 UTF-8 bytes.
  const output = new Uint8Array(value.length * 3);
  let written = 0;
  let literalStart = 0;

  const writeLiteral = (end: number) => {
    if (end <= literalStart) {
      return;
    }
    const literal = value.slice(literalStart, end);
    if (isByteString) {
      output.set(byteStringToBytes(literal), written);
      written += literal.length;
      return;
    }
    written += textEncoder.encodeInto(
      literal,
      output.subarray(written),
    ).written;
  };

  for (
    let index = value.indexOf("=");
    index !== -1;
    index = value.indexOf("=", index + 1)
  ) {
    const breakLength = softBreakLength(value, index);
    const encodedByte = value.slice(index + 1, index + 3);

    if (breakLength > 0) {
      writeLiteral(index);
      literalStart = index + breakLength;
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
