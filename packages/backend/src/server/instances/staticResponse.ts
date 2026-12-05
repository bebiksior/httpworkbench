import { instancePolicies } from "../../config";

const encoder = new TextEncoder();
const staticResponseLimitBytes = instancePolicies.rawLimitBytes;
const staticResponseLimitMb = staticResponseLimitBytes / (1024 * 1024);

type StaticRawError = { status: number; error: string };

const ensureStaticResponseWithinLimit = (
  raw: string,
): StaticRawError | undefined => {
  if (encoder.encode(raw).length > staticResponseLimitBytes) {
    return {
      status: 413,
      error: `Static response exceeds ${staticResponseLimitMb}MB limit`,
    };
  }
  return undefined;
};

const staticHttpLineBreakPattern = /\r?\n/;
const staticHttpHeaderSeparatorPattern = /\r?\n\r?\n/;

const normalizeStaticHttpRaw = (raw: string): string => {
  const separatorMatch = staticHttpHeaderSeparatorPattern.exec(raw);
  if (separatorMatch?.index === undefined) {
    return raw;
  }

  const headerBlock = raw.slice(0, separatorMatch.index);
  const body = raw.slice(separatorMatch.index + separatorMatch[0].length);

  return `${headerBlock.split(staticHttpLineBreakPattern).join("\r\n")}\r\n\r\n${body}`;
};

const ensureValidStaticHttpRaw = (raw: string): StaticRawError | undefined => {
  const trimmedStart = raw.trimStart();
  if (!trimmedStart.startsWith("HTTP/")) {
    return {
      status: 400,
      error:
        "Static response must start with an HTTP status line (e.g. HTTP/1.1 200 OK)",
    };
  }
  const headerSeparatorMatch = staticHttpHeaderSeparatorPattern.exec(raw);
  if (headerSeparatorMatch === null) {
    return {
      status: 400,
      error:
        "Static response must include a blank line between headers and body (\\r\\n\\r\\n)",
    };
  }
  const firstLine = raw.split(staticHttpLineBreakPattern)[0];
  if (firstLine === undefined || firstLine === "") {
    return { status: 400, error: "Invalid HTTP status line" };
  }
  if (!/^HTTP\/\d+\.\d+\s+\d{3}/.test(firstLine)) {
    return { status: 400, error: "Invalid HTTP status line" };
  }
  return undefined;
};

export const validateStaticRaw = (
  raw: string,
): { ok: true; raw: string } | { ok: false; status: number; error: string } => {
  const normalized = normalizeStaticHttpRaw(raw);
  const error =
    ensureStaticResponseWithinLimit(normalized) ??
    ensureValidStaticHttpRaw(normalized);
  if (error !== undefined) {
    return { ok: false, ...error };
  }
  return { ok: true, raw: normalized };
};
