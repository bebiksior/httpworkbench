import type { Log } from "shared";
import { decodeRawMail } from "../../storage";
import { createBoundedProtocolRateLimiter } from "../rateLimit/boundedProtocol";
import { recordLog, type LogRecorder } from "../instances/recordLog";
import {
  formatSmtpLogRaw,
  maxSmtpDataBytes,
  parsePathAddress,
  parseSizeParam,
  parseSmtpCommand,
  resolveRcptInstance,
  unstuffDataDot,
  type SmtpLine,
  type SmtpRuntimeConfig,
} from "./utils";

const maxSmtpRecipients = 10;
const maxSmtpCommandsPerConnection = 100;
const maxSmtpMailTransactionsPerConnection = 25;
const smtpLogWindowMs = 60_000;
const maxSmtpLogsPerWindow = 120;
const maxSmtpLogRateLimitEntries = 10_000;

const smtpLogRateLimit = createBoundedProtocolRateLimiter({
  maxRequests: maxSmtpLogsPerWindow,
  windowMs: smtpLogWindowMs,
  maxEntries: maxSmtpLogRateLimitEntries,
});

type SmtpRecipientKind = "instance" | "mailbox";

export type InboundMailDelivery = {
  mailboxes: Array<{ mailboxId: string; rcptTo: string[] }>;
  raw: Uint8Array;
  mailFrom: string;
  clientAddress: string;
  timestamp: number;
};

export type SmtpServerDependencies = {
  findRecipient: (id: string) => Promise<SmtpRecipientKind | undefined>;
  storeMailboxDelivery: (delivery: InboundMailDelivery) => Promise<void>;
  createId: () => string;
  now: () => number;
} & LogRecorder;

type SmtpLineResult = {
  replies: string[];
  close: boolean;
};

export type SmtpSession = {
  handleLine: (line: SmtpLine) => Promise<SmtpLineResult>;
};

type AcceptedRecipient = {
  addresses: string[];
  targetId: string;
  kind: SmtpRecipientKind;
};

const shouldPersistSmtpLog = (params: {
  instanceId: string;
  clientAddress: string;
  now: number;
}): boolean => {
  const key = `${params.instanceId}:${params.clientAddress}`;
  return smtpLogRateLimit.check(key, params.now);
};

const crlf = Buffer.from("\r\n");
const lf = Buffer.from("\n");
const dataBlockSize = 64 * 1024;

const buildEhloReplies = (config: SmtpRuntimeConfig): string[] => {
  return [
    `250-${config.instancesDomain} greets you\r\n`,
    `250-SIZE ${maxSmtpDataBytes}\r\n`,
    `250-8BITMIME\r\n`,
    `250 SMTPUTF8\r\n`,
  ];
};

