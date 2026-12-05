import type { McpServer } from "@modelcontextprotocol/server";
import { MailFolderSchema, type MailMessageSummary } from "shared";
import * as z from "zod/v4";
import {
  deleteMailMessage,
  latestMailMessageSeq,
  listMailMessagesAfter,
  setMailMessageRead,
} from "../../storage";
import { hasApiKeyScope } from "../auth/apiKeys";
import {
  listMailboxMessages,
  readMailMessageWithCode,
  waitForMailboxMessage,
} from "../mailboxes";
import { cleanPreview, extractCode, extractLinks } from "../mailboxes/parse";
import {
  decodeLogsCursor,
  encodeLogsCursor,
} from "../pagination/logPagination";
import {
  getAuthContext,
  jsonToolResult,
  requireScope,
  serviceToolResult,
  toolError,
} from "./context";
import { mailboxIdInput, requireOwnedMailbox } from "./mailboxContext";
import { mcpWatchLimiter, mcpWatchTimeoutMs } from "./watchLimit";

const serializeMessage = (message: MailMessageSummary) => ({
  ...message,
  preview: cleanPreview(message.preview),
  code: extractCode(message.subject, message.preview),
});

const messageQueryInput = z
  .string()
  .trim()
  .max(200)
  .optional()
  .describe(
    "Only messages whose sender, recipients or subject contain this text, case-insensitive.",
  );

export const registerMailMessageTools = (server: McpServer) => {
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
      const page = listMailboxMessages(mailboxId, {
        folder,
        query,
        limit,
        cursor,
      });
      return serviceToolResult(page, ({ messages, nextCursor }) => ({
        messages: messages.map(serializeMessage),
        nextCursor,
      }));
    },
  );

  server.registerTool(
    "read_message",
    {
      title: "Read Message",
      description:
        "Read one message: sender, recipients, subject, text body, the verification code and the links it contains. Marks it read when the key may change mailboxes.",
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
      const loaded = await readMailMessageWithCode(mailboxId, messageId, {
        withInlineImages: includeHtml,
      });
      if (loaded === undefined) {
        return toolError("Message not found");
      }
      const { message, code } = loaded;
      const read =
        message.read ||
        (hasApiKeyScope(auth.apiKey, "mailboxes:write") &&
          setMailMessageRead(mailboxId, messageId, true));
      const { headers, html, preview: _preview, ...rest } = message;
      return jsonToolResult({
        message: {
          ...rest,
          read,
          code,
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
      const decodedCursor =
        cursor === undefined ? undefined : decodeLogsCursor(cursor);
      if (cursor !== undefined && decodedCursor === undefined) {
        return toolError("Invalid cursor");
      }
      const afterSeq =
        decodedCursor?.seq ?? latestMailMessageSeq(mailboxId, "inbound");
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
};
