import { z } from "zod";

export const MAILBOX_LOCAL_PART_PATTERN =
  /^[a-z0-9](?:[a-z0-9._+-]{0,62}[a-z0-9])?$/;

export const MAIL_RECIPIENT_PATTERN =
  // eslint-disable-next-line no-control-regex
  /^[^\s\x00-\x1f\x7f<>()[\]\\,;:@"]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

export const MAX_MAIL_RECIPIENTS = 10;
export const MAIL_BODY_LIMIT_CHARS = 100_000;
export const MAIL_SIZE_LIMIT_BYTES = 1024 * 1024;
export const MAX_MAIL_ATTACHMENTS = 10;

export const MAIL_CONTENT_TYPE_PATTERN = /^[\w!#$&^.+-]+\/[\w!#$&^.+-]+$/;

export const MailboxLocalPartSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(64)
  .regex(MAILBOX_LOCAL_PART_PATTERN, "Use letters, digits, and . _ + -");

const MailboxLabelSchema = z.string().trim().max(100);

export const MailboxSchema = z.object({
  id: z.string(),
  ownerId: z.string(),
  localPart: z.string(),
  address: z.string(),
  label: z.string().optional(),
  createdAt: z.number(),
  expiresAt: z.number().optional(),
  locked: z.boolean(),
  public: z.boolean(),
});

export type Mailbox = z.infer<typeof MailboxSchema>;

export const MailboxSummarySchema = MailboxSchema.extend({
  messageCount: z.number().int().nonnegative(),
  unreadCount: z.number().int().nonnegative(),
  lastMessageAt: z.number().optional(),
});

export type MailboxSummary = z.infer<typeof MailboxSummarySchema>;

export const MailboxesResponseSchema = z.array(MailboxSummarySchema);

export const MailDirectionSchema = z.enum(["inbound", "outbound"]);

export type MailDirection = z.infer<typeof MailDirectionSchema>;

export const MailFolderSchema = z.enum(["inbox", "sent"]);

export type MailFolder = z.infer<typeof MailFolderSchema>;

export const folderDirection = (folder: MailFolder): MailDirection =>
  folder === "sent" ? "outbound" : "inbound";

export const EmailAddressSchema = z.object({
  name: z.string(),
  address: z.string(),
});

export type EmailAddress = z.infer<typeof EmailAddressSchema>;

export const MailMessageSummarySchema = z.object({
  id: z.string(),
  mailboxId: z.string(),
  direction: MailDirectionSchema,
  timestamp: z.number(),
  read: z.boolean(),
  from: EmailAddressSchema.optional(),
  to: z.array(z.string()),
  subject: z.string(),
  preview: z.string(),
  attachmentCount: z.number().int().nonnegative(),
  sizeBytes: z.number().int().nonnegative(),
});

export type MailMessageSummary = z.infer<typeof MailMessageSummarySchema>;

export const MailAttachmentSchema = z.object({
  index: z.number().int().nonnegative(),
  filename: z.string().optional(),
  mimeType: z.string(),
  sizeBytes: z.number().int().nonnegative(),
});

export type MailAttachment = z.infer<typeof MailAttachmentSchema>;

export const MailEnvelopeSchema = z.object({
  mailFrom: z.string(),
  rcptTo: z.array(z.string()),
  clientAddress: z.string().optional(),
});

export const MailMessageSchema = MailMessageSummarySchema.extend({
  cc: z.array(EmailAddressSchema),
  replyTo: z.array(EmailAddressSchema),
  date: z.string().optional(),
  text: z.string().optional(),
  html: z.string().optional(),
  attachments: z.array(MailAttachmentSchema),
  headers: z.array(z.object({ key: z.string(), value: z.string() })),
  envelope: MailEnvelopeSchema,
});

export type MailMessage = z.infer<typeof MailMessageSchema>;

export const MailMessagesPageSchema = z.object({
  messages: z.array(MailMessageSummarySchema),
  nextCursor: z.string().optional(),
});

export type MailMessagesPage = z.infer<typeof MailMessagesPageSchema>;

export const CreateMailboxSchema = z
  .object({
    localPart: MailboxLocalPartSchema.optional(),
    label: MailboxLabelSchema.optional(),
  })
  .strict();

export type CreateMailboxInput = z.infer<typeof CreateMailboxSchema>;

export const UpdateMailboxSchema = z
  .object({
    localPart: MailboxLocalPartSchema.optional(),
    label: MailboxLabelSchema.optional(),
  })
  .strict();

export type UpdateMailboxInput = z.infer<typeof UpdateMailboxSchema>;

export const SetMailboxLockedSchema = z
  .object({ locked: z.boolean() })
  .strict();

export type SetMailboxLockedInput = z.infer<typeof SetMailboxLockedSchema>;

export const SetMailboxPublicSchema = z
  .object({ public: z.boolean() })
  .strict();

export type SetMailboxPublicInput = z.infer<typeof SetMailboxPublicSchema>;

export const ExtendMailboxSchema = z
  .object({
    forever: z
      .boolean()
      .optional()
      .describe("Remove the expiration. Only allowed on self-hosted servers."),
  })
  .strict();

export type ExtendMailboxInput = z.infer<typeof ExtendMailboxSchema>;

export const MailRecipientSchema = z
  .string()
  .trim()
  .max(254)
  .regex(MAIL_RECIPIENT_PATTERN, "Invalid email address")
  .overwrite((address) => {
    const at = address.lastIndexOf("@");
    return `${address.slice(0, at)}@${address.slice(at + 1).toLowerCase()}`;
  });

const MailBodySchema = z.string().max(MAIL_BODY_LIMIT_CHARS);

const MailRecipientsSchema = z
  .array(MailRecipientSchema)
  .min(1)
  .max(MAX_MAIL_RECIPIENTS);

export const MailAttachmentInputSchema = z
  .object({
    filename: z.string().min(1).max(255),
    contentType: z
      .string()
      .max(127)
      .regex(MAIL_CONTENT_TYPE_PATTERN, "Invalid content type")
      .optional()
      .describe("Defaults to application/octet-stream"),
    content: z
      .base64()
      .max(Math.ceil(MAIL_SIZE_LIMIT_BYTES / 3) * 4)
      .describe("Base64-encoded file content"),
  })
  .strict();

export type MailAttachmentInput = z.infer<typeof MailAttachmentInputSchema>;

export const SendMailSchema = z
  .object({
    to: MailRecipientsSchema,
    subject: z.string().max(998),
    text: MailBodySchema,
    html: MailBodySchema.optional(),
    inReplyTo: z.string().min(1).max(100).optional(),
    attachments: z
      .array(MailAttachmentInputSchema)
      .max(MAX_MAIL_ATTACHMENTS)
      .optional(),
  })
  .strict();

export type SendMailInput = z.infer<typeof SendMailSchema>;

export const SendRawMailSchema = z
  .object({
    to: MailRecipientsSchema,
    raw: z
      .string()
      .min(1)
      .max(MAIL_SIZE_LIMIT_BYTES)
      .describe(
        "Complete RFC 5322 message with headers and MIME body, sent as is. Its From header must be an address at the mailbox host.",
      ),
  })
  .strict();

export type SendRawMailInput = z.infer<typeof SendRawMailSchema>;

export const MailRejectionSchema = z.object({
  address: z.string(),
  error: z.string(),
});

export const SendMailResponseSchema = z.object({
  message: MailMessageSummarySchema.optional(),
  saved: z.boolean(),
  rejected: z.array(MailRejectionSchema),
});

export type SendMailResponse = z.infer<typeof SendMailResponseSchema>;

export const SetMailMessageReadSchema = z
  .object({ read: z.boolean() })
  .strict();

export const mailboxAddress = (
  mailbox: Pick<Mailbox, "id" | "localPart">,
  instancesDomain: string,
) => `${mailbox.localPart}@${mailbox.id}.${instancesDomain}`;
