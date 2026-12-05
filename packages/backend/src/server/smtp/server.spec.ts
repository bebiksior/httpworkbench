import { createConnection, type Socket } from "node:net";
import { describe, expect, test } from "bun:test";
import type { Log } from "shared";
import { createSmtpServer, maxSmtpConnectionsPerClient } from "./server";
import {
  createSmtpSession,
  type InboundMailDelivery,
  type SmtpServerDependencies,
} from "./session";
import { maxSmtpDataBytes, takeSmtpLine } from "./utils";

const runtimeConfig = {
  instancesDomain: "instances.example.com",
  smtpPort: 0,
};

const createCapturingDeps = (
  knownInstanceId: string,
  knownMailboxId = "mbx",
) => {
  const added: Log[] = [];
  const broadcasted: Log[] = [];
  const stored: InboundMailDelivery[] = [];

  const deps: SmtpServerDependencies = {
    findRecipient: async (id) =>
      id === knownInstanceId
        ? "instance"
        : id === knownMailboxId
          ? "mailbox"
          : undefined,
    storeMailboxDelivery: async (delivery) => {
      stored.push(delivery);
    },
    addLog: async (log) => {
      added.push(log);
      return log;
    },
    broadcastLog: (log) => {
      broadcasted.push(log);
    },
    createId: () => `log-${added.length + 1}`,
    now: () => 1000,
  };

  return { added, broadcasted, stored, deps };
};

const drive = async (
  session: ReturnType<typeof createSmtpSession>,
  lines: string[],
): Promise<string[]> => {
  const replies: string[] = [];
  for (const line of lines) {
    const result = await session.handleLine({
      bytes: Buffer.from(line),
      crlf: true,
    });
    replies.push(...result.replies);
  }
  return replies;
};

const driveTranscript = async (
  session: ReturnType<typeof createSmtpSession>,
  transcript: string,
): Promise<string[]> => {
  const replies: string[] = [];
  let pending: Buffer = Buffer.from(transcript, "latin1");
  for (
    let next = takeSmtpLine(pending);
    next !== undefined;
    next = takeSmtpLine(pending)
  ) {
    pending = next.rest;
    replies.push(...(await session.handleLine(next.line)).replies);
  }
  return replies;
};

const smtpConversation = async (
  port: number,
  lines: string[],
): Promise<string> => {
  return await new Promise<string>((resolve, reject) => {
    const socket = createConnection({ port, host: "127.0.0.1" });
    let buffer = "";
    let sent = false;

    socket.setTimeout(2000);
    socket.on("timeout", () => {
      socket.destroy();
      reject(new Error("SMTP conversation timed out"));
    });
    socket.on("error", reject);
    socket.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      if (!sent && buffer.includes("220 ")) {
        sent = true;
        socket.write(`${lines.join("\r\n")}\r\n`);
      }
    });
    socket.on("close", () => {
      resolve(buffer);
    });
  });
};

