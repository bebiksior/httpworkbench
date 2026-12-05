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
import { createByteLruCache } from "../byteLruCache";
import { getDb, preparedStatement } from "../db";
import { toDomainInstance, toInstanceRow } from "../records";
import { instances, instanceWebhooks } from "../schema";

export const activeInstanceCondition = (now: number | Placeholder) =>
  or(isNull(instances.expiresAt), gt(instances.expiresAt, now));

type InstanceDb = Pick<
  ReturnType<typeof getDb>,
  "select" | "insert" | "update" | "delete"
>;

const readWebhookIds = (database: InstanceDb, instanceId: string): string[] =>
  database
    .select({ webhookId: instanceWebhooks.webhookId })
    .from(instanceWebhooks)
    .where(eq(instanceWebhooks.instanceId, instanceId))
    .orderBy(asc(instanceWebhooks.position))
    .all()
    .map(({ webhookId }) => webhookId);

const getActiveInstanceById = (
  database: InstanceDb,
  id: string,
  now: number,
): Instance | undefined => {
  const row = database
    .select()
    .from(instances)
    .where(and(eq(instances.id, id), activeInstanceCondition(now)))
    .get();
  return row === undefined
    ? undefined
    : toDomainInstance(row, readWebhookIds(database, id));
};

const webhooksEqual = (
  left: readonly string[],
  right: readonly string[],
): boolean =>
  left.length === right.length &&
  left.every((webhookId, index) => webhookId === right[index]);

const replaceInstanceWebhooks = (
  database: InstanceDb,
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
  servableCache.delete(parsed.id);
  return parsed;
}

export function reserveGuestInstance(input: {
  createdAt: number;
  expiresAt: number;
  raw: string;
  maxActive: number;
  generateId: () => string;
}): Instance | undefined {
  const reserved = getDb().transaction(
    (tx) => {
      const activeCount =
        tx
          .select({ count: count() })
          .from(instances)
          .where(
            and(
              eq(instances.ownerId, GUEST_OWNER_ID),
              activeInstanceCondition(Date.now()),
            ),
          )
          .get()?.count ?? 0;
      if (activeCount >= input.maxActive) {
        return undefined;
      }
      const parsed = InstanceSchema.parse({
        id: input.generateId(),
        ownerId: GUEST_OWNER_ID,
        createdAt: input.createdAt,
        expiresAt: input.expiresAt,
        webhookIds: [],
        public: false,
        locked: false,
        raw: input.raw,
      });
      tx.insert(instances).values(toInstanceRow(parsed)).run();
      return parsed;
    },
    { behavior: "immediate" },
  );
  if (reserved !== undefined) {
    servableCache.delete(reserved.id);
  }
  return reserved;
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
  return getActiveInstanceById(getDb(), id, Date.now());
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

const servableCache = createByteLruCache<string, ServableInstance>(
  64 * 1024 * 1024,
);
let servableCacheDb: ReturnType<typeof getDb> | undefined;

const servableInstanceBytes = (instance: ServableInstance) =>
  (instance.id.length +
    instance.raw.length +
    instance.routes.reduce(
      (total, route) =>
        total +
        route.path.length +
        (route.method?.length ?? 0) +
        route.raw.length,
      0,
    )) *
  2;

// Every request checks the row is still active, so deletes and expiry need no
// cache invalidation; content changes go through mutateInstance, which forgets.
export function getServableInstanceById(
  id: string,
): ServableInstance | undefined {
  const db = getDb();
  if (servableCacheDb !== db) {
    servableCache.clear();
    servableCacheDb = db;
  }
  if (activeInstanceIdStatement().get({ id, now: Date.now() }) === undefined) {
    servableCache.delete(id);
    return undefined;
  }
  const cached = servableCache.get(id);
  if (cached !== undefined) {
    return cached;
  }
  const instance = servableInstanceStatement().get({ id });
  if (instance !== undefined) {
    servableCache.set(id, instance, servableInstanceBytes(instance));
  }
  return instance;
}

export function instanceIdExists(id: string): boolean {
  return (
    getDb()
      .select({ id: instances.id })
      .from(instances)
      .where(eq(instances.id, id))
      .get() !== undefined
  );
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
  return readWebhookIds(getDb(), instanceId);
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

export function mutateInstance<TResult>(
  id: string,
  mutate: (current: Instance | undefined) => {
    next?: Instance;
    result: TResult;
  },
): TResult {
  let invalidated = false;
  const outcome = getDb().transaction(
    (tx) => {
      const current = getActiveInstanceById(tx, id, Date.now());
      const decision = mutate(current);
      if (current === undefined || decision.next === undefined) {
        return decision.result;
      }
      const parsed = InstanceSchema.parse(decision.next);
      if (parsed.id !== id) {
        throw new Error("Instance ID cannot change");
      }
      tx.update(instances)
        .set(toInstanceRow(parsed))
        .where(eq(instances.id, id))
        .run();
      if (!webhooksEqual(current.webhookIds, parsed.webhookIds)) {
        replaceInstanceWebhooks(tx, parsed.id, parsed.webhookIds);
      }
      invalidated = true;
      return decision.result;
    },
    { behavior: "immediate" },
  );
  if (invalidated) {
    servableCache.delete(id);
  }
  return outcome;
}

export function updateInstance(
  id: string,
  updater: (instance: Instance) => Instance,
): Instance | undefined {
  return mutateInstance(id, (current) => {
    if (current === undefined) {
      return { result: undefined };
    }
    const next = InstanceSchema.parse(updater(current));
    return { next, result: next };
  });
}

export function deleteInstance(id: string): void {
  getDb().delete(instances).where(eq(instances.id, id)).run();
}
