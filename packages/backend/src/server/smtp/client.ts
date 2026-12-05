import {
  SmtpConnectionError,
  SmtpTransientError,
  SmtpUnknownOutcomeError,
  type SmtpDeliveryResult,
  type SmtpRecipientFailure,
} from "./errors";
import {
  authMechanisms,
  capabilities,
  dotStuff,
  formatReply,
  hasCapability,
  isTransientReply,
  requiredMailExtensions,
  type SmtpReply,
} from "./protocol";
import {
  createSmtpConnection,
  openSocket,
  type SmtpTlsMode,
} from "./transport";

export type SmtpClientOptions = {
  host: string;
  address?: string;
  port: number;
  tls: SmtpTlsMode;
  verifyCertificate: boolean;
  auth?: { user: string; pass: string };
  heloName: string;
  timeoutMs: number;
  deadlineMs: number;
};

export type SmtpEnvelope = {
  from: string;
  to: string[];
  data: string;
};

const requireReply = (reply: SmtpReply, codes: number[], step: string) => {
  if (codes.includes(reply.code)) {
    return;
  }
  const message = `${step} failed: ${formatReply(reply)}`;
  throw isTransientReply(reply)
    ? new SmtpTransientError(message)
    : new Error(message);
};

// Some servers echo the rejected line, which here is the base64 credentials.
const requireAuthReply = (reply: SmtpReply, code: number) => {
  if (reply.code !== code) {
    throw new Error(`AUTH failed with code ${reply.code}`);
  }
};

export const sendSmtp = async (
  options: SmtpClientOptions,
  envelope: SmtpEnvelope,
): Promise<SmtpDeliveryResult> => {
  const startedAt = Date.now();
  const session = createSmtpConnection(
    await openSocket(options),
    options.timeoutMs,
  );
  const deadline = setTimeout(
    () => session.abort(new SmtpConnectionError("Delivery timed out")),
    options.deadlineMs - (Date.now() - startedAt),
  );
  try {
    const greeting = await session.read();
    if (greeting.code !== 220) {
      throw new SmtpConnectionError(
        `Greeting failed: ${formatReply(greeting)}`,
      );
    }

    let ehlo = await session.command(`EHLO ${options.heloName}`);
    if (ehlo.code !== 250) {
      requireReply(
        await session.command(`HELO ${options.heloName}`),
        [250],
        "HELO",
      );
      ehlo = { code: 250, lines: [] };
    }

    let caps = capabilities(ehlo);
    const canStartTls = caps.has("STARTTLS");
    if (options.tls === "starttls" && !canStartTls) {
      throw new SmtpConnectionError("Server does not offer STARTTLS");
    }
    if (
      canStartTls &&
      (options.tls === "starttls" || options.tls === "opportunistic")
    ) {
      requireReply(await session.command("STARTTLS"), [220], "STARTTLS");
      await session.upgrade(options.host, options.verifyCertificate);
      const secureEhlo = await session.command(`EHLO ${options.heloName}`);
      requireReply(secureEhlo, [250], "EHLO");
      caps = capabilities(secureEhlo);
    }

    if (options.auth !== undefined) {
      const { user, pass } = options.auth;
      if (authMechanisms(caps).includes("PLAIN")) {
        const token = Buffer.from(`\0${user}\0${pass}`).toString("base64");
        requireAuthReply(await session.command(`AUTH PLAIN ${token}`), 235);
      } else {
        requireAuthReply(await session.command("AUTH LOGIN"), 334);
        requireAuthReply(
          await session.command(Buffer.from(user).toString("base64")),
          334,
        );
        requireAuthReply(
          await session.command(Buffer.from(pass).toString("base64")),
          235,
        );
      }
    }

    const extensions = requiredMailExtensions(envelope);
    if (extensions.smtputf8 && !hasCapability(caps, "SMTPUTF8")) {
      throw new Error("Server does not support SMTPUTF8");
    }
    if (extensions.eightBitMime && !hasCapability(caps, "8BITMIME")) {
      throw new Error("Server does not support 8BITMIME");
    }
    const mailFromParams = [
      ...(extensions.eightBitMime ? ["BODY=8BITMIME"] : []),
      ...(extensions.smtputf8 ? ["SMTPUTF8"] : []),
    ];
    const mailFromCommand =
      mailFromParams.length === 0
        ? `MAIL FROM:<${envelope.from}>`
        : `MAIL FROM:<${envelope.from}> ${mailFromParams.join(" ")}`;

    requireReply(await session.command(mailFromCommand), [250], "MAIL FROM");

    const accepted: string[] = [];
    const rejected: SmtpRecipientFailure[] = [];
    const deferred: SmtpRecipientFailure[] = [];
    for (const address of envelope.to) {
      const reply = await session.command(`RCPT TO:<${address}>`);
      if (reply.code === 250 || reply.code === 251) {
        accepted.push(address);
      } else if (isTransientReply(reply)) {
        deferred.push({ address, error: formatReply(reply) });
      } else {
        rejected.push({ address, error: formatReply(reply) });
      }
    }

    if (accepted.length === 0) {
      await session.command("QUIT").catch(() => undefined);
      if (deferred.length > 0) {
        throw new SmtpTransientError(
          deferred.map(({ error }) => error).join("; "),
          { accepted: [], rejected, deferred },
        );
      }
      return { accepted, rejected };
    }

    const dataStart = await session.command("DATA");
    if (dataStart.code !== 354) {
      const error = `DATA failed: ${formatReply(dataStart)}`;
      if (isTransientReply(dataStart)) {
        throw new SmtpTransientError(error, {
          accepted: [],
          rejected,
          deferred: [
            ...deferred,
            ...accepted.map((address) => ({ address, error })),
          ],
        });
      }
      if (deferred.length > 0) {
        throw new SmtpTransientError(
          deferred.map(({ error: reason }) => reason).join("; "),
          {
            accepted: [],
            rejected: [
              ...rejected,
              ...accepted.map((address) => ({ address, error })),
            ],
            deferred,
          },
        );
      }
      return {
        accepted: [],
        rejected: [
          ...rejected,
          ...accepted.map((address) => ({ address, error })),
        ],
      };
    }

    session.send(`${dotStuff(envelope.data)}.\r\n`);
    const dataReply = await session.read().catch((error: unknown) => {
      const reason = error instanceof Error ? error.message : "No reply";
      throw new SmtpUnknownOutcomeError(
        `${reason} after the message was sent; it may still be delivered`,
        [...rejected, ...deferred],
        accepted,
      );
    });
    if (dataReply.code !== 250) {
      const error = formatReply(dataReply);
      if (isTransientReply(dataReply)) {
        throw new SmtpTransientError(error, {
          accepted: [],
          rejected,
          deferred: [
            ...deferred,
            ...accepted.map((address) => ({ address, error })),
          ],
        });
      }
      const nextRejected = [
        ...rejected,
        ...accepted.map((address) => ({ address, error })),
      ];
      if (deferred.length > 0) {
        throw new SmtpTransientError(
          deferred.map(({ error: reason }) => reason).join("; "),
          { accepted: [], rejected: nextRejected, deferred },
        );
      }
      return { accepted: [], rejected: nextRejected };
    }

    await session.command("QUIT").catch(() => undefined);
    return deferred.length > 0
      ? { accepted, rejected, deferred }
      : { accepted, rejected };
  } finally {
    clearTimeout(deadline);
    session.close();
  }
};
