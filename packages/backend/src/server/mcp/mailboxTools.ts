import type { McpServer, ServerContext } from "@modelcontextprotocol/server";
import {
  MailboxLocalPartSchema,
  SendMailSchema,
  SendRawMailSchema,
  type MailboxSummary,
} from "shared";
import * as z from "zod/v4";
import { instancePolicies, mailSendingConfig, smtpConfig } from "../../config";
import {
  createMailbox,
  deleteOwnedMailbox,
  extendOwnedMailbox,
  listOwnedMailboxes,
  sendMailFromMailbox,
  sendRawMailFromMailbox,
  setOwnedMailboxLocked,
  setOwnedMailboxPublic,
  updateOwnedMailbox,
} from "../mailboxes";
import type { ServiceResult } from "../serviceResult";
import {
  getAuthContext,
  jsonToolResult,
  publicMailboxPageUrl,
  requireScope,
  serviceToolResult,
  toolError,
} from "./context";
import { mailboxIdInput, requireOwnedMailbox } from "./mailboxContext";
import { registerMailMessageTools } from "./mailMessageTools";

const hourMs = 60 * 60 * 1000;
const dayMs = 24 * hourMs;
const maxTtlDays = Math.floor(instancePolicies.maxTtlMs / dayMs);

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
  result: ServiceResult<T>,
) =>
  serviceToolResult(result, (mailbox) => ({
    mailbox: serializeMailbox(mailbox),
  }));

const ttlDaysInput = z.number().int().min(1).max(maxTtlDays);

const hostedExtendInputSchema = z.object({
  mailboxId: mailboxIdInput,
  ttlDays: ttlDaysInput,
});

const selfHostedExtendInputSchema = z.object({
  mailboxId: mailboxIdInput,
  ttlDays: ttlDaysInput.optional(),
  forever: z
    .boolean()
    .optional()
    .describe("Keep the mailbox until it is deleted."),
});

const sendToolResult = (
  result: ServiceResult<{
    message?: { id: string };
    saved: boolean;
    rejected: { address: string; error: string }[];
  }>,
) =>
  serviceToolResult(result, ({ message, saved, rejected }) => ({
    ...(message === undefined ? {} : { messageId: message.id }),
    saved,
    rejected,
  }));

const extendMailbox = (
  input: { mailboxId: string; ttlDays?: number; forever?: boolean },
  extra: ServerContext,
) => {
  const auth = getAuthContext(extra);
  requireScope(auth, "mailboxes:write");
  return mailboxResult(
    extendOwnedMailbox(input.mailboxId, auth.user.id, {
      ttlMs: input.ttlDays === undefined ? undefined : input.ttlDays * dayMs,
      forever: input.forever,
    }),
  );
};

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

  const extendTool = {
    title: "Extend Mailbox",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  };
  if (instancePolicies.isHosted) {
    server.registerTool(
      "extend_mailbox",
      {
        ...extendTool,
        description:
          "Move an owned mailbox's expiry to ttlDays from now. Never shortens it.",
        inputSchema: hostedExtendInputSchema,
      },
      extendMailbox,
    );
  } else {
    server.registerTool(
      "extend_mailbox",
      {
        ...extendTool,
        description:
          "Move an owned mailbox's expiry to ttlDays from now, or remove it with forever. Never shortens it.",
        inputSchema: selfHostedExtendInputSchema,
      },
      extendMailbox,
    );
  }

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

  registerMailMessageTools(server);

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
