import type { McpServer } from "@modelcontextprotocol/server";
import {
  folderDirection,
  MailboxLocalPartSchema,
  MailFolderSchema,
  SendMailSchema,
  SendRawMailSchema,
  type MailboxSummary,
  type MailMessageSummary,
} from "shared";
import * as z from "zod/v4";
import { instancePolicies, mailSendingConfig, smtpConfig } from "../../config";
import {
  deleteMailMessage,
  latestMailMessageSeq,
  listMailMessages,
  listMailMessagesAfter,
  setMailMessageRead,
} from "../../storage";
import type { ApiKeyAuthContext } from "../apiKeyAuth";
import {
  createMailbox,
  deleteOwnedMailbox,
  extendOwnedMailbox,
  getOwnedMailbox,
  listOwnedMailboxes,
  readMailMessage,
  sendMailFromMailbox,
  sendRawMailFromMailbox,
  setOwnedMailboxLocked,
  setOwnedMailboxPublic,
  updateOwnedMailbox,
  waitForMailboxMessage,
  type MailboxServiceResult,
} from "../mailboxes";
import { cleanPreview, extractCode, extractLinks } from "../mailboxes/parse";
import { decodeLogsCursor, encodeLogsCursor } from "../utils";
import {
  getAuthContext,
  jsonToolResult,
  publicMailboxPageUrl,
  requireScope,
  toolError,
} from "./context";
import { mcpWatchLimiter, mcpWatchTimeoutMs } from "./watchLimit";

const hourMs = 60 * 60 * 1000;
const dayMs = 24 * hourMs;
const maxTtlDays = Math.floor(instancePolicies.maxTtlMs / dayMs);

const requireOwnedMailbox = (mailboxId: string, auth: ApiKeyAuthContext) => {
  const result = getOwnedMailbox(mailboxId, auth.user.id);
  if (!result.ok) {
    throw new Error(result.error.message);
  }
  return result.value;
};

const serializeMailbox = (
  mailbox: Pick<
    MailboxSummary,
    "id" | "address" | "label" | "createdAt" | "expiresAt" | "locked" | "public"
  >,
) => ({
  id: mailbox.id,
  address: mailbox.address,
  label: mailbox.label,
  createdAt: mailbox.createdAt,
  expiresAt: mailbox.expiresAt,
  locked: mailbox.locked,
  public: mailbox.public,
});

const mailboxResult = <T extends Parameters<typeof serializeMailbox>[0]>(
  result: MailboxServiceResult<T>,
) =>
  result.ok
    ? jsonToolResult({ mailbox: serializeMailbox(result.value) })
    : toolError(result.error.message);

const serializeMessage = (message: MailMessageSummary) => ({
  ...message,
  preview: cleanPreview(message.preview),
  code: extractCode(message.subject, message.preview),
});

const decodeCursor = (cursor: string | undefined) => {
  if (cursor === undefined) {
    return undefined;
  }
  const decoded = decodeLogsCursor(cursor);
  if (decoded === undefined) {
    throw new Error("Invalid cursor");
  }
  return decoded.seq;
};

const mailboxIdInput = z.string().min(1);

const messageQueryInput = z
  .string()
  .trim()
  .max(200)
  .optional()
  .describe(
    "Only messages whose sender, recipients or subject contain this text, case-insensitive.",
  );

const ttlDaysInput = z.number().int().min(1).max(maxTtlDays);

const selfHostedExtendInputSchema = z.object({
  mailboxId: mailboxIdInput,
  ttlDays: ttlDaysInput.optional(),
  forever: z
    .boolean()
    .optional()
    .describe("Keep the mailbox until it is deleted."),
});

// Hosted servers never offer forever, so its schema is a strict subset.
const extendInputSchema = (
  instancePolicies.isHosted
    ? z.object({ mailboxId: mailboxIdInput, ttlDays: ttlDaysInput })
    : selfHostedExtendInputSchema
) as typeof selfHostedExtendInputSchema;

const sendToolResult = (
  result: MailboxServiceResult<{
    message: { id: string };
    rejected: { address: string; error: string }[];
  }>,
) =>
  result.ok
    ? jsonToolResult({
        messageId: result.value.message.id,
        rejected: result.value.rejected,
      })
    : toolError(result.error.message);

