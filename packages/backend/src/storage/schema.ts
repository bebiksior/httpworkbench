import type {
  InstanceRoute,
  LogType,
  MailDirection,
  PhoneProviderId,
  UserNoticeKind,
} from "shared";
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import type { RawMailEncoding } from "./rawMail";

export const users = sqliteTable(
  "users",
  {
    id: text("id").primaryKey(),
    googleId: text("googleId"),
    createdAt: integer("createdAt", { mode: "number" }).notNull(),
  },
  (table) => [uniqueIndex("users_googleId_unique").on(table.googleId)],
);

export const localCredentials = sqliteTable(
  "localCredentials",
  {
    userId: text("userId")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    username: text("username").notNull(),
    passwordHash: text("passwordHash").notNull(),
    revision: integer("revision").notNull(),
  },
  (table) => [
    uniqueIndex("localCredentials_username_unique").on(table.username),
  ],
);

export const instances = sqliteTable(
  "instances",
  {
    id: text("id").primaryKey(),
    ownerId: text("ownerId").notNull(),
    createdAt: integer("createdAt", { mode: "number" }).notNull(),
    expiresAt: integer("expiresAt", { mode: "number" }),
    label: text("label"),
    isPublic: integer("isPublic", { mode: "boolean" }).notNull(),
    isLocked: integer("isLocked", { mode: "boolean" }).notNull(),
    raw: text("raw").notNull(),
    routesJson: text("routesJson", { mode: "json" })
      .$type<InstanceRoute[]>()
      .notNull()
      .default([]),
    createdByApiKeyId: text("createdByApiKeyId"),
  },
  (table) => [
    index("instances_by_owner_createdAt_id").on(
      table.ownerId,
      table.createdAt,
      table.id,
    ),
    index("instances_by_expiration").on(table.expiresAt),
  ],
);

export const webhooks = sqliteTable(
  "webhooks",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    url: text("url").notNull(),
    message: text("message"),
    ownerId: text("ownerId").notNull(),
    createdAt: integer("createdAt", { mode: "number" }).notNull(),
  },
  (table) => [index("webhooks_by_owner").on(table.ownerId)],
);

export const apiKeys = sqliteTable(
  "apiKeys",
  {
    id: text("id").primaryKey(),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    prefix: text("prefix").notNull(),
    secretHash: text("secretHash").notNull(),
    scopesJson: text("scopesJson").notNull(),
    createdAt: integer("createdAt", { mode: "number" }).notNull(),
    lastUsedAt: integer("lastUsedAt", { mode: "number" }),
    expiresAt: integer("expiresAt", { mode: "number" }),
  },
  (table) => [
    uniqueIndex("apiKeys_prefix_unique").on(table.prefix),
    index("apiKeys_by_user_createdAt").on(table.userId, table.createdAt),
  ],
);

export const instanceWebhooks = sqliteTable(
  "instanceWebhooks",
  {
    instanceId: text("instanceId")
      .notNull()
      .references(() => instances.id, { onDelete: "cascade" }),
    webhookId: text("webhookId")
      .notNull()
      .references(() => webhooks.id, { onDelete: "cascade" }),
    position: integer("position", { mode: "number" }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.instanceId, table.position] }),
    uniqueIndex("instanceWebhooks_instance_webhook_unique").on(
      table.instanceId,
      table.webhookId,
    ),
  ],
);

export const logs = sqliteTable(
  "logs",
  {
    seq: integer("seq").primaryKey({ autoIncrement: true }),
    id: text("id").notNull(),
    instanceId: text("instanceId")
      .notNull()
      .references(() => instances.id, { onDelete: "cascade" }),
    type: text("type", { enum: ["dns", "http", "smtp"] })
      .$type<LogType>()
      .notNull(),
    timestamp: integer("timestamp", { mode: "number" }).notNull(),
    address: text("address").notNull(),
    raw: text("raw").notNull(),
    route: text("route"),
  },
  (table) => [
    index("logs_by_instance_timestamp_id").on(
      table.instanceId,
      table.timestamp,
      table.id,
    ),
    index("logs_by_instance_seq").on(table.instanceId, table.seq),
  ],
);

