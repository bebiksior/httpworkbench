import {
  GUEST_OWNER_ID,
  type Instance,
  type InstanceInput,
  type InstanceRoute,
} from "shared";
import { InstanceSchema } from "shared";
import {
  and,
  asc,
  count,
  eq,
  gt,
  isNull,
  or,
  sql,
  type Placeholder,
} from "drizzle-orm";
import { getDb, preparedStatement } from "../db";
import { toDomainInstance, toInstanceRow } from "../records";
import { instances, instanceWebhooks } from "../schema";

export const activeInstanceCondition = (now: number | Placeholder) =>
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
  forgetServableInstance(parsed.id);
  return parsed;
}

export function addGuestInstance(instance: InstanceInput): Instance {
  const parsed = InstanceSchema.parse(instance);
  if (parsed.ownerId !== GUEST_OWNER_ID || parsed.webhookIds.length !== 0) {
    throw new Error("Invalid guest instance");
  }
  getDb().insert(instances).values(toInstanceRow(parsed)).run();
  forgetServableInstance(parsed.id);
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

const activeByIdCondition = and(
  eq(instances.id, sql.placeholder("id")),
  activeInstanceCondition(sql.placeholder("now")),
);

const activeInstanceIdStatement = preparedStatement((db) =>
  db
    .select({ id: instances.id })
    .from(instances)
    .where(activeByIdCondition)
    .prepare(),
);

const servableInstanceStatement = preparedStatement((db) =>
  db
    .select({
      id: instances.id,
      raw: instances.raw,
      routes: instances.routesJson,
    })
    .from(instances)
    .where(eq(instances.id, sql.placeholder("id")))
    .prepare(),
);

const instanceAccessMetadataStatement = preparedStatement((db) =>
  db
    .select({
      id: instances.id,
      ownerId: instances.ownerId,
      createdAt: instances.createdAt,
      public: instances.isPublic,
    })
    .from(instances)
    .where(activeByIdCondition)
    .prepare(),
);

const maxServableCacheBytes = 64 * 1024 * 1024;
const servableCache = new Map<
  string,
  { instance: ServableInstance; size: number }
>();
let servableCacheBytes = 0;
let servableCacheDb: ReturnType<typeof getDb> | undefined;

const forgetServableInstance = (id: string) => {
  const entry = servableCache.get(id);
  if (entry !== undefined) {
    servableCache.delete(id);
    servableCacheBytes -= entry.size;
  }
};

const rememberServableInstance = (instance: ServableInstance) => {
  const size =
    (instance.raw.length +
      instance.routes.reduce((total, route) => total + route.raw.length, 0)) *
    2;
  if (size > maxServableCacheBytes) {
    return;
  }
  for (const [oldestId] of servableCache) {
    if (servableCacheBytes + size <= maxServableCacheBytes) {
      break;
    }
    forgetServableInstance(oldestId);
  }
  servableCache.set(instance.id, { instance, size });
  servableCacheBytes += size;
};

// Every request checks the row is still active, so deletes and expiry need no
// cache invalidation; content changes go through updateInstance, which forgets.
export function getServableInstanceById(
  id: string,
): ServableInstance | undefined {
  const db = getDb();
  if (servableCacheDb !== db) {
    servableCache.clear();
    servableCacheBytes = 0;
    servableCacheDb = db;
  }
  if (activeInstanceIdStatement().get({ id, now: Date.now() }) === undefined) {
    forgetServableInstance(id);
    return undefined;
  }
  const cached = servableCache.get(id);
  if (cached !== undefined) {
    servableCache.delete(id);
    servableCache.set(id, cached);
    return cached.instance;
  }
  const instance = servableInstanceStatement().get({ id });
  if (instance !== undefined) {
    rememberServableInstance(instance);
  }
  return instance;
}

export function hasActiveInstance(id: string): boolean {
  return activeInstanceIdStatement().get({ id, now: Date.now() }) !== undefined;
}

export function getInstanceAccessMetadata(
  id: string,
): InstanceAccessMetadata | undefined {
  return instanceAccessMetadataStatement().get({ id, now: Date.now() });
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

const activeWebhookIdsStatement = preparedStatement((db) =>
  db
    .select({ webhookId: instanceWebhooks.webhookId })
    .from(instanceWebhooks)
    .innerJoin(instances, eq(instances.id, instanceWebhooks.instanceId))
    .where(
      and(
        eq(instanceWebhooks.instanceId, sql.placeholder("instanceId")),
        activeInstanceCondition(sql.placeholder("now")),
      ),
    )
    .orderBy(asc(instanceWebhooks.position))
    .prepare(),
);

export function getActiveWebhookIdsForInstance(
  instanceId: string,
  now = Date.now(),
): string[] {
  return activeWebhookIdsStatement()
    .all({ instanceId, now })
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
  forgetServableInstance(id);
  return parsed;
}

export function deleteInstance(id: string): void {
  getDb().delete(instances).where(eq(instances.id, id)).run();
}