export const registerMailboxTools = (server: McpServer) => {
  if (!smtpConfig.smtpEnabled) {
    return;
  }

  server.registerTool(
    "list_mailboxes",
    {
      title: "List Mailboxes",
      description:
        "List owned temporary mailboxes, newest first, with unread inbox counts. total appears only when more mailboxes match than were returned.",
      inputSchema: z.object({
        query: z
          .string()
          .trim()
          .max(200)
          .optional()
          .describe("Case-insensitive substring of the ID, address or label."),
        limit: z.number().int().min(1).max(200).default(50),
      }),
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ query = "", limit }, extra) => {
      const auth = getAuthContext(extra);
      requireScope(auth, "mailboxes:read");
      const needle = query.toLowerCase();
      const matching = listOwnedMailboxes(auth.user.id).filter((mailbox) =>
        [mailbox.id, mailbox.address, mailbox.label ?? ""].some((value) =>
          value.toLowerCase().includes(needle),
        ),
      );
      return jsonToolResult({
        total: matching.length > limit ? matching.length : undefined,
        mailboxes: matching.slice(0, limit).map((mailbox) => ({
          ...serializeMailbox(mailbox),
          messageCount: mailbox.messageCount,
          unreadCount: mailbox.unreadCount,
          lastMessageAt: mailbox.lastMessageAt,
        })),
      });
    },
  );

  server.registerTool(
    "create_mailbox",
    {
      title: "Create Mailbox",
      description: `Create a temporary mailbox at <id>.${smtpConfig.instancesDomain}. Mail to any address at that host, or any subdomain of it, lands in the inbox, so one mailbox can tell several signups apart by local part.`,
      inputSchema: z.object({
        localPart: MailboxLocalPartSchema.optional().describe(
          "Local part of the address used to send mail. Defaults to inbox.",
        ),
        label: z
          .string()
          .max(100)
          .optional()
          .describe("Short name for the target and purpose."),
        ttlHours: z
          .number()
          .int()
          .min(1)
          .max(72)
          .default(72)
          .describe("Lifetime in hours from creation. Defaults to 72."),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ localPart, label, ttlHours }, extra) => {
      const auth = getAuthContext(extra);
      requireScope(auth, "mailboxes:write");
      return mailboxResult(
        createMailbox({
          ownerId: auth.user.id,
          localPart,
          label,
          ttlMs: ttlHours * hourMs,
        }),
      );
    },
  );

  server.registerTool(
    "update_mailbox",
    {
      title: "Update Mailbox",
      description:
        "Change an owned mailbox's sending local part or label. An empty label clears it.",
      inputSchema: z.object({
        mailboxId: mailboxIdInput,
        localPart: MailboxLocalPartSchema.optional(),
        label: z.string().max(100).optional(),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ mailboxId, localPart, label }, extra) => {
      const auth = getAuthContext(extra);
      requireScope(auth, "mailboxes:write");
      return mailboxResult(
        updateOwnedMailbox(mailboxId, auth.user.id, { localPart, label }),
      );
    },
  );

  server.registerTool(
    "extend_mailbox",
    {
      title: "Extend Mailbox",
      description: instancePolicies.isHosted
        ? "Move an owned mailbox's expiry to ttlDays from now. Never shortens it."
        : "Move an owned mailbox's expiry to ttlDays from now, or remove it with forever. Never shortens it.",
      inputSchema: extendInputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (input, extra) => {
      const auth = getAuthContext(extra);
      requireScope(auth, "mailboxes:write");
      return mailboxResult(
        extendOwnedMailbox(input.mailboxId, auth.user.id, {
          ttlMs:
            input.ttlDays === undefined ? undefined : input.ttlDays * dayMs,
          forever: input.forever,
        }),
      );
    },
  );

  server.registerTool(
    "set_mailbox_locked",
    {
      title: "Lock Mailbox",
      description: `Lock or unlock an owned mailbox. Locked mailboxes cannot be deleted, and locking extends an expiring one to ${maxTtlDays} days. Lock mailboxes that hold evidence for a report.`,
      inputSchema: z.object({
        mailboxId: mailboxIdInput,
        locked: z.boolean(),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ mailboxId, locked }, extra) => {
      const auth = getAuthContext(extra);
      requireScope(auth, "mailboxes:write");
      return mailboxResult(
        setOwnedMailboxLocked(mailboxId, auth.user.id, locked),
      );
    },
  );

  server.registerTool(
    "set_mailbox_public",
    {
      title: "Set Mailbox Visibility",
      description: `Publish or unpublish an owned mailbox. Anyone can read a published mailbox and its messages, read-only, at ${publicMailboxPageUrl}. Only the owner can send from, change or delete it.`,
      inputSchema: z.object({
        mailboxId: mailboxIdInput,
        public: z.boolean(),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ mailboxId, public: isPublic }, extra) => {
      const auth = getAuthContext(extra);
      requireScope(auth, "mailboxes:write");
      return mailboxResult(
        setOwnedMailboxPublic(mailboxId, auth.user.id, isPublic),
      );
    },
  );

  server.registerTool(
    "delete_mailbox",
    {
      title: "Delete Mailbox",
      description:
        "Delete an owned mailbox and all of its messages. Locked mailboxes must be unlocked first.",
      inputSchema: z.object({ mailboxId: mailboxIdInput }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ mailboxId }, extra) => {
      const auth = getAuthContext(extra);
      requireScope(auth, "mailboxes:write");
      const deleted = deleteOwnedMailbox(mailboxId, auth.user.id);
      return deleted.ok
        ? jsonToolResult({ deleted: true })
        : toolError(
            deleted.error.status === 409
              ? "Mailbox is locked. Unlock it with set_mailbox_locked before deleting."
              : deleted.error.message,
          );
    },
  );

  server.registerTool(
    "list_messages",
    {
      title: "List Messages",
      description:
        "List messages in a mailbox folder, newest first, without bodies. code is the verification code found in the subject or preview. Page older messages with nextCursor.",
      inputSchema: z.object({
        mailboxId: mailboxIdInput,
        folder: MailFolderSchema.default("inbox"),
        query: messageQueryInput,
        limit: z.number().int().min(1).max(100).default(20),
        cursor: z.string().max(256).optional(),
      }),
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ mailboxId, folder, query, limit, cursor }, extra) => {
      const auth = getAuthContext(extra);
      requireScope(auth, "mailboxes:read");
      requireOwnedMailbox(mailboxId, auth);
      const page = listMailMessages({
        mailboxId,
        direction: folderDirection(folder),
        query,
        limit,
        beforeSeq: decodeCursor(cursor),
      });
      return jsonToolResult({
        messages: page.messages.map(serializeMessage),
        nextCursor:
          page.nextSeq === undefined
            ? undefined
            : encodeLogsCursor({ seq: page.nextSeq }),
      });
    },
  );

  server.registerTool(
    "read_message",
    {
      title: "Read Message",
      description:
        "Read one message: sender, recipients, subject, text body and the links it contains. Marks it read.",
      inputSchema: z.object({
        mailboxId: mailboxIdInput,
        messageId: z.string().min(1),
        includeHtml: z
          .boolean()
          .default(false)
          .describe(
            "Include the HTML body. Leave it off unless the markup itself is needed: the text body and links are always returned, and the HTML too when there is no text body.",
          ),
        includeHeaders: z.boolean().default(false),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ mailboxId, messageId, includeHtml, includeHeaders }, extra) => {
      const auth = getAuthContext(extra);
      requireScope(auth, "mailboxes:read");
      requireOwnedMailbox(mailboxId, auth);
      const message = await readMailMessage(mailboxId, messageId, {
        withInlineImages: includeHtml,
      });
      if (message === undefined) {
        return toolError("Message not found");
      }
      if (!message.read) {
        setMailMessageRead(mailboxId, messageId, true);
      }
      const { headers, html, preview, ...rest } = message;
      return jsonToolResult({
        message: {
          ...rest,
          read: true,
          code: extractCode(message.subject, preview),
          html: includeHtml || message.text === undefined ? html : undefined,
          headers: includeHeaders ? headers : undefined,
          links: extractLinks(message),
        },
      });
    },
  );

  server.registerTool(
    "watch_mailbox",
    {
      title: "Watch Mailbox",
      description:
        "Wait for new inbox messages. Without cursor, waits for mail arriving after the call. Pass the returned resumeCursor as cursor on the next call.",
      inputSchema: z.object({
        mailboxId: mailboxIdInput,
        query: messageQueryInput,
        cursor: z.string().max(256).optional(),
      }),
      annotations: {
        readOnlyHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ mailboxId, query, cursor }, extra) => {
      const auth = getAuthContext(extra);
      requireScope(auth, "mailboxes:read");
      requireOwnedMailbox(mailboxId, auth);
      const afterSeq = decodeCursor(cursor) ?? latestMailMessageSeq(mailboxId);
      const release = mcpWatchLimiter.acquire(auth.apiKey.id);
      if (release === undefined) {
        return toolError("Too many concurrent watches");
      }

      const deadline = Date.now() + mcpWatchTimeoutMs;
      let waiter = waitForMailboxMessage(
        mailboxId,
        mcpWatchTimeoutMs,
        extra.mcpReq.signal,
      );
      try {
        const readNew = () =>
          listMailMessagesAfter({
            mailboxId,
            direction: "inbound",
            query,
            afterSeq,
            limit: 20,
          });
        let page = readNew();
        while (page.messages.length === 0 && Date.now() < deadline) {
          await waiter.promise;
          if (extra.mcpReq.signal.aborted) {
            return toolError("Watch cancelled");
          }
          waiter = waitForMailboxMessage(
            mailboxId,
            deadline - Date.now(),
            extra.mcpReq.signal,
          );
          page = readNew();
        }
        return jsonToolResult({
          messages: page.messages.map(serializeMessage),
          resumeCursor: encodeLogsCursor({ seq: page.lastSeq }),
          pollAfterMs: 1000,
        });
      } finally {
        waiter.cancel();
        release();
      }
    },
  );

  server.registerTool(
    "delete_message",
    {
      title: "Delete Message",
      description: "Delete one message from an owned mailbox.",
      inputSchema: z.object({
        mailboxId: mailboxIdInput,
        messageId: z.string().min(1),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ mailboxId, messageId }, extra) => {
      const auth = getAuthContext(extra);
      requireScope(auth, "mailboxes:write");
      requireOwnedMailbox(mailboxId, auth);
      return deleteMailMessage(mailboxId, messageId)
        ? jsonToolResult({ deleted: true })
        : toolError("Message not found");
    },
  );

  if (!mailSendingConfig.enabled) {
    return;
  }

  server.registerTool(
    "send_email",
    {
      title: "Send Email",
      description:
        "Send a plain text email, with an optional HTML alternative and base64 attachments, from a mailbox's address. Set inReplyTo to a message id from the mailbox to reply in its thread. Use send_raw_email for full control over headers and MIME structure.",
      inputSchema: z.object({
        mailboxId: mailboxIdInput,
        ...SendMailSchema.shape,
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ mailboxId, ...input }, extra) => {
      const auth = getAuthContext(extra);
      requireScope(auth, "mailboxes:send");
      const mailbox = requireOwnedMailbox(mailboxId, auth);
      return sendToolResult(await sendMailFromMailbox(mailbox, input));
    },
  );

  server.registerTool(
    "send_raw_email",
    {
      title: "Send Raw Email",
      description:
        "Send a complete RFC 5322 message unchanged from a mailbox, for testing MIME, filename and attachment parsing. The From header must be an address at the mailbox host; envelope recipients come from to, not from the message headers.",
      inputSchema: z.object({
        mailboxId: mailboxIdInput,
        ...SendRawMailSchema.shape,
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ mailboxId, ...input }, extra) => {
      const auth = getAuthContext(extra);
      requireScope(auth, "mailboxes:send");
      const mailbox = requireOwnedMailbox(mailboxId, auth);
      return sendToolResult(await sendRawMailFromMailbox(mailbox, input));
    },
  );
};
