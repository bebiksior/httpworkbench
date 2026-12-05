import { routeKey, type Instance, type InstanceRoute } from "shared";
import { dnsConfig, instancePolicies } from "../../config";
import {
  addInstance,
  countActiveInstancesByOwner,
  deleteInstance,
  deleteUnlockedInstancesMatching,
  getInstanceAccessMetadata,
  getInstanceById,
  mutateInstance,
  type DeleteMatchingInstancesInput,
  type InstanceAccessMetadata,
} from "../../storage";
import { generateUniqueEntityId } from "../entityId";
import { closeLogStreams } from "./logStream";
import {
  fail,
  validateRaw,
  validateRoutes,
  validateWebhookIds,
  type InstanceServiceResult,
} from "./validation";

export const checkInstanceOwner = <T extends { ownerId: string }>(
  instance: T | undefined,
  ownerId: string,
): InstanceServiceResult<T> => {
  if (instance === undefined) {
    return fail("not_found", "Not found", 404);
  }
  if (instance.ownerId !== ownerId) {
    return fail("forbidden", "Forbidden", 403);
  }
  return { ok: true, value: instance };
};

export const getOwnedInstance = (
  instanceId: string,
  ownerId: string,
): InstanceServiceResult<Instance> =>
  checkInstanceOwner(getInstanceById(instanceId), ownerId);

export const getOwnedInstanceAccess = (
  instanceId: string,
  ownerId: string,
): InstanceServiceResult<InstanceAccessMetadata> =>
  checkInstanceOwner(getInstanceAccessMetadata(instanceId), ownerId);

type CreateInstanceInput = {
  ownerId: string;
  raw: string;
  routes?: InstanceRoute[];
  webhookIds?: string[];
  label?: string;
  ttlMs?: number;
  createdByApiKeyId?: string;
};

const instanceLimitMessage = (limit: number) =>
  `Instance limit reached (${limit} active). Reuse an existing instance instead: tell probes apart with <token>.<id>.${dnsConfig.instancesDomain} hostnames (plain HTTP and DNS) or URL paths (also HTTPS), serve different responses per path, and delete unused instances.`;

export const createInstance = (
  input: CreateInstanceInput,
): InstanceServiceResult<Instance> => {
  const raw = validateRaw(input.raw);
  if (!raw.ok) {
    return raw;
  }

  const routes = validateRoutes(raw.value, input.routes ?? []);
  if (!routes.ok) {
    return routes;
  }

  const webhookIds = validateWebhookIds(input.ownerId, input.webhookIds ?? []);
  if (!webhookIds.ok) {
    return webhookIds;
  }

  const limit = instancePolicies.maxInstancesPerOwner;
  if (
    limit !== undefined &&
    countActiveInstancesByOwner(input.ownerId) >= limit
  ) {
    return fail("instance_limit", instanceLimitMessage(limit), 403);
  }

  const now = Date.now();
  const ttlMs = input.ttlMs ?? instancePolicies.defaultTtlMs;
  const expiresAt = ttlMs === undefined ? undefined : now + ttlMs;

  return {
    ok: true,
    value: addInstance({
      id: generateUniqueEntityId(),
      ownerId: input.ownerId,
      createdAt: now,
      expiresAt,
      webhookIds: webhookIds.value,
      label: input.label,
      public: false,
      locked: false,
      raw: raw.value,
      routes: routes.value,
      createdByApiKeyId: input.createdByApiKeyId,
    }),
  };
};

const updateOwnedInstance = (
  instanceId: string,
  ownerId: string,
  update: (instance: Instance) => InstanceServiceResult<Instance>,
): InstanceServiceResult<Instance> =>
  mutateInstance<InstanceServiceResult<Instance>>(instanceId, (current) => {
    const owned = checkInstanceOwner(current, ownerId);
    if (!owned.ok) {
      return { result: owned };
    }
    const next = update(owned.value);
    if (!next.ok) {
      return { result: next };
    }
    return { next: next.value, result: next };
  });

const updated = (instance: Instance): InstanceServiceResult<Instance> => ({
  ok: true,
  value: instance,
});

type InstanceContentChanges = {
  raw?: string;
  routes?: InstanceRoute[];
  webhookIds?: string[];
};

