import { createServer, type Server as TcpServer, type Socket } from "node:net";
import { smtpConfig, type SmtpConfig } from "../../config";
import { createSmtpSession, type SmtpServerDependencies } from "./session";
import {
  maxSmtpDataBytes,
  takeSmtpLine,
  type SmtpRuntimeConfig,
} from "./utils";

const smtpIdleTimeoutMs = 30_000;
const smtpCloseGraceMs = 5_000;
const maxSmtpBufferedBytes = maxSmtpDataBytes + 64 * 1024;
export const maxSmtpConnectionsPerClient = 20;

type RunningSmtpServer = {
  port: number;
  stop: () => Promise<void>;
};

const toRuntimeSmtpConfig = (config: SmtpConfig): SmtpRuntimeConfig => {
  if (!config.smtpEnabled) {
    throw new Error("SMTP is not enabled");
  }

  if (config.instancesDomain === "") {
    throw new Error("Instances domain is not configured");
  }

  if (config.smtpPort === undefined) {
    throw new Error("SMTP port is not configured");
  }

  return {
    instancesDomain: config.instancesDomain,
    instancesDomainAliases: config.instancesDomainAliases,
    smtpPort: config.smtpPort,
  };
};

const createSmtpTcpServer = (
  config: SmtpRuntimeConfig,
  deps: SmtpServerDependencies,
): TcpServer => {
  const openConnections = new Map<string, number>();

  return createServer((socket: Socket) => {
    const clientAddress = socket.remoteAddress ?? "";
    const open = openConnections.get(clientAddress) ?? 0;
    if (open >= maxSmtpConnectionsPerClient) {
      socket.end("421 4.7.0 Too many connections from your address\r\n");
      return;
    }
    openConnections.set(clientAddress, open + 1);
    socket.once("close", () => {
      const remaining = (openConnections.get(clientAddress) ?? 1) - 1;
      if (remaining > 0) {
        openConnections.set(clientAddress, remaining);
      } else {
        openConnections.delete(clientAddress);
      }
    });

    const session = createSmtpSession({ clientAddress, config, deps });

    let pending: Buffer = Buffer.alloc(0);
    let processing = false;
    let closed = false;

    const closeWith = (reply: string): void => {
      if (closed) {
        return;
      }
      closed = true;
      pending = Buffer.alloc(0);
      socket.end(reply);
      setTimeout(() => socket.destroy(), smtpCloseGraceMs).unref();
    };

    socket.setTimeout(smtpIdleTimeoutMs);
    socket.on("timeout", () => {
      closeWith("421 4.4.2 Idle timeout, closing connection\r\n");
    });
    socket.on("close", () => {
      closed = true;
    });

    socket.write(`220 ${config.instancesDomain} HTTP Workbench SMTP\r\n`);

    const flush = async (): Promise<void> => {
      if (processing) {
        return;
      }

      processing = true;

      try {
        while (!closed) {
          const next = takeSmtpLine(pending);
          if (next === undefined) {
            break;
          }
          pending = next.rest;

          const result = await session.handleLine(next.line);
          if (closed) {
            return;
          }

          if (result.close) {
            closeWith(result.replies.join(""));
            return;
          }

          for (const replyLine of result.replies) {
            socket.write(replyLine);
          }
        }
      } finally {
        processing = false;
      }
    };

    socket.on("data", (chunk: Buffer) => {
      if (closed) {
        return;
      }

      if (pending.length + chunk.length > maxSmtpBufferedBytes) {
        closeWith("500 5.5.2 Line too long, closing connection\r\n");
        return;
      }

      pending = Buffer.concat([pending, chunk]);
      flush().catch((error) => {
        console.error("Failed to process SMTP request", error);
        closeWith("421 4.3.0 Internal error, closing connection\r\n");
      });
    });

    socket.on("error", (error) => {
      closed = true;
      console.error("SMTP socket error", error);
    });
  });
};

const waitForListening = async (
  server: TcpServer,
  port: number,
): Promise<void> => {
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
    server.listen(port, "0.0.0.0");
  });
};

const closeServer = async (server: TcpServer): Promise<void> => {
  await new Promise<void>((resolve, reject) => {
    server.close((error?: Error) => {
      if (error !== undefined) {
        reject(error);
        return;
      }
      resolve();
    });
  });
};

const getBoundPort = (server: TcpServer): number => {
  const addressInfo = server.address();
  if (addressInfo === null || typeof addressInfo === "string") {
    throw new Error("Failed to determine bound SMTP port");
  }

  return addressInfo.port;
};

export const createSmtpServer = async ({
  config = smtpConfig,
  deps,
}: {
  config?: SmtpConfig;
  deps: SmtpServerDependencies;
}): Promise<RunningSmtpServer> => {
  const runtimeConfig = toRuntimeSmtpConfig(config);
  const tcpServer = createSmtpTcpServer(runtimeConfig, deps);

  await waitForListening(tcpServer, runtimeConfig.smtpPort);

  const port = getBoundPort(tcpServer);

  console.log(
    `SMTP server running on port ${port} for ${runtimeConfig.instancesDomain}`,
  );

  return {
    port,
    stop: async (): Promise<void> => {
      await closeServer(tcpServer);
    },
  };
};