describe("createSmtpSession", () => {
  test("logs a message delivered to a known instance", async () => {
    const { added, broadcasted, deps } = createCapturingDeps("abc");
    const session = createSmtpSession({
      clientAddress: "198.51.100.5",
      config: runtimeConfig,
      deps,
    });

    const replies = await drive(session, [
      "EHLO evil.test",
      "MAIL FROM:<attacker@evil.test>",
      "RCPT TO:<poc@abc.instances.example.com>",
      "DATA",
      "Subject: hi",
      "",
      "hello",
      ".",
      "QUIT",
    ]);

    expect(replies.some((line) => line.startsWith("250-"))).toBe(true);
    expect(replies).toContain("250 2.1.0 OK\r\n");
    expect(replies).toContain("250 2.1.5 OK\r\n");
    expect(replies).toContain("354 End data with <CR><LF>.<CR><LF>\r\n");
    expect(replies).toContain("250 2.0.0 OK: queued\r\n");

    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({
      instanceId: "abc",
      type: "smtp",
      address: "198.51.100.5",
      addressVerified: true,
    });
    expect(added[0]?.raw).toContain("RCPT TO: <poc@abc.instances.example.com>");
    expect(added[0]?.raw).toContain("hello");
    expect(broadcasted).toHaveLength(1);
  });

  test("rejects recipients that do not map to a live instance", async () => {
    const { added, deps } = createCapturingDeps("abc");
    const session = createSmtpSession({
      clientAddress: "1.2.3.4",
      config: runtimeConfig,
      deps,
    });

    const replies = await drive(session, [
      "EHLO x",
      "MAIL FROM:<a@b>",
      "RCPT TO:<poc@missing.instances.example.com>",
    ]);

    expect(replies).toContain("550 5.1.1 No such instance\r\n");
    expect(added).toHaveLength(0);
  });

  test("refuses to relay to out-of-zone recipients", async () => {
    const { deps } = createCapturingDeps("abc");
    const session = createSmtpSession({
      clientAddress: "1.2.3.4",
      config: runtimeConfig,
      deps,
    });

    const replies = await drive(session, [
      "EHLO x",
      "MAIL FROM:<a@b>",
      "RCPT TO:<victim@gmail.com>",
    ]);

    expect(replies).toContain("550 5.7.1 Relaying denied\r\n");
  });

  test("stores mail for a mailbox instead of logging it", async () => {
    const { added, stored, deps } = createCapturingDeps("abc");
    const session = createSmtpSession({
      clientAddress: "1.2.3.4",
      config: runtimeConfig,
      deps,
    });

    const replies = await drive(session, [
      "EHLO x",
      "MAIL FROM:<a@b.com>",
      "RCPT TO:<signup@mbx.instances.example.com>",
      "DATA",
      "Subject: Hi",
      "",
      "Hello",
      ".",
    ]);

    expect(replies).toContain("250 2.0.0 OK: queued\r\n");
    expect(added).toHaveLength(0);
    expect(stored).toEqual([
      {
        mailboxes: [
          { mailboxId: "mbx", rcptTo: ["signup@mbx.instances.example.com"] },
        ],
        raw: Buffer.from("Subject: Hi\r\n\r\nHello\r\n"),
        mailFrom: "a@b.com",
        clientAddress: "1.2.3.4",
        timestamp: 1000,
      },
    ]);
  });

  test("keeps every alias delivered to the same mailbox", async () => {
    const { stored, deps } = createCapturingDeps("abc");
    const session = createSmtpSession({
      clientAddress: "9.9.9.9",
      config: runtimeConfig,
      deps,
    });

    await drive(session, [
      "EHLO x",
      "MAIL FROM:<a@b.com>",
      "RCPT TO:<one@mbx.instances.example.com>",
      "RCPT TO:<two@mbx.instances.example.com>",
      "DATA",
      "Hi",
      ".",
    ]);

    expect(stored.flatMap(({ mailboxes }) => mailboxes)).toEqual([
      {
        mailboxId: "mbx",
        rcptTo: [
          "one@mbx.instances.example.com",
          "two@mbx.instances.example.com",
        ],
      },
    ]);
  });

  test("caps recipients per message across aliases of one mailbox", async () => {
    const { deps } = createCapturingDeps("abc");
    const session = createSmtpSession({
      clientAddress: "9.9.9.10",
      config: runtimeConfig,
      deps,
    });

    const replies = await drive(session, [
      "EHLO x",
      "MAIL FROM:<a@b.com>",
      ...Array.from(
        { length: 11 },
        (_, index) => `RCPT TO:<alias${index}@mbx.instances.example.com>`,
      ),
    ]);

    expect(
      replies.filter((reply) => reply === "250 2.1.5 OK\r\n"),
    ).toHaveLength(10);
    expect(replies.at(-1)).toBe("452 4.5.3 Too many recipients\r\n");
  });

  test("defers a rate-limited mailbox at RCPT so other recipients are not resent", async () => {
    const { stored, deps } = createCapturingDeps("abc", "busy");
    const deliver = (to: string[]) =>
      drive(
        createSmtpSession({
          clientAddress: "9.9.9.11",
          config: runtimeConfig,
          deps,
        }),
        [
          "EHLO x",
          "MAIL FROM:<a@b.com>",
          ...to.map((address) => `RCPT TO:<${address}>`),
          "DATA",
          "Hi",
          ".",
        ],
      );

    for (let index = 0; index < 120; index += 1) {
      await deliver(["x@busy.instances.example.com"]);
    }
    stored.length = 0;

    const replies = await deliver([
      "x@busy.instances.example.com",
      "poc@abc.instances.example.com",
    ]);

    expect(replies).toContain(
      "451 4.7.1 Too much mail for this mailbox, try again later\r\n",
    );
    expect(replies.at(-1)).toBe("250 2.0.0 OK: queued\r\n");
    expect(stored).toHaveLength(0);
  });

  test("defers mailbox mail that could not be stored", async () => {
    const { deps } = createCapturingDeps("abc");
    deps.storeMailboxDelivery = async () => {
      throw new Error("disk full");
    };
    const session = createSmtpSession({
      clientAddress: "5.6.7.8",
      config: runtimeConfig,
      deps,
    });

    const replies = await drive(session, [
      "EHLO x",
      "MAIL FROM:<a@b.com>",
      "RCPT TO:<x@mbx.instances.example.com>",
      "DATA",
      "Hi",
      ".",
    ]);

    expect(replies.at(-1)).toStartWith("451 ");
  });

  test("requires MAIL FROM before RCPT TO", async () => {
    const { deps } = createCapturingDeps("abc");
    const session = createSmtpSession({
      clientAddress: "1.2.3.4",
      config: runtimeConfig,
      deps,
    });

    const replies = await drive(session, [
      "EHLO x",
      "RCPT TO:<poc@abc.instances.example.com>",
    ]);

    expect(replies).toContain("503 5.5.1 Send MAIL FROM first\r\n");
  });

  test("rejects DATA without accepted recipients", async () => {
    const { deps } = createCapturingDeps("abc");
    const session = createSmtpSession({
      clientAddress: "1.2.3.4",
      config: runtimeConfig,
      deps,
    });

    const replies = await drive(session, [
      "EHLO x",
      "MAIL FROM:<a@b>",
      "RCPT TO:<nope@elsewhere.com>",
      "DATA",
    ]);

    expect(replies).toContain("554 5.5.1 No valid recipients\r\n");
  });

  test("logs once per instance even with multiple recipients", async () => {
    const { added, deps } = createCapturingDeps("abc");
    const session = createSmtpSession({
      clientAddress: "1.2.3.4",
      config: runtimeConfig,
      deps,
    });

    await drive(session, [
      "EHLO x",
      "MAIL FROM:<a@b>",
      "RCPT TO:<one@abc.instances.example.com>",
      "RCPT TO:<two@abc.instances.example.com>",
      "DATA",
      "hello",
      ".",
    ]);

    expect(added).toHaveLength(1);
  });

  test("dot-unstuffs the captured message", async () => {
    const { added, deps } = createCapturingDeps("abc");
    const session = createSmtpSession({
      clientAddress: "1.2.3.4",
      config: runtimeConfig,
      deps,
    });

    await drive(session, [
      "EHLO x",
      "MAIL FROM:<a@b>",
      "RCPT TO:<poc@abc.instances.example.com>",
      "DATA",
      "..dotted",
      ".",
    ]);

    expect(added[0]?.raw).toContain("\n.dotted");
  });

  test.each([
    ["a bare LF dot", "\n.\n"],
    ["a dot after a bare LF", "\n.\r\n"],
    ["a dot ended by a bare LF", "\r\n.\n"],
    ["a dot between bare CRs", "\r.\r\n"],
  ])("keeps %s inside the message data", async (_, smuggled) => {
    const { added, deps } = createCapturingDeps("abc");
    const session = createSmtpSession({
      clientAddress: "1.2.3.4",
      config: runtimeConfig,
      deps,
    });

    const replies = await driveTranscript(
      session,
      [
        "EHLO x\r\n",
        "MAIL FROM:<a@b>\r\n",
        "RCPT TO:<poc@abc.instances.example.com>\r\n",
        "DATA\r\n",
        "Subject: one\r\n\r\nfirst",
        smuggled,
        "MAIL FROM:<smuggled@evil.test>\r\n",
        "RCPT TO:<other@abc.instances.example.com>\r\n",
        "DATA\r\n",
        "second\r\n",
        ".\r\n",
      ].join(""),
    );

    expect(replies.filter((line) => line === "250 2.1.0 OK\r\n")).toHaveLength(
      1,
    );
    expect(replies.at(-1)).toBe("250 2.0.0 OK: queued\r\n");
    expect(added).toHaveLength(1);
    expect(added[0]?.raw).toContain(
      `first${smuggled}MAIL FROM:<smuggled@evil.test>\r\n`,
    );
    expect(added[0]?.raw).not.toContain("RCPT TO: <other@");
  });

  test("ends the data on CRLF dot CRLF right after DATA", async () => {
    const { added, deps } = createCapturingDeps("abc");
    const session = createSmtpSession({
      clientAddress: "1.2.3.4",
      config: runtimeConfig,
      deps,
    });

    const replies = await driveTranscript(
      session,
      "EHLO x\r\nMAIL FROM:<a@b>\r\nRCPT TO:<poc@abc.instances.example.com>\r\nDATA\r\n.\r\n",
    );

    expect(replies.at(-1)).toBe("250 2.0.0 OK: queued\r\n");
    expect(added).toHaveLength(1);
  });

  test("records every address a message was sent to on the instance", async () => {
    const { added, deps } = createCapturingDeps("abc");
    const session = createSmtpSession({
      clientAddress: "1.2.3.4",
      config: runtimeConfig,
      deps,
    });

    await drive(session, [
      "EHLO x",
      "MAIL FROM:<a@b>",
      "RCPT TO:<one@abc.instances.example.com>",
      "RCPT TO:<two@sub.abc.instances.example.com>",
      "DATA",
      "hello",
      ".",
    ]);

    expect(added).toHaveLength(1);
    expect(added[0]?.raw).toContain(
      "RCPT TO: <one@abc.instances.example.com>\nRCPT TO: <two@sub.abc.instances.example.com>\n",
    );
  });

  test("does not log for instances when a deferred mailbox makes the client retry", async () => {
    const { added, broadcasted, deps } = createCapturingDeps("abc");
    deps.storeMailboxDelivery = async () => {
      throw new Error("disk full");
    };
    const session = createSmtpSession({
      clientAddress: "5.6.7.9",
      config: runtimeConfig,
      deps,
    });

    const replies = await drive(session, [
      "EHLO x",
      "MAIL FROM:<a@b.com>",
      "RCPT TO:<x@mbx.instances.example.com>",
      "RCPT TO:<poc@abc.instances.example.com>",
      "DATA",
      "Hi",
      ".",
    ]);

    expect(replies.at(-1)).toStartWith("451 ");
    expect(added).toHaveLength(0);
    expect(broadcasted).toHaveLength(0);
  });

  test("hands mailbox delivery the exact bytes of an 8BITMIME message", async () => {
    const { stored, deps } = createCapturingDeps("abc");
    const session = createSmtpSession({
      clientAddress: "1.2.3.4",
      config: runtimeConfig,
      deps,
    });
    const body = "Subject: caf\u00e9\r\n\r\nna\u00efve \u00ff\r\n";

    await driveTranscript(
      session,
      `EHLO x\r\nMAIL FROM:<a@b.com> BODY=8BITMIME\r\nRCPT TO:<x@mbx.instances.example.com>\r\nDATA\r\n${body}.\r\n`,
    );

    expect(Buffer.from(stored[0]?.raw ?? [])).toEqual(
      Buffer.from(body, "latin1"),
    );
  });

  test("truncates and rejects oversized messages", async () => {
    const { added, deps } = createCapturingDeps("abc");
    const session = createSmtpSession({
      clientAddress: "1.2.3.4",
      config: runtimeConfig,
      deps,
    });

    const replies = await drive(session, [
      "EHLO x",
      "MAIL FROM:<a@b>",
      "RCPT TO:<poc@abc.instances.example.com>",
      "DATA",
      "x".repeat(maxSmtpDataBytes + 10),
      ".",
    ]);

    expect(replies).toContain("552 5.3.4 Message size exceeds fixed limit\r\n");
    expect(added).toHaveLength(1);
    expect(added[0]?.raw).toContain("[truncated");
  });
});

