import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  addMailbox,
  addUser,
  closeDb,
  deleteMailbox,
  hasActiveMailbox,
  initDb,
  listMailMessages,
} from "../../storage";
import { createSmtpSession } from "../smtp/session";
import { storeInboundMail, waitForMailboxMessage } from "./messages";

let dataDir = "";

const createSession = () =>
  createSmtpSession({
    clientAddress: "198.51.100.7",
    config: { instancesDomain: "instances.example.com", smtpPort: 0 },
    deps: {
      findRecipient: async (id) =>
        hasActiveMailbox(id) ? "mailbox" : undefined,
      storeMailboxDelivery: storeInboundMail,
      addLog: (log) => log,
      broadcastLog: () => undefined,
      createId: () => crypto.randomUUID(),
      now: () => Date.now(),
    },
  });

const send = async (
  session: ReturnType<typeof createSession>,
  lines: string[],
) => {
  const replies: string[] = [];
  for (const line of lines) {
    replies.push(...(await session.handleLine(line)).replies);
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
});
