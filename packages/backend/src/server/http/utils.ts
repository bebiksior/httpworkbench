import { dnsConfig } from "../../config";
import { resolveInstanceNameInZones } from "../nameResolution";

const encoder = new TextEncoder();
const responseLineBreakPattern = /\r?\n/;
const responseHeaderSeparatorPattern = /\r?\n\r?\n/;

export const createErrorResponse = (status: string, message: string) => {
  const body = encoder.encode(message);
  const head = encoder.encode(
    `HTTP/1.1 ${status}\r\nContent-Type: text/plain\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n`,
  );
  const response = new Uint8Array(head.length + body.length);
  response.set(head);
  response.set(body, head.length);
  return response;
};

type InstanceHostResult =
  | {
      kind: "ok";
      instanceId: string;
    }
  | {
      kind: "error";
      error: string;
    };

export const parseInstanceIdFromHost = (
  host: string,
  instancesDomain: string,
  aliases: readonly string[] = [],
): InstanceHostResult => {
  const resolution = resolveInstanceNameInZones(host, instancesDomain, aliases);
  switch (resolution.kind) {
    case "zone":
    case "missing_instance":
      return {
        kind: "error",
        error: "Host is empty",
      };
    case "out_of_zone":
      return {
        kind: "error",
        error: "Host does not end with instances domain",
      };
    case "instance":
      return {
        kind: "ok",
        instanceId: resolution.instanceId,
      };
  }
};

export const getInstanceIDFromHost = (host: string): InstanceHostResult => {
  return parseInstanceIdFromHost(
    host,
    dnsConfig.instancesDomain,
    dnsConfig.instancesDomainAliases,
  );
};

export const getHeaderValue = (
  rawRequest: string,
  headerName: string,
): string | undefined => {
  const prefix = `${headerName.toLowerCase()}:`;
  let lineStart = 0;
  while (lineStart < rawRequest.length) {
    const newline = rawRequest.indexOf("\n", lineStart);
    const lineEnd = newline === -1 ? rawRequest.length : newline;
    const contentEnd =
      lineEnd > lineStart && rawRequest[lineEnd - 1] === "\r"
        ? lineEnd - 1
        : lineEnd;
    if (contentEnd === lineStart) {
      break;
    }
    if (
      rawRequest.slice(lineStart, lineStart + prefix.length).toLowerCase() ===
      prefix
    ) {
      return rawRequest.slice(lineStart + prefix.length, contentEnd).trim();
    }
    lineStart = lineEnd + 1;
  }
  return undefined;
};

export const stripInternalHeaders = (
  rawRequest: string,
  headerNames: string[],
): string => {
  const lowerHeaders = headerNames.map((header) => `${header.toLowerCase()}:`);
  const headerEnd = rawRequest.indexOf("\r\n\r\n");
  const head = headerEnd === -1 ? rawRequest : rawRequest.slice(0, headerEnd);
  const lowerHead = head.toLowerCase();
  if (!lowerHeaders.some((header) => lowerHead.includes(header))) {
    return rawRequest;
  }

  const strippedHead = head
    .split("\r\n")
    .filter((line) => {
      const lowerLine = line.toLowerCase();
      return !lowerHeaders.some((header) => lowerLine.startsWith(header));
    })
    .join("\r\n");
  return headerEnd === -1
    ? strippedHead
    : strippedHead + rawRequest.slice(headerEnd);
};

const validContentLengthPattern = /^\d+$/;

const isHeaderLine = (line: string, name: string) =>
  line.toLowerCase().startsWith(`${name}:`);

const headerFieldValue = (line: string) => {
  const separator = line.indexOf(":");
  return separator === -1 ? "" : line.slice(separator + 1).trim();
};

const statusLineCode = (statusLine: string) =>
  /^HTTP\/\d\.\d (\d{3})(?: |$)/.exec(statusLine)?.[1];

const normalize304ContentLength = (headerLines: string[]) => {
  const lengthLines = headerLines.filter((line) =>
    isHeaderLine(line, "content-length"),
  );
  if (lengthLines.length === 0) {
    return headerLines;
  }
  const values = lengthLines.map(headerFieldValue);
  const first = values[0] ?? "";
  const hasSingleValidLength =
    validContentLengthPattern.test(first) &&
    values.every((value) => value === first);
  let kept = false;
  return headerLines.filter((line) => {
    if (!isHeaderLine(line, "content-length")) {
      return true;
    }
    if (hasSingleValidLength && !kept) {
      kept = true;
      return true;
    }
    return false;
  });
};

const setSingleContentLength = (headerLines: string[], value: string) => {
  let replaced = false;
  const result: string[] = [];
  for (const line of headerLines) {
    if (!isHeaderLine(line, "content-length")) {
      result.push(line);
      continue;
    }
    if (!replaced) {
      result.push(value);
      replaced = true;
    }
  }
  if (!replaced) {
    result.push(value);
  }
  return result;
};

