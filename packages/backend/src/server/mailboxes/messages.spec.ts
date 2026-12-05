import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  addMailbox,
  addUser,
  closeDb,
  deleteMailbox,
  getMailMessage,
  hasActiveMailbox,
  initDb,
  listMailMessages,
} from "../../storage";
import { createSmtpServer } from "../smtp/server";
import {
  createSmtpSession,
  type SmtpServerDependencies,
} from "../smtp/session";
import {
  readMailMessage,
  storeInboundMail,
  storeSentMailMessage,
  waitForMailboxMessage,
} from "./messages";

let dataDir = "";

const deps: SmtpServerDependencies = {
  findRecipient: async (id) => (hasActiveMailbox(id) ? "mailbox" : undefined),
  storeMailboxDelivery: storeInboundMail,
  addLog: (log) => log,
  broadcastLog: () => undefined,
  createId: () => crypto.randomUUID(),
  now: () => Date.now(),
};

const createSession = () =>
  createSmtpSession({
    clientAddress: "198.51.100.7",
    config: { instancesDomain: "instances.example.com", smtpPort: 0 },
    deps,
  });

const sendOverSocket = async (port: number, transcript: Buffer) =>
  await new Promise<string>((resolve, reject) => {
    const socket = createConnection({ port, host: "127.0.0.1" });
    let replies = "";
    socket.setTimeout(2000, () => {
      socket.destroy();
      reject(new Error("SMTP conversation timed out"));
    });
    socket.on("error", reject);
    socket.on("data", (chunk: Buffer) => {
      const greeted = replies !== "";
      replies += chunk.toString("utf8");
      if (!greeted) {
        socket.write(transcript);
      }
    });
    socket.on("close", () => resolve(replies));
  });

const send = async (
  session: ReturnType<typeof createSession>,
  lines: string[],
) => {
  const replies: string[] = [];
  for (const line of lines) {
    replies.push(
      ...(await session.handleLine({ bytes: Buffer.from(line), crlf: true }))
        .replies,
    );
  }
  return replies;
};

const inboxSize = (mailboxId: string) =>
  listMailMessages({ mailboxId, direction: "inbound", limit: 100 }).messages
    .length;

const isSettled = async (promise: Promise<void>) =>
  Promise.race([promise.then(() => true), Bun.sleep(20).then(() => false)]);

