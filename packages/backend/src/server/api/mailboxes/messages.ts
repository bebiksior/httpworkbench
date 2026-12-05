import { Elysia, status } from "elysia";
import { z } from "zod";
import {
  MailFolderSchema,
  SendMailSchema,
  SendRawMailSchema,
  SetMailMessageReadSchema,
  folderDirection,
} from "shared";
import {
  clearMailMessages,
  deleteMailMessage,
  getMailMessage,
  setMailMessageRead,
} from "../../../storage";
import { authPlugin } from "../../auth";
import {
  getOwnedMailbox,
  listMailboxMessages,
  readMailAttachment,
  readMailMessage,
  sendMailFromMailbox,
  sendRawMailFromMailbox,
} from "../../mailboxes";
import { loadReadableMailbox, publicReadNote } from "./access";
import { errorResponse, respond } from "../serviceResponse";

const MessagesQuerySchema = z.object({
  folder: MailFolderSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  cursor: z.string().max(256).optional(),
});

const ClearMessagesQuerySchema = z.object({
  folder: MailFolderSchema.optional(),
});

const AttachmentParamsSchema = z.object({
  id: z.string(),
  messageId: z.string(),
  index: z.coerce.number().int().min(0),
});

const messageNotFound = () => status(404, { error: "Message not found" });

const untrustedContentHeaders = {
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "sandbox",
};

export const mailMessagesRoutes = new Elysia({ name: "routes/mailMessages" })
  .use(authPlugin)
  .get(
    "/api/mailboxes/:id/messages",
    async ({ params, query, request, cookie }) => {
      const loaded = await loadReadableMailbox(params.id, request, cookie);
      if (!loaded.ok) {
        return loaded.res;
      }
      return respond(
        listMailboxMessages(params.id, {
          folder: query.folder ?? "inbox",
          limit: query.limit ?? 50,
          cursor: query.cursor,
        }),
      );
    },
    {
      query: MessagesQuerySchema,
      detail: {
        tags: ["Mailboxes"],
        summary: "List messages",
        description: `List inbox or sent messages, newest first. Page with nextCursor. ${publicReadNote}`,
      },
    },
  )
  .delete(
    "/api/mailboxes/:id/messages",
    ({ params, query, user }) => {
      const owned = getOwnedMailbox(params.id, user.id);
      if (!owned.ok) {
        return errorResponse(owned.error);
      }
      clearMailMessages(
        params.id,
        query.folder === undefined ? undefined : folderDirection(query.folder),
      );
      return { message: "Messages cleared" };
    },
    {
      scope: "mailboxes:write",
      query: ClearMessagesQuerySchema,
      detail: {
        tags: ["Mailboxes"],
        summary: "Clear messages",
        description:
          "Delete every message in a folder, or in the whole mailbox.",
      },
    },
  )
  .post(
    "/api/mailboxes/:id/send",
    async ({ params, body, user }) => {
      const owned = getOwnedMailbox(params.id, user.id);
      if (!owned.ok) {
        return errorResponse(owned.error);
      }
      return respond(await sendMailFromMailbox(owned.value, body), true);
    },
    {
      scope: "mailboxes:send",
      body: SendMailSchema,
      detail: {
        tags: ["Mailboxes"],
        summary: "Send an email",
        description:
          "Send a message from the mailbox address. inReplyTo is the id of a message in this mailbox to reply to. Attachments are base64-encoded.",
      },
    },
  )
  .post(
    "/api/mailboxes/:id/send-raw",
    async ({ params, body, user }) => {
      const owned = getOwnedMailbox(params.id, user.id);
      if (!owned.ok) {
        return errorResponse(owned.error);
      }
      return respond(await sendRawMailFromMailbox(owned.value, body), true);
    },
    {
      scope: "mailboxes:send",
      body: SendRawMailSchema,
      detail: {
        tags: ["Mailboxes"],
        summary: "Send a raw MIME message",
        description:
          "Send a complete RFC 5322 message unchanged, for testing MIME and attachment parsing. The From header must be an address at the mailbox host. Line endings are normalized to CRLF.",
      },
    },
  )
  .get(
    "/api/mailboxes/:id/messages/:messageId",
    async ({ params, request, cookie }) => {
      const loaded = await loadReadableMailbox(params.id, request, cookie);
      if (!loaded.ok) {
        return loaded.res;
      }
      return (
        (await readMailMessage(params.id, params.messageId)) ??
        messageNotFound()
      );
    },
    {
      detail: {
        tags: ["Mailboxes"],
        summary: "Read a message",
        description: `Read a parsed message with its text, HTML, headers and attachment list. ${publicReadNote}`,
      },
    },
  )
  .patch(
    "/api/mailboxes/:id/messages/:messageId",
    ({ params, body, user }) => {
      const owned = getOwnedMailbox(params.id, user.id);
      if (!owned.ok) {
        return errorResponse(owned.error);
      }
      return setMailMessageRead(params.id, params.messageId, body.read)
        ? { read: body.read }
        : messageNotFound();
    },
    {
      scope: "mailboxes:write",
      body: SetMailMessageReadSchema,
      detail: { tags: ["Mailboxes"], summary: "Mark a message read or unread" },
    },
  )
  .delete(
    "/api/mailboxes/:id/messages/:messageId",
    ({ params, user }) => {
      const owned = getOwnedMailbox(params.id, user.id);
      if (!owned.ok) {
        return errorResponse(owned.error);
      }
      return deleteMailMessage(params.id, params.messageId)
        ? { message: "Deleted" }
        : messageNotFound();
    },
    {
      scope: "mailboxes:write",
      detail: { tags: ["Mailboxes"], summary: "Delete a message" },
    },
  )
  .get(
    "/api/mailboxes/:id/messages/:messageId/raw",
    async ({ params, request, cookie }) => {
      const loaded = await loadReadableMailbox(params.id, request, cookie);
      if (!loaded.ok) {
        return loaded.res;
      }
      const stored = getMailMessage(params.id, params.messageId);
      if (stored === undefined) {
        return messageNotFound();
      }
      return new Response(stored.raw, {
        headers: {
          ...untrustedContentHeaders,
          "Content-Type":
            stored.rawEncoding === "utf8"
              ? "text/plain; charset=utf-8"
              : "text/plain",
        },
      });
    },
    {
      detail: {
        tags: ["Mailboxes"],
        summary: "Read message source",
        description: `The message exactly as received or sent. ${publicReadNote}`,
      },
    },
  )
  .get(
    "/api/mailboxes/:id/messages/:messageId/attachments/:index",
    async ({ params, request, cookie }) => {
      const loaded = await loadReadableMailbox(params.id, request, cookie);
      if (!loaded.ok) {
        return loaded.res;
      }
      const attachment = await readMailAttachment(
        params.id,
        params.messageId,
        params.index,
      );
      if (attachment === undefined) {
        return status(404, { error: "Attachment not found" });
      }
      const filename = attachment.filename.replace(/[^\w.-]+/g, "_");
      return new Response(attachment.content, {
        headers: {
          ...untrustedContentHeaders,
          "Content-Type": "application/octet-stream",
          "Content-Disposition": `attachment; filename="${filename}"`,
        },
      });
    },
    {
      params: AttachmentParamsSchema,
      detail: {
        tags: ["Mailboxes"],
        summary: "Download an attachment",
        description: publicReadNote,
      },
    },
  );
