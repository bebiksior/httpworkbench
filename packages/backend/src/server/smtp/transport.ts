import { connect as connectTcp, isIP, type Socket } from "node:net";
import { StringDecoder } from "node:string_decoder";
import { connect as connectTls, type TLSSocket } from "node:tls";
import { SmtpConnectionError } from "./errors";
import { takeReply, type SmtpReply } from "./protocol";

export type SmtpTlsMode = "none" | "opportunistic" | "starttls" | "implicit";

const maxReplyBufferBytes = 64 * 1024;

const ignoreError = () => undefined;

const serverName = (host: string) => (isIP(host) === 0 ? host : undefined);

const waitForReady = (
  socket: Socket | TLSSocket,
  readyEvent: "connect" | "secureConnect",
  timeoutMs: number,
  describe: (reason: string) => string,
  timeoutMessage: string,
): Promise<void> =>
  new Promise((resolve, reject) => {
    const settle = (error?: SmtpConnectionError) => {
      clearTimeout(timer);
      socket.off(readyEvent, onReady);
      socket.off("error", onError);
      socket.off("close", onClose);
      if (error === undefined) {
        resolve();
        return;
      }
      socket.on("error", ignoreError);
      socket.destroy();
      reject(error);
    };
    const onReady = () => settle();
    const onError = (error: Error) =>
      settle(new SmtpConnectionError(describe(error.message)));
    const onClose = () =>
      settle(new SmtpConnectionError(describe("Connection closed")));
    const timer = setTimeout(
      () => settle(new SmtpConnectionError(timeoutMessage)),
      timeoutMs,
    );
    socket.once(readyEvent, onReady);
    socket.once("error", onError);
    socket.once("close", onClose);
  });

export const openSocket = async (options: {
  host: string;
  address?: string;
  port: number;
  tls: SmtpTlsMode;
  verifyCertificate: boolean;
  timeoutMs: number;
  deadlineMs: number;
}): Promise<Socket | TLSSocket> => {
  const target = options.address ?? options.host;
  const implicit = options.tls === "implicit";
  const socket = implicit
    ? connectTls({
        host: target,
        port: options.port,
        servername: serverName(options.host),
        rejectUnauthorized: options.verifyCertificate,
      })
    : connectTcp({ host: target, port: options.port });
  await waitForReady(
    socket,
    implicit ? "secureConnect" : "connect",
    Math.min(options.timeoutMs, options.deadlineMs),
    (reason) => reason,
    `Timed out connecting to ${target}`,
  );
  return socket;
};

export const createSmtpConnection = (
  initial: Socket | TLSSocket,
  timeoutMs: number,
) => {
  let socket = initial;
  let decoder = new StringDecoder("utf8");
  let buffer = "";
  let failure: Error | undefined;
  let pending:
    | { resolve: (reply: SmtpReply) => void; reject: (error: Error) => void }
    | undefined;

  const deliver = () => {
    if (pending === undefined) {
      return;
    }
    const taken = takeReply(buffer);
    if (taken === undefined) {
      return;
    }
    buffer = taken.rest;
    const current = pending;
    pending = undefined;
    current.resolve(taken.reply);
  };

  const fail = (error: Error) => {
    failure ??= error;
    const current = pending;
    pending = undefined;
    current?.reject(failure);
  };

  const onData = (chunk: Buffer) => {
    buffer += decoder.write(chunk);
    if (Buffer.byteLength(buffer, "utf8") > maxReplyBufferBytes) {
      fail(new SmtpConnectionError("Server reply is too long"));
      socket.destroy();
      return;
    }
    deliver();
  };
  const onError = (error: Error) =>
    fail(new SmtpConnectionError(error.message));
  const onClose = () => fail(new SmtpConnectionError("Connection closed"));
  const onTimeout = () => {
    fail(new SmtpConnectionError("Server timed out"));
    socket.destroy();
  };

  const attach = () => {
    socket.on("data", onData);
    socket.on("error", onError);
    socket.on("close", onClose);
    socket.on("timeout", onTimeout);
    socket.setTimeout(timeoutMs);
  };

  const detach = () => {
    socket.off("data", onData);
    socket.off("error", onError);
    socket.off("close", onClose);
    socket.off("timeout", onTimeout);
    socket.setTimeout(0);
  };

  attach();

  const read = (): Promise<SmtpReply> =>
    new Promise((resolve, reject) => {
      if (failure !== undefined) {
        reject(failure);
        return;
      }
      pending = { resolve, reject };
      deliver();
    });

  return {
    read,
    command: async (line: string): Promise<SmtpReply> => {
      socket.write(`${line}\r\n`);
      return read();
    },
    send: (data: string) => {
      socket.write(data);
    },
    upgrade: async (host: string, verifyCertificate: boolean) => {
      detach();
      const secure = connectTls({
        socket,
        servername: serverName(host),
        rejectUnauthorized: verifyCertificate,
      });
      await waitForReady(
        secure,
        "secureConnect",
        timeoutMs,
        (reason) => `TLS failed: ${reason}`,
        "TLS handshake timed out",
      );
      socket = secure;
      decoder = new StringDecoder("utf8");
      buffer = "";
      attach();
    },
    abort: (error: Error) => {
      fail(error);
      socket.destroy();
    },
    // A peer reset can still surface after the transaction is over.
    close: () => {
      detach();
      socket.on("error", ignoreError);
      socket.end();
      socket.destroy();
    },
  };
};