export const createSmtpSession = ({
  clientAddress,
  config,
  deps,
}: {
  clientAddress: string;
  config: SmtpRuntimeConfig;
  deps: SmtpServerDependencies;
}): SmtpSession => {
  let inData = false;
  let previousLineEndedWithCrlf = false;
  let ehloName: string | undefined;
  let mailFrom: string | undefined;
  let recipients: AcceptedRecipient[] = [];
  let dataBlocks: Buffer[] = [];
  let currentBlock: Buffer | undefined;
  let currentBlockOffset = 0;
  let dataBytes = 0;
  let dataTruncated = false;
  let commandCount = 0;
  let mailTransactionCount = 0;

  const clearDataBuffer = (): void => {
    dataBlocks = [];
    currentBlock = undefined;
    currentBlockOffset = 0;
  };

  const appendDataBytes = (chunk: Buffer): void => {
    let sourceOffset = 0;
    while (sourceOffset < chunk.length) {
      if (currentBlock === undefined || currentBlockOffset === dataBlockSize) {
        if (currentBlock !== undefined) {
          dataBlocks.push(currentBlock);
        }
        currentBlock = Buffer.allocUnsafe(dataBlockSize);
        currentBlockOffset = 0;
      }
      const writable = Math.min(
        dataBlockSize - currentBlockOffset,
        chunk.length - sourceOffset,
      );
      chunk.copy(
        currentBlock,
        currentBlockOffset,
        sourceOffset,
        sourceOffset + writable,
      );
      currentBlockOffset += writable;
      sourceOffset += writable;
    }
  };

  const readBufferedData = (): Buffer => {
    const tail =
      currentBlock === undefined || currentBlockOffset === 0
        ? []
        : [currentBlock.subarray(0, currentBlockOffset)];
    return Buffer.concat([...dataBlocks, ...tail], dataBytes);
  };

  const resetTransaction = (): void => {
    mailFrom = undefined;
    recipients = [];
    clearDataBuffer();
    dataBytes = 0;
    dataTruncated = false;
  };

  const reply = (text: string, close = false): SmtpLineResult => {
    return { replies: [`${text}\r\n`], close };
  };

  const finalizeMessage = async (): Promise<string[]> => {
    const timestamp = deps.now();
    const message = readBufferedData();

    const mailboxes = recipients
      .filter((recipient) => recipient.kind === "mailbox")
      .map((recipient) => ({
        mailboxId: recipient.targetId,
        rcptTo: recipient.addresses,
      }));
    let mailboxDeferred = false;
    if (!dataTruncated && mailboxes.length > 0) {
      try {
        await deps.storeMailboxDelivery({
          mailboxes,
          raw: message,
          mailFrom: mailFrom ?? "",
          clientAddress,
          timestamp,
        });
      } catch (error) {
        console.error("Failed to store mailbox message", error);
        mailboxDeferred = true;
      }
    }

    // A deferred transaction is retried in full, so logging it now would log
    // it again for every retry.
    const instanceRecipients = mailboxDeferred
      ? []
      : recipients.filter((recipient) => recipient.kind === "instance");
    const decodedLogMessage =
      instanceRecipients.length === 0 ? undefined : decodeRawMail(message);

    for (const recipient of instanceRecipients) {
      if (
        !shouldPersistSmtpLog({
          instanceId: recipient.targetId,
          clientAddress,
          now: timestamp,
        })
      ) {
        continue;
      }

      const log = {
        id: deps.createId(),
        instanceId: recipient.targetId,
        type: "smtp",
        timestamp,
        address: clientAddress,
        addressVerified: true,
        raw: formatSmtpLogRaw({
          clientAddress,
          ehloName,
          mailFrom: mailFrom ?? "",
          rcptTo: recipient.addresses,
          sizeBytes: dataBytes,
          truncated: dataTruncated,
          instancesDomain: config.instancesDomain,
          message: decodedLogMessage?.raw ?? "",
          rawEncoding: decodedLogMessage?.rawEncoding,
        }),
      } satisfies Log;

      try {
        await recordLog(deps, log);
      } catch (error) {
        console.error("Failed to persist SMTP log", error);
      }
    }

    if (dataTruncated) {
      return ["552 5.3.4 Message size exceeds fixed limit\r\n"];
    }
    return mailboxDeferred
      ? ["451 4.3.0 Mailbox temporarily unavailable, try again later\r\n"]
      : ["250 2.0.0 OK: queued\r\n"];
  };

  // Only <CRLF>.<CRLF> ends DATA. Accepting a bare LF or CR around the dot
  // lets a sender smuggle a second message past a stricter relay.
  const handleDataLine = async (line: SmtpLine): Promise<SmtpLineResult> => {
    const startsSmtpLine = previousLineEndedWithCrlf;
    const endsData =
      line.crlf &&
      startsSmtpLine &&
      line.bytes.length === 1 &&
      line.bytes[0] === 0x2e;
    previousLineEndedWithCrlf = line.crlf;

    if (endsData) {
      const replies = await finalizeMessage();
      inData = false;
      resetTransaction();
      return { replies, close: false };
    }

    if (dataTruncated) {
      return { replies: [], close: false };
    }

    const content = startsSmtpLine ? unstuffDataDot(line.bytes) : line.bytes;
    const ending = line.crlf ? crlf : lf;
    const lineBytes = content.length + ending.length;

    if (dataBytes + lineBytes > maxSmtpDataBytes) {
      dataTruncated = true;
      if (recipients.every((recipient) => recipient.kind === "mailbox")) {
        clearDataBuffer();
        dataBytes = 0;
      }
    } else {
      appendDataBytes(content);
      appendDataBytes(ending);
      dataBytes += lineBytes;
    }

    return { replies: [], close: false };
  };

  const handleCommandLine = async (line: SmtpLine): Promise<SmtpLineResult> => {
    commandCount += 1;
    if (commandCount > maxSmtpCommandsPerConnection) {
      return reply("421 4.7.0 Too many commands, closing connection", true);
    }

    const { verb, rest } = parseSmtpCommand(line.bytes.toString("utf8"));

    switch (verb) {
      case "EHLO": {
        ehloName = rest.trim();
        resetTransaction();
        return { replies: buildEhloReplies(config), close: false };
      }
      case "HELO": {
        ehloName = rest.trim();
        resetTransaction();
        return reply(`250 ${config.instancesDomain}`);
      }
      case "MAIL": {
        if (ehloName === undefined) {
          return reply("503 5.5.1 Send EHLO/HELO first");
        }

        const from = parsePathAddress(rest, "FROM");
        if (from === undefined) {
          return reply("501 5.5.4 Syntax: MAIL FROM:<address>");
        }

        const declaredSize = parseSizeParam(rest);
        if (declaredSize !== undefined && declaredSize > maxSmtpDataBytes) {
          return reply("552 5.3.4 Message size exceeds fixed limit");
        }

        if (mailTransactionCount >= maxSmtpMailTransactionsPerConnection) {
          return reply(
            "421 4.7.0 Too many transactions, closing connection",
            true,
          );
        }

        mailTransactionCount += 1;
        resetTransaction();
        mailFrom = from;
        return reply("250 2.1.0 OK");
      }
      case "RCPT": {
        if (mailFrom === undefined) {
          return reply("503 5.5.1 Send MAIL FROM first");
        }

        const recipientCount = recipients.reduce(
          (total, recipient) => total + recipient.addresses.length,
          0,
        );
        if (recipientCount >= maxSmtpRecipients) {
          return reply("452 4.5.3 Too many recipients");
        }

        const to = parsePathAddress(rest, "TO");
        if (to === undefined) {
          return reply("501 5.5.4 Syntax: RCPT TO:<address>");
        }

        const resolution = resolveRcptInstance(
          to,
          config.instancesDomain,
          config.instancesDomainAliases,
        );
        if (resolution.kind === "out_of_zone") {
          return reply("550 5.7.1 Relaying denied");
        }

        if (resolution.kind !== "instance") {
          return reply("550 5.1.1 No such instance");
        }

        const kind = await deps.findRecipient(resolution.instanceId);
        if (kind === undefined) {
          return reply("550 5.1.1 No such instance");
        }

        const existing = recipients.find(
          (entry) => entry.targetId === resolution.instanceId,
        );
        if (existing === undefined) {
          if (
            kind === "mailbox" &&
            !shouldPersistSmtpLog({
              instanceId: resolution.instanceId,
              clientAddress,
              now: deps.now(),
            })
          ) {
            return reply(
              "451 4.7.1 Too much mail for this mailbox, try again later",
            );
          }
          recipients.push({
            addresses: [to],
            targetId: resolution.instanceId,
            kind,
          });
        } else if (!existing.addresses.includes(to)) {
          existing.addresses.push(to);
        }

        return reply("250 2.1.5 OK");
      }
      case "DATA": {
        if (mailFrom === undefined) {
          return reply("503 5.5.1 Send MAIL FROM first");
        }

        if (recipients.length === 0) {
          return reply("554 5.5.1 No valid recipients");
        }

        inData = true;
        previousLineEndedWithCrlf = line.crlf;
        return reply("354 End data with <CR><LF>.<CR><LF>");
      }
      case "RSET": {
        resetTransaction();
        return reply("250 2.0.0 OK");
      }
      case "NOOP": {
        return reply("250 2.0.0 OK");
      }
      case "VRFY": {
        return reply("252 2.1.5 Cannot VRFY user");
      }
      case "QUIT": {
        return reply(
          `221 2.0.0 ${config.instancesDomain} closing connection`,
          true,
        );
      }
      default: {
        return reply("500 5.5.2 Command unrecognized");
      }
    }
  };

  return {
    handleLine: (line) =>
      inData ? handleDataLine(line) : handleCommandLine(line),
  };
};
