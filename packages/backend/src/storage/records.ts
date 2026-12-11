import {
  InstanceModerationSchema,
  InstanceSchema,
  InstanceSummarySchema,
  UserNoticeSchema,
  WebhookSchema,
  type Instance,
  type InstanceModeration,
  type InstanceSummary,
  type UserNotice,
  type Webhook,
} from "shared";
import {
  instanceModerations,
  instances,
  userNotices,
  webhooks,
} from "./schema";

type InstanceRow = typeof instances.$inferSelect;
type InstanceSummaryRow = Omit<InstanceRow, "raw" | "routesJson">;
type InstanceInsertRow = typeof instances.$inferInsert;
type ModerationRow = typeof instanceModerations.$inferSelect;
type ModerationInsertRow = typeof instanceModerations.$inferInsert;
type UserNoticeInsertRow = typeof userNotices.$inferInsert;
type UserNoticeRow = typeof userNotices.$inferSelect;
type WebhookInsertRow = typeof webhooks.$inferInsert;
type WebhookRow = typeof webhooks.$inferSelect;

const instanceFields = (row: InstanceSummaryRow) => ({
  id: row.id,
  ownerId: row.ownerId,
  createdAt: row.createdAt,
  expiresAt: row.expiresAt ?? undefined,
  label: row.label ?? undefined,
  public: row.isPublic,
  locked: row.isLocked,
  createdByApiKeyId: row.createdByApiKeyId ?? undefined,
});

export const toDomainInstance = (
  row: InstanceRow,
  webhookIds: string[],
): Instance =>
  InstanceSchema.parse({
    ...instanceFields(row),
    webhookIds,
    raw: row.raw,
    routes: row.routesJson,
  });

export const toDomainInstanceSummary = (
  row: InstanceSummaryRow & { logCount: number },
): InstanceSummary =>
  InstanceSummarySchema.parse({
    ...instanceFields(row),
    logCount: row.logCount,
  });

export const toInstanceRow = (instance: Instance): InstanceInsertRow => ({
  id: instance.id,
  ownerId: instance.ownerId,
  createdAt: instance.createdAt,
  expiresAt: instance.expiresAt ?? null,
  label: instance.label ?? null,
  isPublic: instance.public,
  isLocked: instance.locked,
  raw: instance.raw,
  routesJson: instance.routes,
  createdByApiKeyId: instance.createdByApiKeyId ?? null,
});

export const toDomainWebhook = (row: WebhookRow): Webhook =>
  WebhookSchema.parse({ ...row, message: row.message ?? undefined });

export const toWebhookRow = (webhook: Webhook): WebhookInsertRow => {
  const parsed = WebhookSchema.parse(webhook);
  return { ...parsed, message: parsed.message ?? null };
};

export const toDomainModeration = ({
  strikeTimestampsJson,
  discordMutedUntilMs,
  ...fields
}: ModerationRow): InstanceModeration =>
  InstanceModerationSchema.parse({
    ...fields,
    strikeTimestampsMs: strikeTimestampsJson,
    discordMutedUntilMs: discordMutedUntilMs ?? undefined,
  });

export const toModerationRow = (
  moderation: InstanceModeration,
): ModerationInsertRow => {
  const { strikeTimestampsMs, discordMutedUntilMs, ...fields } =
    InstanceModerationSchema.parse(moderation);
  return {
    ...fields,
    strikeTimestampsJson: strikeTimestampsMs,
    discordMutedUntilMs: discordMutedUntilMs ?? null,
  };
};

export const toDomainUserNotice = (row: UserNoticeRow): UserNotice =>
  UserNoticeSchema.parse({
    ...row,
    instanceLabel: row.instanceLabel ?? undefined,
    requestsInWindow15m: row.requestsInWindow15m ?? undefined,
    acknowledgedAt: row.acknowledgedAt ?? undefined,
  });

export const toUserNoticeRow = (notice: UserNotice): UserNoticeInsertRow => {
  const parsed = UserNoticeSchema.parse(notice);
  return {
    ...parsed,
    instanceLabel: parsed.instanceLabel ?? null,
    requestsInWindow15m: parsed.requestsInWindow15m ?? null,
    acknowledgedAt: parsed.acknowledgedAt ?? null,
  };
};
