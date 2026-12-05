import {
  GUEST_INSTANCE_RAW_LIMIT_BYTES,
  MAX_INSTANCE_ROUTES,
  routeKey,
  type InstanceRoute,
} from "shared";
import { instancePolicies } from "../../config";
import { getWebhooksByOwner } from "../../storage";
import { validateStaticRaw } from "./staticResponse";

type InstanceServiceErrorCode =
  | "invalid_raw"
  | "invalid_routes"
  | "invalid_webhooks"
  | "instance_limit"
  | "not_found"
  | "forbidden"
  | "locked";

type InstanceServiceError = {
  code: InstanceServiceErrorCode;
  message: string;
  status: number;
};

export type InstanceServiceResult<T> =
  { ok: true; value: T } | { ok: false; error: InstanceServiceError };

export const fail = (
  code: InstanceServiceErrorCode,
  message: string,
  status: number,
): InstanceServiceResult<never> => ({
  ok: false,
  error: { code, message, status },
});

export const validateWebhookIds = (
  ownerId: string,
  webhookIds: string[],
): InstanceServiceResult<string[]> => {
  if (webhookIds.length === 0) {
    return { ok: true, value: [] };
  }

  if (new Set(webhookIds).size !== webhookIds.length) {
    return fail("invalid_webhooks", "Invalid webhook selection", 400);
  }

  const ownedIds = new Set(
    getWebhooksByOwner(ownerId).map((webhook) => webhook.id),
  );
  if (webhookIds.some((webhookId) => !ownedIds.has(webhookId))) {
    return fail("invalid_webhooks", "Invalid webhook selection", 400);
  }
  return { ok: true, value: webhookIds };
};

export const validateRaw = (raw: string): InstanceServiceResult<string> => {
  const result = validateStaticRaw(raw);
  return result.ok
    ? { ok: true, value: result.raw }
    : fail("invalid_raw", result.error, result.status);
};

const rawEncoder = new TextEncoder();

export const validateRoutes = (
  raw: string,
  routes: readonly InstanceRoute[],
): InstanceServiceResult<InstanceRoute[]> => {
  if (routes.length > MAX_INSTANCE_ROUTES) {
    return fail(
      "invalid_routes",
      `An instance can have at most ${MAX_INSTANCE_ROUTES} path responses`,
      400,
    );
  }
  const keys = new Set<string>();
  const normalized: InstanceRoute[] = [];
  let totalBytes = rawEncoder.encode(raw).length;
  for (const route of routes) {
    const key = routeKey(route);
    if (keys.has(key)) {
      return fail(
        "invalid_routes",
        `Duplicate path response for ${key.replace(/^\* /, "")}`,
        400,
      );
    }
    keys.add(key);
    const routeRaw = validateStaticRaw(route.raw);
    if (!routeRaw.ok) {
      return fail(
        "invalid_raw",
        `${route.path}: ${routeRaw.error}`,
        routeRaw.status,
      );
    }
    totalBytes += rawEncoder.encode(routeRaw.raw).length;
    normalized.push({
      ...(route.method === undefined ? {} : { method: route.method }),
      path: route.path,
      raw: routeRaw.raw,
    });
  }
  if (totalBytes > instancePolicies.rawLimitBytes) {
    return fail(
      "invalid_raw",
      `Responses exceed the ${instancePolicies.rawLimitBytes / (1024 * 1024)}MB instance limit`,
      413,
    );
  }
  return { ok: true, value: normalized };
};

export const validateGuestRaw = (
  raw: string,
): InstanceServiceResult<string> => {
  if (rawEncoder.encode(raw).length > GUEST_INSTANCE_RAW_LIMIT_BYTES) {
    return fail("invalid_raw", "Guest response exceeds 1MB limit", 413);
  }
  return validateRaw(raw);
};
