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

export const adjustContentLength = (raw: string): string => {
  const separatorMatch = responseHeaderSeparatorPattern.exec(raw);
  if (separatorMatch?.index === undefined) {
    return raw;
  }

  const headerBlock = raw.slice(0, separatorMatch.index);
  const body = raw.slice(separatorMatch.index + separatorMatch[0].length);
  const contentLengthHeader = `Content-Length: ${encoder.encode(body).length}`;
  const headerLines = headerBlock.split(responseLineBreakPattern);

  const nextHeaderLines = headerLines.some((line) =>
    line.toLowerCase().startsWith("content-length:"),
  )
    ? headerLines.map((line) =>
        line.toLowerCase().startsWith("content-length:")
          ? contentLengthHeader
          : line,
      )
    : [...headerLines, contentLengthHeader];

  return `${nextHeaderLines.join("\r\n")}\r\n\r\n${body}`;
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

// Says whether a client reads exactly this response and nothing more, so the
// connection can carry another request. Expects adjustContentLength output.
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

  const emptyBody = headerEnd + 4 === response.length;
  const closes = fields.some(
    (field) =>
      field?.name === "connection" && hasHeaderToken(field.value, "close"),
  );
  const transferEncoded = fields.some(
    (field) => field?.name === "transfer-encoding",
  );
  const bodyless = status === "204" || status === "304";
  return {
    reusable: !closes && !transferEncoded && (!bodyless || emptyBody),
    emptyBody,
    canSignalClose: !closes,
  };
};

const connectionCloseLine = encoder.encode("\r\nConnection: close");

export const addConnectionClose = (response: Uint8Array): Uint8Array => {
  const headerEnd = Buffer.from(
    response.buffer,
    response.byteOffset,
    response.byteLength,
  ).indexOf("\r\n\r\n");
  const closing = new Uint8Array(
    response.byteLength + connectionCloseLine.byteLength,
  );
  closing.set(response.subarray(0, headerEnd));
  closing.set(connectionCloseLine, headerEnd);
  closing.set(
    response.subarray(headerEnd),
    headerEnd + connectionCloseLine.byteLength,
  );
  return closing;
};
