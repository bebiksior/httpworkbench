import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { RunningSmtpServer } from "../smtp";

const smtpPort = 20_000 + Math.floor(Math.random() * 20_000);
process.env.JWT_SECRET = "mcp-mailbox-tools-test-secret";
process.env.INSTANCES_DOMAIN = "instances.example.com";
process.env.DOMAIN = "test.local";
process.env.SMTP_ENABLED = "true";
process.env.SMTP_SENDING_ENABLED = "true";
process.env.SMTP_PORT = String(smtpPort);

const [
  {
    addMailMessage,
    addUser,
    closeDb,
    getMailboxById,
    hasActiveMailbox,
    initDb,
  },
  { createApiKeyForUser },
  { closeMcpHandler, handleMcpRequest },
  { createSmtpServer },
  { storeInboundMail },
] = await Promise.all([
  import("../../storage"),
  import("../auth/apiKeys"),
  import("./index"),
  import("../smtp"),
  import("../mailboxes"),
]);

type ToolResult = {
  isError?: boolean;
  content?: unknown;
  structuredContent?: Record<string, unknown>;
};

const connectClient = async (apiKey: string) => {
  const transport = new StreamableHTTPClientTransport(
    new URL("http://test.local/mcp"),
    {
      requestInit: { headers: { Authorization: `Bearer ${apiKey}` } },
      fetch: async (url, init) => {
        const headers = new Headers(init?.headers);
        headers.set("host", "test.local");
        return handleMcpRequest(
          new Request(url.toString(), { ...init, headers }),
        );
      },
    },
  );
  const client = new Client(
    { name: "test", version: "1.0.0" },
    { versionNegotiation: { mode: { pin: "2026-07-28" } } },
  );
  await client.connect(transport);
  const call = async (name: string, args: Record<string, unknown>) =>
    (await client.callTool({ name, arguments: args })) as ToolResult;
  return { client, call };
};

