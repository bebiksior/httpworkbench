export type SmtpReply = { code: number; lines: string[] };

export const formatReply = (reply: SmtpReply) =>
  reply.lines.map((line) => line.trim()).join(" ");

export const isTransientReply = (reply: SmtpReply) =>
  reply.code >= 400 && reply.code < 500;

// Bare CR and LF become CRLF so no receiving server can read a lone "\r.\r" or
// "\n.\n" as the end of data and run the rest as commands on this session.
export const dotStuff = (data: string): string => {
  const normalized = data.replace(/\r\n|\r|\n/g, "\r\n");
  const stuffed = normalized.replace(/(^|\r\n)\./g, "$1..");
  return stuffed.endsWith("\r\n") ? stuffed : `${stuffed}\r\n`;
};

export const takeReply = (
  buffer: string,
): { reply: SmtpReply; rest: string } | undefined => {
  const lines: string[] = [];
  let offset = 0;
  for (;;) {
    const end = buffer.indexOf("\r\n", offset);
    if (end === -1) {
      return undefined;
    }
    const line = buffer.slice(offset, end);
    offset = end + 2;
    lines.push(line);
    if (line.length < 4 || line[3] === " ") {
      const code = Number.parseInt(line.slice(0, 3), 10);
      return {
        reply: { code: Number.isNaN(code) ? -1 : code, lines },
        rest: buffer.slice(offset),
      };
    }
  }
};

export const capabilities = (reply: SmtpReply) =>
  new Set(
    reply.lines.slice(1).map((line) => line.slice(4).trim().toUpperCase()),
  );

export const authMechanisms = (caps: Set<string>) =>
  [...caps]
    .filter((cap) => cap.startsWith("AUTH ") || cap.startsWith("AUTH="))
    .flatMap((cap) => cap.slice(5).split(/\s+/));

export const hasCapability = (caps: Set<string>, name: string) => {
  const upper = name.toUpperCase();
  for (const cap of caps) {
    if (cap === upper || cap.startsWith(`${upper} `)) {
      return true;
    }
  }
  return false;
};

const hasNonAscii = (value: string) =>
  Buffer.byteLength(value, "utf8") !== value.length;

export const requiredMailExtensions = (envelope: {
  from: string;
  to: readonly string[];
  data: string;
}): { smtputf8: boolean; eightBitMime: boolean } => {
  const normalized = envelope.data.replace(/\r\n|\r|\n/g, "\r\n");
  const separator = normalized.indexOf("\r\n\r\n");
  const headerPart =
    separator === -1 ? normalized : normalized.slice(0, separator);
  const bodyPart = separator === -1 ? "" : normalized.slice(separator + 4);
  return {
    smtputf8:
      hasNonAscii(envelope.from) ||
      envelope.to.some(hasNonAscii) ||
      hasNonAscii(headerPart),
    eightBitMime: hasNonAscii(bodyPart),
  };
};
