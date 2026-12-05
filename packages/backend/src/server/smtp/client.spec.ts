import { describe, expect, test } from "bun:test";
import { createServer, Socket, type Server } from "node:net";
import { sendSmtp, type SmtpClientOptions } from "./client";
import {
  SmtpConnectionError,
  SmtpTransientError,
  SmtpUnknownOutcomeError,
} from "./errors";
import { dotStuff } from "./protocol";
import { createSmtpServer } from "./server";
import { createSmtpConnection } from "./transport";
import type { InboundMailDelivery } from "./session";

describe("dotStuff", () => {
  test("escapes leading dots and normalizes line endings", () => {
    expect(dotStuff(".hidden\n..two\nplain")).toBe(
      "..hidden\r\n...two\r\nplain\r\n",
    );
  });

  test("turns bare carriage returns into line breaks so data cannot end early", () => {
    expect(dotStuff("a\r.\rMAIL FROM:<x@y>\n.\r\nb")).toBe(
      "a\r\n..\r\nMAIL FROM:<x@y>\r\n..\r\nb\r\n",
    );
  });
});

describe("sendSmtp", () => {
  test("delivers a message to the built-in SMTP server", async () => {
    const stored: InboundMailDelivery[] = [];
    const server = await createSmtpServer({
      config: {
        smtpEnabled: true,
        instancesDomain: "instances.example.com",
        smtpPort: 0,
      },
      deps: {
        findRecipient: async (id) => (id === "mbx" ? "mailbox" : undefined),
        storeMailboxDelivery: async (delivery) => {
          stored.push(delivery);
        },
        addLog: (log) => log,
        broadcastLog: () => undefined,
        createId: () => "id",
        now: () => 1,
      },
    });

    try {
      const result = await sendSmtp(
        {
          host: "127.0.0.1",
          port: server.port,
          tls: "opportunistic",
          verifyCertificate: false,
          heloName: "client.test",
          timeoutMs: 2000,
          deadlineMs: 5000,
        },
        {
          from: "me@example.org",
          to: [
            "hi@mbx.instances.example.com",
            "nobody@zzz.instances.example.com",
          ],
          data: "Subject: Test\r\n\r\n.starts with a dot\r\n",
        },
      );

      expect(result.accepted).toEqual(["hi@mbx.instances.example.com"]);
      expect(result.rejected).toEqual([
        {
          address: "nobody@zzz.instances.example.com",
          error: "550 5.1.1 No such instance",
        },
      ]);
      expect(stored).toHaveLength(1);
      expect(Buffer.from(stored[0]?.raw ?? []).toString("utf8")).toBe(
        "Subject: Test\r\n\r\n.starts with a dot\r\n",
      );
      expect(stored[0]?.mailFrom).toBe("me@example.org");
    } finally {
      await server.stop();
    }
  });

  test("does not echo relay credentials from a rejected AUTH reply", async () => {
    const server = createServer((socket) => {
      socket.write("220 echo.test\r\n");
      socket.on("data", (chunk) => {
        const line = chunk.toString().trim();
        if (line.startsWith("EHLO")) {
          socket.write("250-echo.test\r\n250 AUTH LOGIN\r\n");
        } else if (line === "AUTH LOGIN") {
          socket.write("334 VXNlcm5hbWU6\r\n");
        } else {
          socket.write(`500 5.5.1 Unrecognized command ${line}\r\n`);
        }
      });
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const address = server.address();
    const port =
      typeof address === "object" && address !== null ? address.port : 0;

    try {
      const error = await sendSmtp(
        {
          host: "127.0.0.1",
          port,
          tls: "none",
          verifyCertificate: false,
          auth: { user: "relay-user", pass: "relay-pass" },
          heloName: "client.test",
          timeoutMs: 2000,
          deadlineMs: 5000,
        },
        { from: "a@b.c", to: ["x@y.z"], data: "x" },
      ).catch((caught: unknown) => caught);
      expect((error as Error).message).toBe("AUTH failed with code 500");
    } finally {
      server.close();
    }
  });

  test("times out a stalled STARTTLS handshake", async () => {
    const server = createServer((socket) => {
      socket.write("220 stall.test\r\n");
      socket.on("data", (chunk) => {
        const line = chunk.toString();
        if (line.startsWith("EHLO")) {
          socket.write("250-stall.test\r\n250 STARTTLS\r\n");
        } else if (line.startsWith("STARTTLS")) {
          socket.write("220 Go ahead\r\n");
        }
      });
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const address = server.address();
    const port =
      typeof address === "object" && address !== null ? address.port : 0;

    try {
      const attempt = sendSmtp(
        {
          host: "127.0.0.1",
          port,
          tls: "starttls",
          verifyCertificate: false,
          heloName: "client.test",
          timeoutMs: 200,
          deadlineMs: 5000,
        },
        { from: "a@b.c", to: ["x@y.z"], data: "x" },
      );
      const error = await attempt.catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(SmtpConnectionError);
      expect((error as Error).message).toBe("TLS handshake timed out");
    } finally {
      server.close();
    }
  });

  test("gives up once the overall deadline passes", async () => {
    const server = createServer((socket) => {
      socket.write("220 slow.test\r\n");
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const address = server.address();
    const port =
      typeof address === "object" && address !== null ? address.port : 0;

    try {
      const error = await sendSmtp(
        {
          host: "127.0.0.1",
          port,
          tls: "none",
          verifyCertificate: false,
          heloName: "client.test",
          timeoutMs: 5000,
          deadlineMs: 150,
        },
        { from: "a@b.c", to: ["x@y.z"], data: "x" },
      ).catch((caught: unknown) => caught);
      expect((error as Error).message).toBe("Delivery timed out");
    } finally {
      server.close();
    }
  });

  test("counts a stalled implicit TLS connection against the deadline", async () => {
    const server = createServer(() => undefined);
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const address = server.address();
    const port =
      typeof address === "object" && address !== null ? address.port : 0;

    try {
      const startedAt = Date.now();
      const error = await sendSmtp(
        {
          host: "127.0.0.1",
          port,
          tls: "implicit",
          verifyCertificate: false,
          heloName: "client.test",
          timeoutMs: 5000,
          deadlineMs: 100,
        },
        { from: "a@b.c", to: ["x@y.z"], data: "x" },
      ).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(SmtpConnectionError);
      expect(Date.now() - startedAt).toBeLessThan(1000);
    } finally {
      server.close();
    }
  });

  test("reports an unknown outcome only for recipients accepted before the connection drops after the data", async () => {
    let receivedData = "";
    const server = createServer((socket) => {
      let inData = false;
      socket.write("220 drop.test\r\n");
      socket.on("data", (chunk) => {
        const text = chunk.toString();
        if (inData) {
          receivedData += text;
          if (receivedData.endsWith("\r\n.\r\n")) {
            socket.destroy();
          }
          return;
        }
        if (text.startsWith("EHLO")) {
          socket.write("250 drop.test\r\n");
        } else if (text.startsWith("RCPT TO:<gone@y.z>")) {
          socket.write("550 5.1.1 No such user\r\n");
        } else if (text.startsWith("DATA")) {
          inData = true;
          socket.write("354 Go ahead\r\n");
        } else {
          socket.write("250 OK\r\n");
        }
      });
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const address = server.address();
    const port =
      typeof address === "object" && address !== null ? address.port : 0;

    try {
      const error = await sendSmtp(
        {
          host: "127.0.0.1",
          port,
          tls: "none",
          verifyCertificate: false,
          heloName: "client.test",
          timeoutMs: 2000,
          deadlineMs: 5000,
        },
        { from: "a@b.c", to: ["x@y.z", "gone@y.z"], data: "hello" },
      ).catch((caught: unknown) => caught);

      expect(receivedData).toBe("hello\r\n.\r\n");
      expect(error).toBeInstanceOf(SmtpUnknownOutcomeError);
      expect(error).not.toBeInstanceOf(SmtpConnectionError);
      expect(error).toMatchObject({
        message:
          "Connection closed after the message was sent; it may still be delivered",
        rejected: [{ address: "gone@y.z", error: "550 5.1.1 No such user" }],
        unconfirmed: ["x@y.z"],
      });
    } finally {
      server.close();
    }
  });
});

const listen = async (server: Server) => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  return typeof address === "object" && address !== null ? address.port : 0;
};

const clientOptions = (
  port: number,
  overrides: Partial<SmtpClientOptions> = {},
): SmtpClientOptions => ({
  host: "127.0.0.1",
  port,
  tls: "none",
  verifyCertificate: false,
  heloName: "client.test",
  timeoutMs: 2000,
  deadlineMs: 5000,
  ...overrides,
});

const scriptedServer = (respond: (line: string) => string | undefined) =>
  createServer((socket) => {
    let inData = false;
    let data = "";
    socket.write("220 scripted.test\r\n");
    socket.on("data", (chunk) => {
      const text = chunk.toString("utf8");
      if (inData) {
        data += text;
        if (data.endsWith("\r\n.\r\n")) {
          inData = false;
          socket.write(respond(".") ?? "250 OK\r\n");
        }
        return;
      }
      for (const line of text.split("\r\n").filter((entry) => entry !== "")) {
        const reply =
          respond(line) ??
          (line === "DATA" ? "354 Go ahead\r\n" : "250 OK\r\n");
        inData = reply.startsWith("354");
        socket.write(reply);
      }
    });
  });

describe("sendSmtp failures", () => {
  test("fails fast when an implicit TLS server closes before the handshake", async () => {
    const server = createServer((socket) => socket.destroy());
    const port = await listen(server);

    try {
      const startedAt = Date.now();
      const error = await sendSmtp(
        clientOptions(port, { tls: "implicit", timeoutMs: 5000 }),
        { from: "a@b.c", to: ["x@y.z"], data: "x" },
      ).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(SmtpConnectionError);
      expect(Date.now() - startedAt).toBeLessThan(1000);
    } finally {
      server.close();
    }
  });

  test("fails fast when the server closes during STARTTLS", async () => {
    const server = createServer((socket) => {
      socket.write("220 close.test\r\n");
      socket.on("data", (chunk) => {
        const line = chunk.toString();
        if (line.startsWith("EHLO")) {
          socket.write("250-close.test\r\n250 STARTTLS\r\n");
        } else if (line.startsWith("STARTTLS")) {
          socket.end("220 Go ahead\r\n");
        }
      });
    });
    const port = await listen(server);

    try {
      const startedAt = Date.now();
      const error = await sendSmtp(
        clientOptions(port, { tls: "starttls", timeoutMs: 5000 }),
        { from: "a@b.c", to: ["x@y.z"], data: "x" },
      ).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(SmtpConnectionError);
      expect((error as Error).message).toStartWith("TLS failed: ");
      expect(Date.now() - startedAt).toBeLessThan(1000);
    } finally {
      server.close();
    }
  });

  test("marks a 4xx MAIL FROM reply as transient", async () => {
    const server = scriptedServer((line) =>
      line.startsWith("MAIL FROM")
        ? "421 4.7.0 Try again later\r\n"
        : undefined,
    );
    const port = await listen(server);

    try {
      const error = await sendSmtp(clientOptions(port), {
        from: "a@b.c",
        to: ["x@y.z"],
        data: "x",
      }).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(SmtpTransientError);
      expect((error as Error).message).toBe(
        "MAIL FROM failed: 421 4.7.0 Try again later",
      );
    } finally {
      server.close();
    }
  });

  test("keeps a 5xx MAIL FROM reply permanent", async () => {
    const server = scriptedServer((line) =>
      line.startsWith("MAIL FROM") ? "550 5.7.1 Go away\r\n" : undefined,
    );
    const port = await listen(server);

    try {
      const error = await sendSmtp(clientOptions(port), {
        from: "a@b.c",
        to: ["x@y.z"],
        data: "x",
      }).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBeInstanceOf(SmtpTransientError);
      expect(error).not.toBeInstanceOf(SmtpConnectionError);
    } finally {
      server.close();
    }
  });

  test("marks recipients that were all greylisted as transient", async () => {
    const server = scriptedServer((line) =>
      line.startsWith("RCPT TO") ? "450 4.2.0 Greylisted\r\n" : undefined,
    );
    const port = await listen(server);

    try {
      const error = await sendSmtp(clientOptions(port), {
        from: "a@b.c",
        to: ["x@y.z", "w@y.z"],
        data: "x",
      }).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(SmtpTransientError);
      expect((error as SmtpTransientError).result).toEqual({
        accepted: [],
        rejected: [],
        deferred: [
          { address: "x@y.z", error: "450 4.2.0 Greylisted" },
          { address: "w@y.z", error: "450 4.2.0 Greylisted" },
        ],
      });
    } finally {
      server.close();
    }
  });

  test("keeps permanent and transient RCPT TO decisions separate", async () => {
    const server = scriptedServer((line) =>
      line === "RCPT TO:<x@y.z>"
        ? "450 4.2.0 Greylisted\r\n"
        : line.startsWith("RCPT TO")
          ? "550 5.1.1 No such user\r\n"
          : undefined,
    );
    const port = await listen(server);

    try {
      const error = await sendSmtp(clientOptions(port), {
        from: "a@b.c",
        to: ["x@y.z", "w@y.z"],
        data: "x",
      }).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(SmtpTransientError);
      expect((error as SmtpTransientError).result).toEqual({
        accepted: [],
        rejected: [{ address: "w@y.z", error: "550 5.1.1 No such user" }],
        deferred: [{ address: "x@y.z", error: "450 4.2.0 Greylisted" }],
      });
    } finally {
      server.close();
    }
  });

  test("marks a 4xx reply to the message data as transient while keeping 5xx rejections", async () => {
    const server = scriptedServer((line) =>
      line === "RCPT TO:<gone@y.z>"
        ? "550 5.1.1 No such user\r\n"
        : line === "."
          ? "451 4.3.0 Queue full\r\n"
          : undefined,
    );
    const port = await listen(server);

    try {
      const error = await sendSmtp(clientOptions(port), {
        from: "a@b.c",
        to: ["x@y.z", "gone@y.z"],
        data: "x",
      }).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(SmtpTransientError);
      expect((error as SmtpTransientError).result).toEqual({
        accepted: [],
        rejected: [{ address: "gone@y.z", error: "550 5.1.1 No such user" }],
        deferred: [{ address: "x@y.z", error: "451 4.3.0 Queue full" }],
      });
    } finally {
      server.close();
    }
  });

  test("negotiates 8BITMIME and SMTPUTF8 MAIL FROM parameters and fails when unsupported", async () => {
    const commands: string[] = [];
    const capableServer = scriptedServer((line) => {
      commands.push(line);
      return line.startsWith("EHLO")
        ? "250-capable.test\r\n250-8BITMIME\r\n250 SMTPUTF8\r\n"
        : undefined;
    });
    const plainServer = scriptedServer((line) =>
      line.startsWith("EHLO") ? "250 plain.test\r\n" : undefined,
    );
    const capablePort = await listen(capableServer);
    const plainPort = await listen(plainServer);

    try {
      const result = await sendSmtp(clientOptions(capablePort), {
        from: "a@b.c",
        to: ["x@y.z"],
        data: "Subject: Café\r\n\r\nCześć\r\n",
      });
      expect(result.accepted).toEqual(["x@y.z"]);
      expect(commands).toContain("MAIL FROM:<a@b.c> BODY=8BITMIME SMTPUTF8");

      const bodyOnlyCommands: string[] = [];
      const bodyOnlyServer = scriptedServer((line) => {
        bodyOnlyCommands.push(line);
        return line.startsWith("EHLO")
          ? "250-capable.test\r\n250 8BITMIME\r\n"
          : undefined;
      });
      const bodyOnlyPort = await listen(bodyOnlyServer);
      try {
        await sendSmtp(clientOptions(bodyOnlyPort), {
          from: "a@b.c",
          to: ["x@y.z"],
          data: "Subject: ASCII\r\n\r\nCześć\r\n",
        });
        expect(bodyOnlyCommands).toContain("MAIL FROM:<a@b.c> BODY=8BITMIME");
      } finally {
        bodyOnlyServer.close();
      }

      const missingUtf8 = await sendSmtp(clientOptions(plainPort), {
        from: "a@b.c",
        to: ["x@y.z"],
        data: "Subject: Café\r\n\r\nhi\r\n",
      }).catch((caught: unknown) => caught);
      expect((missingUtf8 as Error).message).toBe(
        "Server does not support SMTPUTF8",
      );

      const missing8Bit = await sendSmtp(clientOptions(plainPort), {
        from: "a@b.c",
        to: ["x@y.z"],
        data: "Subject: ASCII\r\n\r\nCześć\r\n",
      }).catch((caught: unknown) => caught);
      expect((missing8Bit as Error).message).toBe(
        "Server does not support 8BITMIME",
      );
    } finally {
      capableServer.close();
      plainServer.close();
    }
  });

  test("returns a 5xx reply to the message data as rejections", async () => {
    const server = scriptedServer((line) =>
      line === "." ? "554 5.6.0 Message rejected\r\n" : undefined,
    );
    const port = await listen(server);

    try {
      const result = await sendSmtp(clientOptions(port), {
        from: "a@b.c",
        to: ["x@y.z"],
        data: "x",
      });

      expect(result).toEqual({
        accepted: [],
        rejected: [{ address: "x@y.z", error: "554 5.6.0 Message rejected" }],
      });
    } finally {
      server.close();
    }
  });

  test("decodes a reply whose characters are split across packets", async () => {
    const reply = Buffer.from("550 5.1.1 Użytkownik nieznany\r\n", "utf8");
    const split = reply.indexOf(Buffer.from("ż")) + 1;
    const server = createServer((socket) => {
      socket.write("220 split.test\r\n");
      socket.on("data", async (chunk) => {
        if (chunk.toString().startsWith("RCPT")) {
          socket.write(reply.subarray(0, split));
          await Bun.sleep(20);
          socket.write(reply.subarray(split));
        } else {
          socket.write("250 OK\r\n");
        }
      });
    });
    const port = await listen(server);

    try {
      const result = await sendSmtp(clientOptions(port), {
        from: "a@b.c",
        to: ["x@y.z"],
        data: "x",
      });

      expect(result.rejected).toEqual([
        { address: "x@y.z", error: "550 5.1.1 Użytkownik nieznany" },
      ]);
    } finally {
      server.close();
    }
  });

  test("limits the reply buffer by bytes rather than characters", async () => {
    const server = createServer((socket) => {
      socket.write(`220-${"ż".repeat(40 * 1024)}`);
    });
    const port = await listen(server);

    try {
      const error = await sendSmtp(clientOptions(port), {
        from: "a@b.c",
        to: ["x@y.z"],
        data: "x",
      }).catch((caught: unknown) => caught);

      expect((error as Error).message).toBe("Server reply is too long");
    } finally {
      server.close();
    }
  });
});

describe("createSmtpConnection", () => {
  test("drops its timeout handler and swallows late socket errors once closed", () => {
    const socket = new Socket();
    const connection = createSmtpConnection(socket, 1000);
    expect(socket.listenerCount("timeout")).toBe(1);

    connection.close();

    expect(socket.listenerCount("timeout")).toBe(0);
    expect(() => socket.emit("error", new Error("ECONNRESET"))).not.toThrow();
  });
});