describe("MCP mailbox tools", () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "httpworkbench-mcp-mail-"));
  let smtpServer: RunningSmtpServer;

  beforeAll(async () => {
    initDb({ dataDir, reset: true });
    addUser({ id: "owner-1", googleId: "google-1", createdAt: 1 });
    smtpServer = await createSmtpServer({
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
  });

  afterAll(async () => {
    await smtpServer.stop();
    await closeMcpHandler();
    closeDb();
    rmSync(dataDir, { recursive: true, force: true });
  });

  let apiKey = "";
  beforeEach(() => {
    apiKey = createApiKeyForUser({
      userId: "owner-1",
      name: "MCP mail",
    }).secret;
  });

  test("sends, waits for and reads mail", async () => {
    const { client, call } = await connectClient(apiKey);
    try {
      const created = await call("create_mailbox", { label: "signup" });
      const mailbox = created.structuredContent?.mailbox as {
        id: string;
        address: string;
      };
      expect(mailbox.address).toBe(`inbox@${mailbox.id}.instances.example.com`);

      const watch = call("watch_mailbox", { mailboxId: mailbox.id });
      const sent = await call("send_email", {
        mailboxId: mailbox.id,
        to: [`reset@${mailbox.id}.instances.example.com`],
        subject: "Reset",
        text: "Open https://target.example/reset?token=abc.",
      });
      expect(sent.isError).not.toBe(true);

      const watched = await watch;
      const [message] = watched.structuredContent?.messages as {
        id: string;
        subject: string;
      }[];
      expect(message?.subject).toBe("Reset");

      const read = await call("read_message", {
        mailboxId: mailbox.id,
        messageId: message?.id,
      });
      expect(read.structuredContent?.message).toMatchObject({
        text: "Open https://target.example/reset?token=abc.",
        links: ["https://target.example/reset?token=abc"],
        read: true,
      });

      const sentFolder = await call("list_messages", {
        mailboxId: mailbox.id,
        folder: "sent",
      });
      expect(sentFolder.structuredContent?.messages).toHaveLength(1);

      const listed = await call("list_mailboxes", {});
      expect(listed.structuredContent?.mailboxes).toMatchObject([
        { id: mailbox.id, messageCount: 1, unreadCount: 0 },
      ]);
    } finally {
      await client.close();
    }
  });

  test("filters messages by query, cleans previews and reports codes", async () => {
    const { client, call } = await connectClient(apiKey);
    try {
      const created = await call("create_mailbox", {});
      const { id } = created.structuredContent?.mailbox as { id: string };
      const host = `${id}.instances.example.com`;
      const store = (to: string, subject: string, preview: string) => {
        const messageId = crypto.randomUUID();
        addMailMessage({
          id: messageId,
          mailboxId: id,
          direction: "inbound",
          timestamp: 1,
          isRead: false,
          fromName: "Acme",
          fromAddress: "no-reply@acme.example",
          toJson: [to],
          subject,
          preview,
          attachmentCount: 0,
          sizeBytes: 10,
          messageId: null,
          mailFrom: "bounce@acme.example",
          rcptToJson: [to],
          clientAddress: null,
          raw: `Subject: ${subject}\r\n\r\n${preview}\r\n`,
        });
        return messageId;
      };
      store(
        `alice@${host}`,
        "Weekly news",
        "Deals \u200C\u00A0\u034F \u200C inside",
      );
      const bobs = store(
        `bob@${host}`,
        "Verify your email",
        "Your code is 482913.",
      );

      const all = await call("list_messages", { mailboxId: id });
      expect(all.structuredContent?.messages).toMatchObject([
        { id: bobs, code: "482913" },
        { subject: "Weekly news", preview: "Deals inside" },
      ]);
      expect(
        (all.structuredContent?.messages as { code?: string }[])[1]?.code,
      ).toBeUndefined();

      const filtered = await call("list_messages", {
        mailboxId: id,
        query: "BOB@",
        limit: 1,
      });
      expect(filtered.structuredContent).toMatchObject({
        messages: [{ id: bobs }],
      });
      expect(filtered.structuredContent?.nextCursor).toBeUndefined();

      const read = await call("read_message", {
        mailboxId: id,
        messageId: bobs,
      });
      expect(read.structuredContent?.message).toMatchObject({ code: "482913" });
    } finally {
      await client.close();
    }
  });

  test("reads codes from the whole message and leaves read state to writers", async () => {
    const { client, call } = await connectClient(apiKey);
    const reader = await connectClient(
      createApiKeyForUser({
        userId: "owner-1",
        name: "reader",
        scopes: ["mailboxes:read"],
      }).secret,
    );
    try {
      const created = await call("create_mailbox", {});
      const { id } = created.structuredContent?.mailbox as { id: string };
      const store = (raw: string) => {
        const messageId = crypto.randomUUID();
        addMailMessage({
          id: messageId,
          mailboxId: id,
          direction: "inbound",
          timestamp: 1,
          isRead: false,
          fromName: null,
          fromAddress: "no-reply@acme.example",
          toJson: [],
          subject: "Welcome",
          preview: "",
          attachmentCount: 0,
          sizeBytes: raw.length,
          messageId: null,
          mailFrom: "bounce@acme.example",
          rcptToJson: [],
          clientAddress: null,
          raw,
        });
        return messageId;
      };
      const longBody = store(
        `Subject: Welcome\r\n\r\n${"Thanks for joining Acme. ".repeat(12)}Your verification code is 482913.\r\n`,
      );
      const otpHeader = store(
        'OTP-Token: "771122"; origin="https://acme.example"\r\nSubject: Welcome\r\n\r\nYour code is 123456.\r\n',
      );

      const readOnly = await reader.call("read_message", {
        mailboxId: id,
        messageId: longBody,
      });
      expect(readOnly.structuredContent?.message).toMatchObject({
        code: "482913",
        read: false,
      });
      const unread = await call("list_messages", { mailboxId: id });
      expect(unread.structuredContent?.messages).toMatchObject([
        { read: false },
        { read: false },
      ]);

      const written = await call("read_message", {
        mailboxId: id,
        messageId: otpHeader,
      });
      expect(written.structuredContent?.message).toMatchObject({
        code: "771122",
        read: true,
      });

      const badCursor = await call("watch_mailbox", {
        mailboxId: id,
        cursor: "nope",
      });
      expect(badCursor).toMatchObject({
        isError: true,
        content: [{ type: "text", text: "Invalid cursor" }],
      });
    } finally {
      await client.close();
      await reader.client.close();
    }
  });

  test("watches only for mail matching a query", async () => {
    const { client, call } = await connectClient(apiKey);
    try {
      const created = await call("create_mailbox", {});
      const { id } = created.structuredContent?.mailbox as { id: string };
      const host = `${id}.instances.example.com`;
      const send = (to: string, subject: string) =>
        call("send_email", { mailboxId: id, to: [to], subject, text: "x" });

      const watch = call("watch_mailbox", { mailboxId: id, query: "bob@" });
      await send(`alice@${host}`, "For Alice");
      await send(`bob@${host}`, "For Bob");
      const watched = await watch;
      expect(watched.structuredContent?.messages).toMatchObject([
        { subject: "For Bob" },
      ]);

      await send(`alice@${host}`, "Alice again");
      await send(`bob@${host}`, "Bob again");
      const resumed = await call("watch_mailbox", {
        mailboxId: id,
        query: "bob@",
        cursor: watched.structuredContent?.resumeCursor,
      });
      expect(resumed.structuredContent?.messages).toMatchObject([
        { subject: "Bob again" },
      ]);
    } finally {
      await client.close();
    }
  });

  test("filters and limits list_mailboxes", async () => {
    addUser({ id: "owner-3", googleId: "google-3", createdAt: 1 });
    const { client, call } = await connectClient(
      createApiKeyForUser({ userId: "owner-3", name: "lister" }).secret,
    );
    try {
      for (const label of ["Acme signup", "acme reset", "Other"]) {
        await call("create_mailbox", { label });
      }

      const matching = await call("list_mailboxes", { query: "ACME" });
      expect(matching.structuredContent?.mailboxes).toHaveLength(2);
      expect(matching.structuredContent?.total).toBeUndefined();

      const limited = await call("list_mailboxes", { limit: 1 });
      expect(limited.structuredContent).toMatchObject({
        total: 3,
        mailboxes: [{ label: "Other" }],
      });

      const [newest] = limited.structuredContent?.mailboxes as { id: string }[];
      const byId = await call("list_mailboxes", { query: newest?.id });
      expect(byId.structuredContent?.mailboxes).toMatchObject([
        { id: newest?.id },
      ]);
    } finally {
      await client.close();
    }
  });

  test("keeps locked mailboxes from deletion and can drop their expiry", async () => {
    const { client, call } = await connectClient(apiKey);
    try {
      const created = await call("create_mailbox", { ttlHours: 1 });
      const mailbox = created.structuredContent?.mailbox as {
        id: string;
        expiresAt: number;
        locked: boolean;
      };
      expect(mailbox.locked).toBe(false);

      const locked = await call("set_mailbox_locked", {
        mailboxId: mailbox.id,
        locked: true,
      });
      const lockedMailbox = locked.structuredContent?.mailbox as {
        expiresAt: number;
        locked: boolean;
      };
      expect(lockedMailbox.locked).toBe(true);
      expect(lockedMailbox.expiresAt).toBeGreaterThan(mailbox.expiresAt);

      const refused = await call("delete_mailbox", { mailboxId: mailbox.id });
      expect(refused.isError).toBe(true);
      expect(hasActiveMailbox(mailbox.id)).toBe(true);

      const forever = await call("extend_mailbox", {
        mailboxId: mailbox.id,
        forever: true,
      });
      const permanent = forever.structuredContent?.mailbox as {
        expiresAt?: number;
        locked: boolean;
      };
      expect(permanent.locked).toBe(true);
      expect(permanent.expiresAt).toBeUndefined();

      await call("set_mailbox_locked", {
        mailboxId: mailbox.id,
        locked: false,
      });
      const deleted = await call("delete_mailbox", { mailboxId: mailbox.id });
      expect(deleted.isError).not.toBe(true);
      expect(hasActiveMailbox(mailbox.id)).toBe(false);
    } finally {
      await client.close();
    }
  });

  test("publishes and unpublishes mailboxes", async () => {
    const { client, call } = await connectClient(apiKey);
    try {
      const created = await call("create_mailbox", {});
      const mailbox = created.structuredContent?.mailbox as {
        id: string;
        public: boolean;
      };
      expect(mailbox.public).toBe(false);

      const published = await call("set_mailbox_public", {
        mailboxId: mailbox.id,
        public: true,
      });
      expect(published.structuredContent?.mailbox).toMatchObject({
        public: true,
      });
      expect(getMailboxById(mailbox.id)?.public).toBe(true);
    } finally {
      await client.close();
    }
  });

  test("sends attachments and raw MIME", async () => {
    const { client, call } = await connectClient(apiKey);
    try {
      const created = await call("create_mailbox", {});
      const { id } = created.structuredContent?.mailbox as { id: string };
      const host = `${id}.instances.example.com`;

      const withAttachment = await call("send_email", {
        mailboxId: id,
        to: [`a@${host}`],
        subject: "Invoice",
        text: "Attached",
        attachments: [
          {
            filename: 'fak"tura ✓.pdf',
            contentType: "application/pdf",
            content: Buffer.from("%PDF-1.4").toString("base64"),
          },
        ],
      });
      expect(withAttachment.isError).not.toBe(true);

      const raw = await call("send_raw_email", {
        mailboxId: id,
        to: [`b@${host}`],
        raw: [
          `From: Tester <admin+raw@${host}>`,
          "To: b@example.org",
          "Subject: Raw",
          'Content-Type: multipart/mixed; boundary="x"',
          "",
          "--x",
          "Content-Type: text/plain",
          "",
          "Body",
          "--x",
          'Content-Disposition: attachment; filename="../../etc/passwd"',
          "",
          "root",
          "--x--",
        ].join("\n"),
      });
      expect(raw.isError).not.toBe(true);

      for (const headers of [
        "From: ceo@example.org",
        `From: me@${host}, ceo@example.org`,
        `From: me@${host}\nFrom: ceo@example.org`,
        `From : ceo@example.org\nFrom: me@${host}`,
        `From: me@${host}\nSender: ceo@example.org`,
        `From: me@${host}\nResent-From: ceo@example.org`,
        `Sender: me@${host}`,
        `From: me@${host}\nBad Header Line\nFrom: ceo@example.org`,
        `From: me@${host}\n\tFrom: ceo@example.org`,
      ]) {
        const spoofed = await call("send_raw_email", {
          mailboxId: id,
          to: [`b@${host}`],
          raw: `${headers}\nSubject: x\n\nx`,
        });
        expect(spoofed.isError).toBe(true);
      }

      const inbox = await call("list_messages", { mailboxId: id });
      const messages = inbox.structuredContent?.messages as {
        id: string;
        subject: string;
      }[];
      const readAttachments = async (subject: string) => {
        const read = await call("read_message", {
          mailboxId: id,
          messageId: messages.find((message) => message.subject === subject)
            ?.id,
        });
        return (read.structuredContent?.message as { attachments: unknown })
          .attachments;
      };
      expect(await readAttachments("Invoice")).toMatchObject([
        {
          filename: 'fak"tura ✓.pdf',
          mimeType: "application/pdf",
          sizeBytes: 8,
        },
      ]);
      expect(await readAttachments("Raw")).toMatchObject([
        { filename: "../../etc/passwd" },
      ]);
    } finally {
      await client.close();
    }
  });

  test("requires the send scope to send mail", async () => {
    const limitedKey = createApiKeyForUser({
      userId: "owner-1",
      name: "read only",
      scopes: ["mailboxes:read", "mailboxes:write"],
    }).secret;
    const { client, call } = await connectClient(limitedKey);
    try {
      const created = await call("create_mailbox", {});
      const mailbox = created.structuredContent?.mailbox as { id: string };
      const sent = await call("send_email", {
        mailboxId: mailbox.id,
        to: ["a@example.org"],
        subject: "x",
        text: "x",
      });
      expect(sent.isError).toBe(true);
    } finally {
      await client.close();
    }
  });

  test("hides other users' mailboxes", async () => {
    addUser({ id: "owner-2", googleId: "google-2", createdAt: 1 });
    const { client: ownerClient, call: ownerCall } =
      await connectClient(apiKey);
    const created = await ownerCall("create_mailbox", {});
    await ownerClient.close();
    const mailbox = created.structuredContent?.mailbox as { id: string };

    const otherKey = createApiKeyForUser({
      userId: "owner-2",
      name: "other",
    }).secret;
    const { client, call } = await connectClient(otherKey);
    try {
      const result = await call("list_messages", { mailboxId: mailbox.id });
      expect(result.isError).toBe(true);
    } finally {
      await client.close();
    }
  });
});