const withContentChanges = (
  instance: Instance,
  changes: InstanceContentChanges,
): InstanceServiceResult<Instance> => {
  const raw = validateRaw(changes.raw ?? instance.raw);
  if (!raw.ok) {
    return raw;
  }

  const routes = validateRoutes(raw.value, changes.routes ?? instance.routes);
  if (!routes.ok) {
    return routes;
  }

  const webhookIds =
    changes.webhookIds === undefined
      ? ({ ok: true, value: instance.webhookIds } as const)
      : validateWebhookIds(instance.ownerId, changes.webhookIds);
  if (!webhookIds.ok) {
    return webhookIds;
  }

  return updated({
    ...instance,
    raw: raw.value,
    routes: routes.value,
    webhookIds: webhookIds.value,
  });
};

export const replaceInstance = (
  input: InstanceContentChanges & { instanceId: string; ownerId: string },
): InstanceServiceResult<Instance> =>
  updateOwnedInstance(input.instanceId, input.ownerId, (instance) =>
    withContentChanges(instance, input),
  );

export const setInstanceRoute = (input: {
  instanceId: string;
  ownerId: string;
  route: InstanceRoute;
}): InstanceServiceResult<Instance> =>
  updateOwnedInstance(input.instanceId, input.ownerId, (instance) => {
    const key = routeKey(input.route);
    const exists = instance.routes.some((route) => routeKey(route) === key);
    const routes = exists
      ? instance.routes.map((route) =>
          routeKey(route) === key ? input.route : route,
        )
      : [...instance.routes, input.route];
    return withContentChanges(instance, { routes });
  });

export const deleteInstanceRoute = (input: {
  instanceId: string;
  ownerId: string;
  route: Pick<InstanceRoute, "method" | "path">;
}): InstanceServiceResult<Instance> =>
  updateOwnedInstance(input.instanceId, input.ownerId, (instance) => {
    const key = routeKey(input.route);
    const routes = instance.routes.filter((route) => routeKey(route) !== key);
    if (routes.length === instance.routes.length) {
      return fail(
        "not_found",
        `No path response for ${key.replace(/^\* /, "")}`,
        404,
      );
    }
    return withContentChanges(instance, { routes });
  });

const extendedExpiration = (
  expiresAt: number | undefined,
  ttlMs: number,
): number | undefined => {
  if (expiresAt === undefined) {
    return undefined;
  }
  return Math.max(
    expiresAt,
    Date.now() + Math.min(ttlMs, instancePolicies.maxTtlMs),
  );
};

export const extendInstance = (input: {
  instanceId: string;
  ownerId: string;
  ttlMs?: number;
}): InstanceServiceResult<Instance> =>
  updateOwnedInstance(input.instanceId, input.ownerId, (instance) =>
    updated({
      ...instance,
      expiresAt: extendedExpiration(
        instance.expiresAt,
        input.ttlMs ?? instancePolicies.maxTtlMs,
      ),
    }),
  );

export const setInstanceLocked = (input: {
  instanceId: string;
  ownerId: string;
  locked: boolean;
}): InstanceServiceResult<Instance> =>
  updateOwnedInstance(input.instanceId, input.ownerId, (instance) =>
    updated({
      ...instance,
      locked: input.locked,
      expiresAt: input.locked
        ? extendedExpiration(instance.expiresAt, instancePolicies.maxTtlMs)
        : instance.expiresAt,
    }),
  );

export const setInstancePublic = (input: {
  instanceId: string;
  ownerId: string;
  public: boolean;
}): InstanceServiceResult<Instance> => {
  const result = updateOwnedInstance(
    input.instanceId,
    input.ownerId,
    (instance) => updated({ ...instance, public: input.public }),
  );
  if (result.ok && !input.public) {
    closeLogStreams(input.instanceId);
  }
  return result;
};

export const renameInstance = (input: {
  instanceId: string;
  ownerId: string;
  label?: string;
}): InstanceServiceResult<Instance> =>
  updateOwnedInstance(input.instanceId, input.ownerId, (instance) =>
    updated({ ...instance, label: input.label }),
  );

export const deleteOwnedInstancesMatching = (
  input: DeleteMatchingInstancesInput,
): string[] => {
  const ids = deleteUnlockedInstancesMatching(input);
  if (input.dryRun !== true) {
    for (const id of ids) {
      closeLogStreams(id);
    }
  }
  return ids;
};

export const deleteOwnedInstance = (input: {
  instanceId: string;
  ownerId: string;
}): InstanceServiceResult<Instance> => {
  const owned = getOwnedInstance(input.instanceId, input.ownerId);
  if (!owned.ok) {
    return owned;
  }
  if (owned.value.locked) {
    return fail("locked", "Instance is locked", 409);
  }
  deleteInstance(input.instanceId);
  closeLogStreams(input.instanceId);
  return owned;
};
