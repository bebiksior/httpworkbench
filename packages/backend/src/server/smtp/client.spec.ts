import { describe, expect, test } from "bun:test";
import { createServer } from "node:net";
import {
  dotStuff,
  sendSmtp,
  SmtpConnectionError,
  SmtpUnknownOutcomeError,
} from "./client";
import { createSmtpServer } from "./server";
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
      expect(stored[0]?.raw).toBe(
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
