import { GUEST_OWNER_ID, type InstanceModeration } from "shared";
import { and, eq, sql } from "drizzle-orm";
import { abusePolicy, instanceRemoval } from "../../config/abuse";
import { preparedStatement, type DbTransaction } from "../db";
import {
  toDomainModeration,
  toModerationRow,
  toUserNoticeRow,
} from "../records";
import { instanceModerations, instances, userNotices } from "../schema";
import { activeInstanceCondition } from "./instances";

const pruneStrikeTimestamps = (timestamps: number[], now: number) => {
  const cutoff = now - abusePolicy.strikeTimestampsMaxAgeMs;
  return timestamps.filter((t) => t >= cutoff);
};

const defaultModeration = (
  instanceId: string,
  now: number,
): InstanceModeration => ({
  instanceId,
  window5mStartMs: now,
  requestsInWindow5m: 0,
  strikeCommittedForWindow: false,
  strikeTimestampsMs: [],
  window15mStartMs: now,
  requestsInWindow15m: 0,
  lastMinuteBucketStartMs: now,
  requestsInCurrentMinute: 0,
});

const moderationStatement = preparedStatement((db) =>
  db
    .select()
    .from(instanceModerations)
    .where(eq(instanceModerations.instanceId, sql.placeholder("instanceId")))
    .prepare(),
);

const deleteModerationStatement = preparedStatement((db) =>
  db
    .delete(instanceModerations)
    .where(eq(instanceModerations.instanceId, sql.placeholder("instanceId")))
    .prepare(),
);

const excluded = (column: string) => sql.raw(`excluded."${column}"`);

const upsertModerationStatement = preparedStatement((db) =>
  db
    .insert(instanceModerations)
    .values({
      instanceId: sql.placeholder("instanceId"),
      window5mStartMs: sql.placeholder("window5mStartMs"),
      requestsInWindow5m: sql.placeholder("requestsInWindow5m"),
      strikeCommittedForWindow: sql.placeholder("strikeCommittedForWindow"),
      strikeTimestampsJson: sql.placeholder("strikeTimestampsJson"),
      discordMutedUntilMs: sql.placeholder("discordMutedUntilMs"),
      window15mStartMs: sql.placeholder("window15mStartMs"),
      requestsInWindow15m: sql.placeholder("requestsInWindow15m"),
      lastMinuteBucketStartMs: sql.placeholder("lastMinuteBucketStartMs"),
      requestsInCurrentMinute: sql.placeholder("requestsInCurrentMinute"),
    })
    .onConflictDoUpdate({
      target: instanceModerations.instanceId,
      set: {
        window5mStartMs: excluded("window5mStartMs"),
        requestsInWindow5m: excluded("requestsInWindow5m"),
        strikeCommittedForWindow: excluded("strikeCommittedForWindow"),
        strikeTimestampsJson: excluded("strikeTimestampsJson"),
        discordMutedUntilMs: excluded("discordMutedUntilMs"),
        window15mStartMs: excluded("window15mStartMs"),
        requestsInWindow15m: excluded("requestsInWindow15m"),
        lastMinuteBucketStartMs: excluded("lastMinuteBucketStartMs"),
        requestsInCurrentMinute: excluded("requestsInCurrentMinute"),
      },
    })
    .prepare(),
);

const activeInstanceStateStatement = preparedStatement((db) =>
  db
    .select({
      ownerId: instances.ownerId,
      label: instances.label,
      isLocked: instances.isLocked,
    })
    .from(instances)
    .where(
      and(
        eq(instances.id, sql.placeholder("instanceId")),
        activeInstanceCondition(sql.placeholder("now")),
      ),
    )
    .prepare(),
);

const getModerationByInstanceId = (
  instanceId: string,
): InstanceModeration | undefined => {
  const row = moderationStatement().get({ instanceId });
  return row === undefined ? undefined : toDomainModeration(row);
};

export const recordRequestAndMaybeTombstoneInTransaction = (
  tx: DbTransaction,
  instanceId: string,
  now: number,
): "counted" | "tombstoned" | "inactive" => {
  const instance = activeInstanceStateStatement().get({ instanceId, now });
  if (instance === undefined) {
    deleteModerationStatement().run({ instanceId });
    return "inactive";
  }

  const moderation =
    getModerationByInstanceId(instanceId) ?? defaultModeration(instanceId, now);

  if (now >= moderation.lastMinuteBucketStartMs + abusePolicy.minuteBucketMs) {
    moderation.lastMinuteBucketStartMs = now;
    moderation.requestsInCurrentMinute = 0;
  }

  if (now >= moderation.window5mStartMs + abusePolicy.window5mMs) {
    moderation.window5mStartMs = now;
    moderation.requestsInWindow5m = 0;
    moderation.strikeCommittedForWindow = false;
  }

  if (now >= moderation.window15mStartMs + abusePolicy.window15mMs) {
    moderation.window15mStartMs = now;
    moderation.requestsInWindow15m = 0;
  }

  moderation.requestsInCurrentMinute += 1;
  moderation.requestsInWindow5m += 1;
  moderation.requestsInWindow15m += 1;

  if (
    moderation.requestsInCurrentMinute >=
    abusePolicy.discordMuteThresholdPerMinute
  ) {
    moderation.discordMutedUntilMs = now + abusePolicy.discordMuteDurationMs;
  } else if (
    moderation.discordMutedUntilMs !== undefined &&
    now >= moderation.discordMutedUntilMs
  ) {
    moderation.discordMutedUntilMs = undefined;
  }

  moderation.strikeTimestampsMs = pruneStrikeTimestamps(
    moderation.strikeTimestampsMs,
    now,
  );
  if (
    moderation.requestsInWindow5m >= abusePolicy.strikeRequestThreshold5m &&
    !moderation.strikeCommittedForWindow
  ) {
    moderation.strikeCommittedForWindow = true;
    moderation.strikeTimestampsMs.push(now);
  }

  const shouldTombstone =
    moderation.requestsInWindow5m >= abusePolicy.immediateTombstoneRequests5m ||
    moderation.requestsInWindow15m >=
      abusePolicy.immediateTombstoneRequests15m ||
    moderation.strikeTimestampsMs.length >= abusePolicy.strikesForTombstone;

  if (shouldTombstone && instanceRemoval.enabled && !instance.isLocked) {
    if (instance.ownerId !== GUEST_OWNER_ID) {
      const notice = toUserNoticeRow({
        id: crypto.randomUUID(),
        userId: instance.ownerId,
        kind: "instance_removed_noise",
        instanceId,
        instanceLabel: instance.label ?? undefined,
        requestsInWindow15m: moderation.requestsInWindow15m,
        createdAt: now,
      });
      tx.insert(userNotices).values(notice).run();
    }

    tx.delete(instances).where(eq(instances.id, instanceId)).run();
    return "tombstoned";
  }

  upsertModerationStatement().run(toModerationRow(moderation));
  return "counted";
};

export function isDiscordMutedForInstance(
  instanceId: string,
  now: number,
): boolean {
  const moderation = getModerationByInstanceId(instanceId);
  if (moderation?.discordMutedUntilMs === undefined) {
    return false;
  }
  return now < moderation.discordMutedUntilMs;
}
