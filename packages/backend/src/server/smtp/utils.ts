import { MAIL_SIZE_LIMIT_BYTES } from "shared";
import {
  normalizeHostname,
  resolveInstanceNameInZones,
  type InstanceNameResolution,
} from "../nameResolution";

export const maxSmtpDataBytes = MAIL_SIZE_LIMIT_BYTES;

export type SmtpRuntimeConfig = {
  instancesDomain: string;
  instancesDomainAliases?: readonly string[];
  smtpPort: number;
};

export const parseSmtpCommand = (
  line: string,
): { verb: string; rest: string } => {
  const spaceIndex = line.indexOf(" ");
  if (spaceIndex === -1) {
    return { verb: line.toUpperCase(), rest: "" };
  }

  return {
    verb: line.slice(0, spaceIndex).toUpperCase(),
    rest: line.slice(spaceIndex + 1),
  };
};

export type SmtpLine = {
  bytes: Buffer;
  crlf: boolean;
};

export const takeSmtpLine = (
  pending: Buffer,
): { line: SmtpLine; rest: Buffer } | undefined => {
  const newlineIndex = pending.indexOf(0x0a);
  if (newlineIndex === -1) {
    return undefined;
  }

  const crlf = newlineIndex > 0 && pending[newlineIndex - 1] === 0x0d;
  return {
    line: {
      bytes: pending.subarray(0, crlf ? newlineIndex - 1 : newlineIndex),
      crlf,
    },
    rest: pending.subarray(newlineIndex + 1),
  };
};

export const unstuffDataDot = (line: Buffer): Buffer => {
  return line.length > 1 && line[0] === 0x2e ? line.subarray(1) : line;
};

export const parsePathAddress = (
  rest: string,
  keyword: "FROM" | "TO",
): string | undefined => {
  const prefix = `${keyword}:`;
  if (!rest.toUpperCase().startsWith(prefix)) {
    return undefined;
  }

  const afterColon = rest.slice(prefix.length).trimStart();
  const angle = afterColon.match(/^<([^>]*)>/);
  if (angle !== null) {
    return angle[1] ?? "";
  }

  const bare = afterColon.split(/\s/)[0];
  return bare ?? "";
};

export const parseSizeParam = (rest: string): number | undefined => {
  const match = rest.match(/\bSIZE=(\d+)/i);
  if (match === null) {
    return undefined;
  }

  const value = Number.parseInt(match[1] ?? "", 10);
  return Number.isNaN(value) ? undefined : value;
};

export const resolveRcptInstance = (
  address: string,
  instancesDomain: string,
  aliases: readonly string[] = [],
): InstanceNameResolution => {
  const at = address.lastIndexOf("@");
  if (at === -1) {
    return { kind: "out_of_zone" };
  }

  const host = address.slice(at + 1);
  if (host === "") {
    return { kind: "out_of_zone" };
  }

  return resolveInstanceNameInZones(host, instancesDomain, aliases);
};

export const formatSmtpLogRaw = (params: {
  clientAddress: string;
  ehloName: string | undefined;
  mailFrom: string;
  rcptTo: readonly string[];
  sizeBytes: number;
  truncated: boolean;
  instancesDomain: string;
  message: string;
  rawEncoding?: "utf8" | "latin1";
}): string => {
  const envelope = [
    `CLIENT: ${params.clientAddress}`,
    `EHLO: ${params.ehloName ?? ""}`,
    `MAIL FROM: <${params.mailFrom}>`,
    ...params.rcptTo.map((address) => `RCPT TO: <${address}>`),
    `SIZE: ${params.sizeBytes} bytes`,
    `ZONE: ${normalizeHostname(params.instancesDomain)}`,
    ...(params.rawEncoding === "latin1" ? ["ENCODING: latin1"] : []),
  ].join("\n");

  const message = params.truncated
    ? `${params.message}\n[truncated: message exceeded ${maxSmtpDataBytes} bytes]`
    : params.message;

  return `${envelope}\n\n${message}`;
};
