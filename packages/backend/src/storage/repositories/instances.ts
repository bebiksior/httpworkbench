import {
  GUEST_OWNER_ID,
  type Instance,
  type InstanceInput,
  type InstanceRoute,
} from "shared";
import { InstanceSchema } from "shared";
import { and, asc, count, eq, gt, isNull, or } from "drizzle-orm";
import { getDb } from "../db";
import { toDomainInstance, toInstanceRow } from "../records";
import { instances, instanceWebhooks } from "../schema";

export const activeInstanceCondition = (now: number) =>
  or(isNull(instances.expiresAt), gt(instances.expiresAt, now));

type WebhookMutationStore = Pick<ReturnType<typeof getDb>, "delete" | "insert">;

const getActiveInstanceById = (
  id: string,
  now: number,
): Instance | undefined => {
  const row = getDb()
    .select()
    .from(instances)
    .where(and(eq(instances.id, id), activeInstanceCondition(now)))
    .get();
  return row === undefined
    ? undefined
    : toDomainInstance(row, getWebhookIdsForInstance(id));
};

const replaceInstanceWebhooks = (
  database: WebhookMutationStore,
  instanceId: string,
  webhookIds: string[],
) => {
  database
    .delete(instanceWebhooks)
    .where(eq(instanceWebhooks.instanceId, instanceId))
    .run();
  webhookIds.forEach((webhookId, position) => {
    database
      .insert(instanceWebhooks)
      .values({ instanceId, webhookId, position })
      .run();
  });
};

export function addInstance(instance: InstanceInput): Instance {
  const parsed = InstanceSchema.parse(instance);
  getDb().transaction(
    (tx) => {
      tx.insert(instances).values(toInstanceRow(parsed)).run();
      replaceInstanceWebhooks(tx, parsed.id, parsed.webhookIds);
    },
    { behavior: "immediate" },
  );
  return parsed;
}

export function addGuestInstance(instance: InstanceInput): Instance {
  const parsed = InstanceSchema.parse(instance);
  if (parsed.ownerId !== GUEST_OWNER_ID || parsed.webhookIds.length !== 0) {
    throw new Error("Invalid guest instance");
  }
  getDb().insert(instances).values(toInstanceRow(parsed)).run();
  return parsed;
}

export function countActiveInstancesByOwner(ownerId: string): number {
  return (
    getDb()
      .select({ count: count() })
      .from(instances)
      .where(
        and(
          eq(instances.ownerId, ownerId),
          activeInstanceCondition(Date.now()),
        ),
      )
      .get()?.count ?? 0
  );
}

export function getInstanceById(id: string): Instance | undefined {
  return getActiveInstanceById(id, Date.now());
}

export type ServableInstance = {
  id: string;
  raw: string;
  routes: InstanceRoute[];
};

export type InstanceAccessMetadata = Pick<
  Instance,
  "id" | "ownerId" | "createdAt" | "public"
>;

export function getServableInstanceById(
  id: string,
): ServableInstance | undefined {
  return getDb()
    .select({
      id: instances.id,
      raw: instances.raw,
      routes: instances.routesJson,
    })
    .from(instances)
    .where(and(eq(instances.id, id), activeInstanceCondition(Date.now())))
    .get();
}

export function hasActiveInstance(id: string): boolean {
  return (
    getDb()
      .select({ id: instances.id })
      .from(instances)
      .where(and(eq(instances.id, id), activeInstanceCondition(Date.now())))
      .get() !== undefined
  );
}

export function getInstanceAccessMetadata(
  id: string,
): InstanceAccessMetadata | undefined {
  return getDb()
    .select({
      id: instances.id,
      ownerId: instances.ownerId,
      createdAt: instances.createdAt,
      public: instances.isPublic,
    })
    .from(instances)
    .where(and(eq(instances.id, id), activeInstanceCondition(Date.now())))
    .get();
}

export function getWebhookIdsForInstance(instanceId: string): string[] {
  return getDb()
    .select({ webhookId: instanceWebhooks.webhookId })
    .from(instanceWebhooks)
    .where(eq(instanceWebhooks.instanceId, instanceId))
    .orderBy(asc(instanceWebhooks.position))
    .all()
    .map(({ webhookId }) => webhookId);
}

export function getActiveWebhookIdsForInstance(
  instanceId: string,
  now = Date.now(),
): string[] {
  return getDb()
    .select({ webhookId: instanceWebhooks.webhookId })
    .from(instanceWebhooks)
    .innerJoin(instances, eq(instances.id, instanceWebhooks.instanceId))
    .where(
      and(
        eq(instanceWebhooks.instanceId, instanceId),
        activeInstanceCondition(now),
      ),
    )
    .orderBy(asc(instanceWebhooks.position))
    .all()
    .map(({ webhookId }) => webhookId);
}

export function updateInstance(
  id: string,
  updater: (instance: Instance) => Instance,
): Instance | undefined {
  const current = getActiveInstanceById(id, Date.now());
  if (current === undefined) {
    return undefined;
  }

  const updated = updater(current);
  const parsed = InstanceSchema.parse(updated);
  getDb().transaction(
    (tx) => {
      tx.update(instances)
        .set(toInstanceRow(parsed))
        .where(eq(instances.id, id))
        .run();
      replaceInstanceWebhooks(tx, id, parsed.webhookIds);
    },
    { behavior: "immediate" },
  );
  return parsed;
}

export function deleteInstance(id: string): void {
  getDb().delete(instances).where(eq(instances.id, id)).run();
}