export const instanceModerations = sqliteTable("instanceModerations", {
  instanceId: text("instanceId")
    .primaryKey()
    .references(() => instances.id, { onDelete: "cascade" }),
  window5mStartMs: integer("window5mStartMs", { mode: "number" }).notNull(),
  requestsInWindow5m: integer("requestsInWindow5m", {
    mode: "number",
  }).notNull(),
  strikeCommittedForWindow: integer("strikeCommittedForWindow", {
    mode: "boolean",
  }).notNull(),
  strikeTimestampsJson: text("strikeTimestampsJson", { mode: "json" })
    .$type<number[]>()
    .notNull(),
  discordMutedUntilMs: integer("discordMutedUntilMs", { mode: "number" }),
  window15mStartMs: integer("window15mStartMs", { mode: "number" }).notNull(),
  requestsInWindow15m: integer("requestsInWindow15m", {
    mode: "number",
  }).notNull(),
  lastMinuteBucketStartMs: integer("lastMinuteBucketStartMs", {
    mode: "number",
  }).notNull(),
  requestsInCurrentMinute: integer("requestsInCurrentMinute", {
    mode: "number",
  }).notNull(),
});

export const userNotices = sqliteTable(
  "userNotices",
  {
    id: text("id").primaryKey(),
    userId: text("userId").notNull(),
    kind: text("kind", { enum: ["instance_removed_noise"] })
      .$type<UserNoticeKind>()
      .notNull(),
    instanceId: text("instanceId").notNull(),
    instanceLabel: text("instanceLabel"),
    requestsInWindow15m: integer("requestsInWindow15m", { mode: "number" }),
    createdAt: integer("createdAt", { mode: "number" }).notNull(),
    acknowledgedAt: integer("acknowledgedAt", { mode: "number" }),
  },
  (table) => [
    index("userNotices_by_user_createdAt").on(table.userId, table.createdAt),
  ],
);

export const mailboxes = sqliteTable(
  "mailboxes",
  {
    id: text("id").primaryKey(),
    ownerId: text("ownerId").notNull(),
    localPart: text("localPart").notNull(),
    label: text("label"),
    createdAt: integer("createdAt", { mode: "number" }).notNull(),
    expiresAt: integer("expiresAt", { mode: "number" }),
    isLocked: integer("isLocked", { mode: "boolean" }).notNull().default(false),
    isPublic: integer("isPublic", { mode: "boolean" }).notNull().default(false),
  },
  (table) => [
    index("mailboxes_by_owner").on(table.ownerId),
    index("mailboxes_by_expiration").on(table.expiresAt),
  ],
);

export const mailMessages = sqliteTable(
  "mailMessages",
  {
    seq: integer("seq").primaryKey({ autoIncrement: true }),
    id: text("id").notNull(),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailboxes.id, { onDelete: "cascade" }),
    direction: text("direction", { enum: ["inbound", "outbound"] })
      .$type<MailDirection>()
      .notNull(),
    timestamp: integer("timestamp", { mode: "number" }).notNull(),
    isRead: integer("isRead", { mode: "boolean" }).notNull(),
    fromName: text("fromName"),
    fromAddress: text("fromAddress"),
    toJson: text("toJson", { mode: "json" }).$type<string[]>().notNull(),
    subject: text("subject").notNull(),
    preview: text("preview").notNull(),
    attachmentCount: integer("attachmentCount", { mode: "number" }).notNull(),
    sizeBytes: integer("sizeBytes", { mode: "number" }).notNull(),
    messageId: text("messageId"),
    mailFrom: text("mailFrom").notNull(),
    rcptToJson: text("rcptToJson", { mode: "json" })
      .$type<string[]>()
      .notNull(),
    clientAddress: text("clientAddress"),
    raw: text("raw").notNull(),
    rawEncoding: text("rawEncoding", { enum: ["utf8", "latin1"] })
      .$type<RawMailEncoding>()
      .notNull()
      .default("utf8"),
  },
  (table) => [
    uniqueIndex("mailMessages_id_unique").on(table.id),
    index("mailMessages_by_mailbox_direction_seq_read_timestamp").on(
      table.mailboxId,
      table.direction,
      table.seq,
      table.isRead,
      table.timestamp,
    ),
    index("mailMessages_by_mailbox_seq").on(table.mailboxId, table.seq),
  ],
);

export const phoneProviders = sqliteTable(
  "phoneProviders",
  {
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").$type<PhoneProviderId>().notNull(),
    credentialsCiphertext: text("credentialsCiphertext").notNull(),
    createdAt: integer("createdAt", { mode: "number" }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.provider] })],
);

export const schema = {
  users,
  localCredentials,
  instances,
  webhooks,
  apiKeys,
  instanceWebhooks,
  logs,
  instanceModerations,
  userNotices,
  mailboxes,
  mailMessages,
  phoneProviders,
};
