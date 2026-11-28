import type { Socket } from "bun";
import { dnsConfig } from "../../config";
import { resolveInstanceName } from "../nameResolution";

const encoder = new TextEncoder();
const responseLineBreakPattern = /\r?\n/;
const responseHeaderSeparatorPattern = /\r?\n\r?\n/;

export const createResponse = (status: string, message: string) => {
  return encoder.encode(
    `HTTP/1.1 ${status}\r\nContent-Type: text/plain\r\n\r\n${message}`,
  );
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
): InstanceHostResult => {
  const resolution = resolveInstanceName(host, instancesDomain);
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
  return parseInstanceIdFromHost(host, dnsConfig.instancesDomain);
};

export const respond = <T>(socket: Socket<T>, raw: Uint8Array) => {
  socket.write(raw);
  socket.end();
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