export const adjustContentLength = (raw: string): string => {
  const separatorMatch = responseHeaderSeparatorPattern.exec(raw);
  if (separatorMatch?.index === undefined) {
    return raw;
  }

  const headerBlock = raw.slice(0, separatorMatch.index);
  const body = raw.slice(separatorMatch.index + separatorMatch[0].length);
  const [statusLine = "", ...headerLines] = headerBlock.split(
    responseLineBreakPattern,
  );
  const status = statusLineCode(statusLine);
  const hasTransferEncoding = headerLines.some((line) =>
    isHeaderLine(line, "transfer-encoding"),
  );

  let nextHeaderLines: string[];
  if (hasTransferEncoding || (status === "204" && body === "")) {
    nextHeaderLines = headerLines.filter(
      (line) => !isHeaderLine(line, "content-length"),
    );
  } else if (status === "304" && body === "") {
    nextHeaderLines = normalize304ContentLength(headerLines);
  } else {
    nextHeaderLines = setSingleContentLength(
      headerLines,
      `Content-Length: ${encoder.encode(body).length}`,
    );
  }

  return `${[statusLine, ...nextHeaderLines].join("\r\n")}\r\n\r\n${body}`;
};

export const hasHeaderToken = (value: string, token: string) =>
  value
    .split(",")
    .some((candidate) => candidate.trim().toLowerCase() === token);

const headerNamePattern = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const reusableStatusLinePattern = /^HTTP\/1\.1 ([2-5]\d\d)(?: |$)/;

export type ResponseFraming = {
  reusable: boolean;
  emptyBody: boolean;
  canSignalClose: boolean;
};

// Expects adjustContentLength output.
export const describeResponseFraming = (response: string): ResponseFraming => {
  const headerEnd = response.indexOf("\r\n\r\n");
  const lines =
    headerEnd === -1 ? [] : response.slice(0, headerEnd).split("\r\n");
  const status = reusableStatusLinePattern.exec(lines[0] ?? "")?.[1];
  const fields = lines.slice(1).map((line) => {
    const separator = line.indexOf(":");
    const name = line.slice(0, Math.max(separator, 0));
    const value = line.slice(separator + 1);
    return headerNamePattern.test(name) && !value.includes("\r")
      ? { name: name.toLowerCase(), value }
      : undefined;
  });
  if (status === undefined || fields.some((field) => field === undefined)) {
    return { reusable: false, emptyBody: false, canSignalClose: false };
  }

  const validFields = fields.filter(
    (field): field is { name: string; value: string } => field !== undefined,
  );
  const emptyBody = headerEnd + 4 === response.length;
  const closes = validFields.some(
    (field) =>
      field.name === "connection" && hasHeaderToken(field.value, "close"),
  );
  const transferEncoded = validFields.some(
    (field) => field.name === "transfer-encoding",
  );
  const contentLengths = validFields
    .filter((field) => field.name === "content-length")
    .map((field) => field.value.trim());

  let validFraming: boolean;
  if (status === "204") {
    validFraming = emptyBody && contentLengths.length === 0;
  } else if (status === "304") {
    validFraming =
      emptyBody &&
      contentLengths.length <= 1 &&
      contentLengths.every((value) => validContentLengthPattern.test(value));
  } else {
    const bodyBytes = encoder.encode(response.slice(headerEnd + 4)).length;
    validFraming =
      contentLengths.length === 1 &&
      validContentLengthPattern.test(contentLengths[0] ?? "") &&
      Number(contentLengths[0]) === bodyBytes;
  }

  return {
    reusable: !closes && !transferEncoded && validFraming,
    emptyBody,
    canSignalClose: !closes,
  };
};

const decoder = new TextDecoder();

export const addConnectionClose = (response: Uint8Array): Uint8Array => {
  const headerEnd = Buffer.from(
    response.buffer,
    response.byteOffset,
    response.byteLength,
  ).indexOf("\r\n\r\n");
  if (headerEnd === -1) {
    return response;
  }
  const [statusLine = "", ...headerLines] = decoder
    .decode(response.subarray(0, headerEnd))
    .split("\r\n");
  const seenTokens = new Set<string>(["keep-alive", "close"]);
  const connectionTokens: string[] = [];
  const otherHeaderLines: string[] = [];

  for (const line of headerLines) {
    if (!isHeaderLine(line, "connection")) {
      otherHeaderLines.push(line);
      continue;
    }
    for (const candidate of headerFieldValue(line).split(",")) {
      const token = candidate.trim();
      const lower = token.toLowerCase();
      if (token !== "" && !seenTokens.has(lower)) {
        seenTokens.add(lower);
        connectionTokens.push(token);
      }
    }
  }
  connectionTokens.push("close");

  const head = encoder.encode(
    [
      statusLine,
      ...otherHeaderLines,
      `Connection: ${connectionTokens.join(", ")}`,
    ].join("\r\n"),
  );
  const closing = new Uint8Array(
    head.byteLength + response.byteLength - headerEnd,
  );
  closing.set(head);
  closing.set(response.subarray(headerEnd), head.byteLength);
  return closing;
};