describe("inbound mailbox delivery", () => {
  beforeEach(() => {
    dataDir = mkdtempSync(path.join(tmpdir(), "httpworkbench-inbound-"));
    const result = initDb({ dataDir, reset: true });
    if (result.kind === "error") {
      throw result.error;
    }
    addUser({ id: "owner-1", googleId: "google-1", createdAt: 1 });
    for (const id of ["inbox-a", "inbox-b"]) {
      addMailbox({ id, ownerId: "owner-1", localPart: id, createdAt: 1 });
    }
  });

  afterEach(() => {
    closeDb();
    rmSync(dataDir, { recursive: true, force: true });
  });

  test("stores a message in no mailbox when one of them cannot take it", async () => {
    const session = createSession();
    const watcher = waitForMailboxMessage("inbox-a", 5_000);

    const replies = await send(session, [
      "EHLO sender.example",
      "MAIL FROM:<sender@example.org>",
      "RCPT TO:<a@inbox-a.instances.example.com>",
      "RCPT TO:<b@inbox-b.instances.example.com>",
      "DATA",
      "Subject: Code",
      "",
      "123456",
    ]);
    deleteMailbox("inbox-b");
    replies.push(...(await send(session, ["."])));

    expect(replies.at(-1)).toStartWith("451 ");
    expect(inboxSize("inbox-a")).toBe(0);
    expect(await isSettled(watcher.promise)).toBe(false);

    const retry = await send(session, [
      "MAIL FROM:<sender@example.org>",
      "RCPT TO:<a@inbox-a.instances.example.com>",
      "RCPT TO:<b@inbox-b.instances.example.com>",
      "DATA",
      "Subject: Code",
      "",
      "123456",
      ".",
    ]);

    expect(retry.at(-1)).toBe("250 2.0.0 OK: queued\r\n");
    expect(inboxSize("inbox-a")).toBe(1);
    expect(await isSettled(watcher.promise)).toBe(true);
  });

  test("stores a message once in every recipient mailbox", async () => {
    const replies = await send(createSession(), [
      "EHLO sender.example",
      "MAIL FROM:<sender@example.org>",
      "RCPT TO:<a@inbox-a.instances.example.com>",
      "RCPT TO:<b@inbox-b.instances.example.com>",
      "DATA",
      "Hi",
      ".",
    ]);

    expect(replies.at(-1)).toBe("250 2.0.0 OK: queued\r\n");
    expect([inboxSize("inbox-a"), inboxSize("inbox-b")]).toEqual([1, 1]);
  });
  test("keeps the bytes of 8BITMIME mail that is not UTF-8", async () => {
    const server = await createSmtpServer({
      config: {
        smtpEnabled: true,
        instancesDomain: "instances.example.com",
        smtpPort: 0,
      },
      deps,
    });
    const latin1 = Buffer.from(
      [
        "From: Sender <sender@example.org>",
        "Subject: caf\u00e9 cr\u00e8me",
        "Content-Type: text/plain; charset=ISO-8859-1",
        "Content-Transfer-Encoding: 8bit",
        "",
        "na\u00efve \u00e0 la carte \u00ff",
        "",
      ].join("\r\n"),
      "latin1",
    );
    const utf8 = Buffer.from(
      [
        "From: Sender <sender@example.org>",
        "Subject: Zażółć ✓",
        "Content-Type: text/plain; charset=UTF-8",
        "Content-Transfer-Encoding: 8bit",
        "",
        "Cześć ✓",
        "",
      ].join("\r\n"),
      "utf8",
    );
    const transaction = (to: string, data: Buffer) => [
      Buffer.from(
        `MAIL FROM:<sender@example.org> BODY=8BITMIME\r\nRCPT TO:<${to}>\r\nDATA\r\n`,
      ),
      data,
      Buffer.from(".\r\n"),
    ];

    try {
      const replies = await sendOverSocket(
        server.port,
        Buffer.concat([
          Buffer.from("EHLO sender.example\r\n"),
          ...transaction("a@inbox-a.instances.example.com", latin1),
          ...transaction("b@inbox-b.instances.example.com", utf8),
          Buffer.from("QUIT\r\n"),
        ]),
      );
      expect(replies.match(/250 2\.0\.0 OK: queued/g)).toHaveLength(2);
    } finally {
      await server.stop();
    }

    const stored = (mailboxId: string) => {
      const [summary] = listMailMessages({
        mailboxId,
        direction: "inbound",
        limit: 1,
      }).messages;
      if (summary === undefined) {
        throw new Error(`No message in ${mailboxId}`);
      }
      return summary;
    };
    const latinSummary = stored("inbox-a");
    const utf8Summary = stored("inbox-b");

    expect(latinSummary.subject).toBe("café crème");
    expect(latinSummary.sizeBytes).toBe(latin1.length);
    expect(getMailMessage("inbox-a", latinSummary.id)?.raw).toEqual(latin1);
    expect((await readMailMessage("inbox-a", latinSummary.id))?.text).toBe(
      "naïve à la carte ÿ\n",
    );

    expect(utf8Summary.subject).toBe("Zażółć ✓");
    expect(utf8Summary.sizeBytes).toBe(utf8.length);
    expect(getMailMessage("inbox-b", utf8Summary.id)).toMatchObject({
      raw: utf8,
      rawEncoding: "utf8",
    });
    expect((await readMailMessage("inbox-b", utf8Summary.id))?.text).toBe(
      "Cześć ✓\n",
    );
  });

  test("returns undefined when storing a sent copy fails", async () => {
    const raw =
      "From: me@inbox-a.instances.example.com\r\nSubject: Sent\r\n\r\nHello\r\n";

    const summary = await storeSentMailMessage({
      mailboxId: "missing-mailbox",
      direction: "outbound",
      raw,
      mailFrom: "me@inbox-a.instances.example.com",
      rcptTo: ["x@example.org"],
      to: ["x@example.org"],
      timestamp: 5,
    });

    expect(summary).toBeUndefined();
    expect(inboxSize("inbox-a")).toBe(0);
  });
});