describe("createSmtpServer", () => {
  test("accepts pipelined mail over a real socket and logs it", async () => {
    const { added, deps } = createCapturingDeps("abc");
    const server = await createSmtpServer({
      config: {
        smtpEnabled: true,
        instancesDomain: "instances.example.com",
        smtpPort: 0,
      },
      deps,
    });

    try {
      const transcript = await smtpConversation(server.port, [
        "EHLO tester",
        "MAIL FROM:<a@evil.test>",
        "RCPT TO:<poc@abc.instances.example.com>",
        "DATA",
        "Subject: ping",
        "",
        "body",
        ".",
        "QUIT",
      ]);

      expect(transcript).toContain("220 ");
      expect(transcript).toContain("250 2.0.0 OK: queued");
      expect(transcript).toContain("221 ");
      expect(added).toHaveLength(1);
      expect(added[0]?.raw).toContain("body");
    } finally {
      await server.stop();
    }
  });

  test("limits concurrent connections from one address", async () => {
    const { deps } = createCapturingDeps("abc");
    const server = await createSmtpServer({
      config: {
        smtpEnabled: true,
        instancesDomain: "instances.example.com",
        smtpPort: 0,
      },
      deps,
    });
    const connect = () =>
      new Promise<{ socket: Socket; greeting: string }>((resolve, reject) => {
        const socket = createConnection({
          port: server.port,
          host: "127.0.0.1",
        });
        socket.once("error", reject);
        socket.once("data", (chunk: Buffer) =>
          resolve({ socket, greeting: chunk.toString("utf8") }),
        );
      });

    const open: Socket[] = [];
    try {
      for (let index = 0; index < maxSmtpConnectionsPerClient; index += 1) {
        const { socket, greeting } = await connect();
        open.push(socket);
        expect(greeting).toStartWith("220 ");
      }
      const refused = await connect();
      open.push(refused.socket);
      expect(refused.greeting).toStartWith("421 ");

      const closed = new Promise((resolve) => open[0]?.once("close", resolve));
      open[0]?.destroy();
      await closed;
      await Bun.sleep(100);
      const reopened = await connect();
      open.push(reopened.socket);
      expect(reopened.greeting).toStartWith("220 ");
    } finally {
      for (const socket of open) {
        socket.destroy();
      }
      await server.stop();
    }
  });

  test("replies before closing a connection that overflows its buffer", async () => {
    const { deps } = createCapturingDeps("abc");
    const server = await createSmtpServer({
      config: {
        smtpEnabled: true,
        instancesDomain: "instances.example.com",
        smtpPort: 0,
      },
      deps,
    });

    try {
      const transcript = await new Promise<string>((resolve, reject) => {
        const socket = createConnection({
          port: server.port,
          host: "127.0.0.1",
        });
        let buffer = "";
        socket.on("error", () => undefined);
        socket.setTimeout(5000, () => {
          socket.destroy();
          reject(new Error("SMTP overflow test timed out"));
        });
        socket.on("data", (chunk: Buffer) => {
          const first = buffer === "";
          buffer += chunk.toString("utf8");
          if (first) {
            socket.write("x".repeat(maxSmtpDataBytes + 128 * 1024));
          }
        });
        socket.on("close", () => resolve(buffer));
      });

      expect(transcript).toContain("500 5.5.2 Line too long");
    } finally {
      await server.stop();
    }
  });

  test("stops processing pipelined commands once the client disconnects", async () => {
    const { deps } = createCapturingDeps("abc");
    let lookups = 0;
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    deps.findRecipient = async () => {
      lookups += 1;
      await gate;
      return "instance";
    };
    const server = await createSmtpServer({
      config: {
        smtpEnabled: true,
        instancesDomain: "instances.example.com",
        smtpPort: 0,
      },
      deps,
    });

    try {
      await new Promise<void>((resolve, reject) => {
        const socket = createConnection({
          port: server.port,
          host: "127.0.0.1",
        });
        socket.once("error", reject);
        socket.once("data", () => {
          socket.write(
            [
              "EHLO x",
              "MAIL FROM:<a@b>",
              "RCPT TO:<one@abc.instances.example.com>",
              "RCPT TO:<two@abc.instances.example.com>",
              "",
            ].join("\r\n"),
            () => {
              socket.destroy();
              resolve();
            },
          );
        });
      });
      await Bun.sleep(50);
      release();
      await Bun.sleep(50);

      expect(lookups).toBe(1);
    } finally {
      await server.stop();
    }
  });

  test("rejects an unknown recipient over a real socket", async () => {
    const { added, deps } = createCapturingDeps("abc");
    const server = await createSmtpServer({
      config: {
        smtpEnabled: true,
        instancesDomain: "instances.example.com",
        smtpPort: 0,
      },
      deps,
    });

    try {
      const transcript = await smtpConversation(server.port, [
        "EHLO tester",
        "MAIL FROM:<a@evil.test>",
        "RCPT TO:<poc@missing.instances.example.com>",
        "QUIT",
      ]);

      expect(transcript).toContain("550 5.1.1 No such instance");
      expect(added).toHaveLength(0);
    } finally {
      await server.stop();
    }
  });

  test("keeps dots after a bare LF untouched and tags latin1 instance logs", async () => {
    const { added, deps } = createCapturingDeps("abc");
    const server = await createSmtpServer({
      config: {
        smtpEnabled: true,
        instancesDomain: "instances.example.com",
        smtpPort: 0,
      },
      deps,
    });

    try {
      await new Promise<void>((resolve, reject) => {
        const socket = createConnection({
          port: server.port,
          host: "127.0.0.1",
        });
        socket.once("error", reject);
        const body = Buffer.concat([
          Buffer.from(
            'Content-Type: text/plain; charset="iso-8859-1"\r\nContent-Transfer-Encoding: 8bit\r\n\r\ncaf',
          ),
          Buffer.from([0xe9]),
          Buffer.from("\n..keep-both-dots\r\n..unstuff-one\r\n.\r\n"),
        ]);
        let stage = 0;
        socket.on("data", () => {
          stage += 1;
          if (stage === 1) {
            socket.write("EHLO tester\r\n");
          } else if (stage === 2) {
            socket.write("MAIL FROM:<a@example.test>\r\n");
          } else if (stage === 3) {
            socket.write("RCPT TO:<poc@abc.instances.example.com>\r\n");
          } else if (stage === 4) {
            socket.write("DATA\r\n");
          } else if (stage === 5) {
            socket.write(body);
          } else if (stage === 6) {
            socket.write("QUIT\r\n");
          }
        });
        socket.once("close", resolve);
      });

      expect(added).toHaveLength(1);
      expect(added[0]?.raw).toContain("ENCODING: latin1");
      expect(added[0]?.raw).toContain("\n..keep-both-dots\r\n.unstuff-one\r\n");
    } finally {
      await server.stop();
    }
  });
});
