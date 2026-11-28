import { routeKey, type Instance, type InstanceRoute } from "shared";
import { dnsConfig, instancePolicies } from "../../config";
import {
  addInstance,
  countActiveInstancesByOwner,
  deleteInstance,
  getInstanceAccessMetadata,
  getInstanceById,
  updateInstance,
  type InstanceAccessMetadata,
} from "../../storage";
import { generateInstanceID } from "../utils";
import { closeLogStreams } from "./logStream";
import {
  fail,
  validateRaw,
  validateRoutes,
  validateWebhookIds,
  type InstanceServiceResult,
} from "./validation";

const checkOwner = <T extends { ownerId: string }>(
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
  checkOwner(getInstanceById(instanceId), ownerId);

// Ownership without loading responses and routes, which can total megabytes.
export const getOwnedInstanceAccess = (
  instanceId: string,
  ownerId: string,
): InstanceServiceResult<InstanceAccessMetadata> =>
  checkOwner(getInstanceAccessMetadata(instanceId), ownerId);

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
      id: generateInstanceID(),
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

type UpdateInstanceInput = {
  instanceId: string;
  ownerId: string;
  raw?: string;
  routes?: InstanceRoute[];
  webhookIds?: string[];
};

export const replaceInstance = (
  input: UpdateInstanceInput,
): InstanceServiceResult<Instance> => {
  const owned = getOwnedInstance(input.instanceId, input.ownerId);
  if (!owned.ok) {
    return owned;
  }

  const raw = validateRaw(input.raw ?? owned.value.raw);
  if (!raw.ok) {
    return raw;
  }

  const routes = validateRoutes(raw.value, input.routes ?? owned.value.routes);
  if (!routes.ok) {
    return routes;
  }

  const webhookIds =
    input.webhookIds === undefined
      ? ({ ok: true, value: owned.value.webhookIds } as const)
      : validateWebhookIds(input.ownerId, input.webhookIds);
  if (!webhookIds.ok) {
    return webhookIds;
  }

  const updated = updateInstance(input.instanceId, (instance) => ({
    ...instance,
    raw: raw.value,
    routes: routes.value,
    webhookIds: webhookIds.value,
  }));

  return updated === undefined
    ? fail("not_found", "Not found", 404)
    : { ok: true, value: updated };
};

export const setInstanceRoute = (input: {
  instanceId: string;
  ownerId: string;
  route: InstanceRoute;
}): InstanceServiceResult<Instance> => {
  const owned = getOwnedInstance(input.instanceId, input.ownerId);
  if (!owned.ok) {
    return owned;
  }
  const key = routeKey(input.route);
  const exists = owned.value.routes.some((route) => routeKey(route) === key);
  const routes = exists
    ? owned.value.routes.map((route) =>
        routeKey(route) === key ? input.route : route,
      )
    : [...owned.value.routes, input.route];
  return replaceInstance({
    instanceId: input.instanceId,
    ownerId: input.ownerId,
    routes,
  });
};

export const deleteInstanceRoute = (input: {
  instanceId: string;
  ownerId: string;
  route: Pick<InstanceRoute, "method" | "path">;
}): InstanceServiceResult<Instance> => {
  const owned = getOwnedInstance(input.instanceId, input.ownerId);
  if (!owned.ok) {
    return owned;
  }
  const key = routeKey(input.route);
  const routes = owned.value.routes.filter((route) => routeKey(route) !== key);
  if (routes.length === owned.value.routes.length) {
    return fail(
      "not_found",
      `No path response for ${key.replace(/^\* /, "")}`,
      404,
    );
  }
  return replaceInstance({
    instanceId: input.instanceId,
    ownerId: input.ownerId,
    routes,
  });
};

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

const updateOwnedInstance = (
  instanceId: string,
  ownerId: string,
  updater: (instance: Instance) => Instance,
): InstanceServiceResult<Instance> => {
  const owned = getOwnedInstance(instanceId, ownerId);
  if (!owned.ok) {
    return owned;
  }
  const updated = updateInstance(instanceId, updater);
  return updated === undefined
    ? fail("not_found", "Not found", 404)
    : { ok: true, value: updated };
};

export const extendInstance = (input: {
  instanceId: string;
  ownerId: string;
  ttlMs?: number;
}): InstanceServiceResult<Instance> =>
  updateOwnedInstance(input.instanceId, input.ownerId, (instance) => ({
    ...instance,
    expiresAt: extendedExpiration(
      instance.expiresAt,
      input.ttlMs ?? instancePolicies.maxTtlMs,
    ),
  }));

export const setInstanceLocked = (input: {
  instanceId: string;
  ownerId: string;
  locked: boolean;
}): InstanceServiceResult<Instance> =>
  updateOwnedInstance(input.instanceId, input.ownerId, (instance) => ({
    ...instance,
    locked: input.locked,
    expiresAt: input.locked
      ? extendedExpiration(instance.expiresAt, instancePolicies.maxTtlMs)
      : instance.expiresAt,
  }));

export const setInstancePublic = (input: {
  instanceId: string;
  ownerId: string;
  public: boolean;
}): InstanceServiceResult<Instance> => {
  const result = updateOwnedInstance(
    input.instanceId,
    input.ownerId,
    (instance) => ({ ...instance, public: input.public }),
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
  updateOwnedInstance(input.instanceId, input.ownerId, (instance) => ({
    ...instance,
    label: input.label,
  }));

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
