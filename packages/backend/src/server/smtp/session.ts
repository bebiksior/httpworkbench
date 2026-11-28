import type { Log } from "shared";
import type { AddLogOutcome } from "../../storage";
import { createBoundedProtocolRateLimiter } from "../protocolRateLimit";
import {
  formatSmtpLogRaw,
  maxSmtpDataBytes,
  parsePathAddress,
  parseSizeParam,
  parseSmtpCommand,
  resolveRcptInstance,
  unstuffDataDot,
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

export type InboundMailboxMessage = {
  mailboxId: string;
  raw: string;
  mailFrom: string;
  rcptTo: string[];
  clientAddress: string;
  timestamp: number;
};

export type SmtpServerDependencies = {
  findRecipient: (id: string) => Promise<SmtpRecipientKind | undefined>;
  storeMailboxMessage: (message: InboundMailboxMessage) => Promise<void>;
  addLog: (log: Log) => Log | AddLogOutcome | Promise<Log | AddLogOutcome>;
  broadcastLog: (log: Log) => void;
  createId: () => string;
  now: () => number;
};

type SmtpLineResult = {
  replies: string[];
  close: boolean;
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
}): { handleLine: (line: string) => Promise<SmtpLineResult> } => {
  let inData = false;
  let ehloName: string | undefined;
  let mailFrom: string | undefined;
  let recipients: AcceptedRecipient[] = [];
  let dataChunks: string[] = [];
  let dataBytes = 0;
  let dataTruncated = false;
  let commandCount = 0;
  let mailTransactionCount = 0;

  const resetTransaction = (): void => {
    mailFrom = undefined;
    recipients = [];
    dataChunks = [];
    dataBytes = 0;
    dataTruncated = false;
  };

  const reply = (text: string, close = false): SmtpLineResult => {
    return { replies: [`${text}\r\n`], close };
  };

  const finalizeMessage = async (): Promise<string[]> => {
    const timestamp = deps.now();
    const message = dataChunks.join("");

    let mailboxDeferred = false;

    for (const recipient of recipients) {
      if (recipient.kind === "mailbox") {
        if (dataTruncated) {
          continue;
        }
        try {
          await deps.storeMailboxMessage({
            mailboxId: recipient.targetId,
            raw: message,
            mailFrom: mailFrom ?? "",
            rcptTo: recipient.addresses,
            clientAddress,
            timestamp,
          });
        } catch (error) {
          console.error("Failed to store mailbox message", error);
          mailboxDeferred = true;
        }
        continue;
      }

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
          rcptTo: recipient.addresses[0] ?? "",
          sizeBytes: dataBytes,
          truncated: dataTruncated,
          instancesDomain: config.instancesDomain,
          message,
        }),
      } satisfies Log;

      try {
        const pendingOutcome = deps.addLog(log);
        const outcome =
          pendingOutcome instanceof Promise
            ? await pendingOutcome
            : pendingOutcome;
        if (
          outcome === undefined ||
          !("tombstoned" in outcome) ||
          !outcome.tombstoned
        ) {
          deps.broadcastLog(log);
        }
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

  const handleDataLine = async (line: string): Promise<SmtpLineResult> => {
    if (line === ".") {
      const replies = await finalizeMessage();
      inData = false;
      resetTransaction();
      return { replies, close: false };
    }

    const content = unstuffDataDot(line);
    const lineBytes = Buffer.byteLength(content, "utf8") + 2;

    if (dataBytes + lineBytes > maxSmtpDataBytes) {
      dataTruncated = true;
    } else {
      dataChunks.push(`${content}\r\n`);
      dataBytes += lineBytes;
    }

    return { replies: [], close: false };
  };

  const handleCommandLine = async (line: string): Promise<SmtpLineResult> => {
    commandCount += 1;
    if (commandCount > maxSmtpCommandsPerConnection) {
      return reply("421 4.7.0 Too many commands, closing connection", true);
    }

    const { verb, rest } = parseSmtpCommand(line);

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

        const resolution = resolveRcptInstance(to, config.instancesDomain);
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
    handleLine: (line: string): Promise<SmtpLineResult> =>
      inData ? handleDataLine(line) : handleCommandLine(line),
  };
};
