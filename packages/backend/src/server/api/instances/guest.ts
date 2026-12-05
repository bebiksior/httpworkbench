import { Elysia, status } from "elysia";
import { z } from "zod";
import {
  CreateGuestInstanceSchema,
  GUEST_CREATE_REQUESTS_PER_MINUTE,
  GuestInstanceSummariesRequestSchema,
  GUEST_OWNER_ID,
  InstanceIdSchema,
  SetInstanceLockedSchema,
} from "shared";
import { instancePolicies } from "../../../config";
import {
  clearLogsForInstance,
  deleteInstance,
  getInstanceById,
  getInstanceSummariesByIds,
  updateInstance,
} from "../../../storage";
import {
  authenticateGuestInstance,
  authenticateGuestInstanceReferences,
  readGuestManagementToken,
} from "../../auth/guestAccess";
import {
  createGuestInstance,
  replaceGuestInstance,
} from "../../instances/guestService";
import { closeLogStreams } from "../../instances/logStream";
import { createBoundedProtocolRateLimiter } from "../../rateLimit/boundedProtocol";
import { respond } from "../serviceResponse";
import {
  readInstanceDetail,
  readRecentLogs,
  RecentLogsQuerySchema,
} from "./recentLogs";

const guestCreateRateLimiter = createBoundedProtocolRateLimiter({
  maxRequests: GUEST_CREATE_REQUESTS_PER_MINUTE,
  windowMs: 60_000,
  maxEntries: 10_000,
});
const guestApiRateLimiter = createBoundedProtocolRateLimiter({
  maxRequests: 300,
  windowMs: 60_000,
  maxEntries: 10_000,
});

const ParamsSchema = z.object({ id: InstanceIdSchema });

const loadManagedGuestInstance = async (id: string, request: Request) => {
  const instance = getInstanceById(id);
  if (
    instance?.ownerId !== GUEST_OWNER_ID ||
    !(await authenticateGuestInstance(
      instance,
      readGuestManagementToken(request),
    ))
  ) {
    return { ok: false as const, error: status(404, { error: "Not found" }) };
  }
  return { ok: true as const, instance };
};

const clientRateLimitKey = (request: Request) =>
  request.headers.get("x-internal-real-ip") ?? "unknown";

export const guestInstancesRoutes = new Elysia({ name: "routes/guest" })
  .guard({ detail: { hide: true } })
  .onBeforeHandle(({ request }) => {
    if (!instancePolicies.allowGuest) {
      return status(403, { error: "Guest access is disabled" });
    }
    if (!guestApiRateLimiter.check(clientRateLimitKey(request), Date.now())) {
      return status(429, { error: "Guest API rate limit exceeded" });
    }
  })
  .post(
    "/api/guest/instances",
    async ({ body, request }) => {
      if (
        !guestCreateRateLimiter.check(clientRateLimitKey(request), Date.now())
      ) {
        return status(429, { error: "Guest creation rate limit exceeded" });
      }
      return respond(await createGuestInstance(body.raw), true);
    },
    { body: CreateGuestInstanceSchema },
  )
  .post(
    "/api/guest/instances/list",
    async ({ body }) => {
      const requestedIds = [...new Set(body.instances.map(({ id }) => id))];
      const summaries = getInstanceSummariesByIds(requestedIds, GUEST_OWNER_ID);
      const ids = await authenticateGuestInstanceReferences(
        body.instances,
        summaries,
      );
      const authorizedIds = new Set(ids);
      return summaries.filter(({ id }) => authorizedIds.has(id));
    },
    { body: GuestInstanceSummariesRequestSchema },
  )
  .get(
    "/api/guest/instances/:id",
    async ({ params, request }) => {
      const loaded = await loadManagedGuestInstance(params.id, request);
      if (!loaded.ok) {
        return loaded.error;
      }
      return readInstanceDetail(loaded.instance);
    },
    { params: ParamsSchema },
  )
  .get(
    "/api/guest/instances/:id/logs/recent",
    async ({ params, query, request }) => {
      const loaded = await loadManagedGuestInstance(params.id, request);
      if (!loaded.ok) {
        return loaded.error;
      }
      return respond(readRecentLogs(loaded.instance.id, query));
    },
    { params: ParamsSchema, query: RecentLogsQuerySchema },
  )
  .put(
    "/api/guest/instances/:id",
    async ({ params, body, request }) => {
      const loaded = await loadManagedGuestInstance(params.id, request);
      if (!loaded.ok) {
        return loaded.error;
      }
      return respond(replaceGuestInstance(loaded.instance.id, body.raw));
    },
    { params: ParamsSchema, body: CreateGuestInstanceSchema },
  )
  .delete(
    "/api/guest/instances/:id",
    async ({ params, request }) => {
      const loaded = await loadManagedGuestInstance(params.id, request);
      if (!loaded.ok) {
        return loaded.error;
      }
      if (loaded.instance.locked) {
        return status(409, { error: "Instance is locked" });
      }
      deleteInstance(loaded.instance.id);
      closeLogStreams(loaded.instance.id);
      return { message: "Deleted" };
    },
    { params: ParamsSchema },
  )
  .patch(
    "/api/guest/instances/:id/lock",
    async ({ params, body, request }) => {
      const loaded = await loadManagedGuestInstance(params.id, request);
      if (!loaded.ok) {
        return loaded.error;
      }
      const updated = updateInstance(loaded.instance.id, (inst) => ({
        ...inst,
        locked: body.locked,
      }));
      if (updated === undefined) {
        return status(404, { error: "Not found" });
      }
      return updated;
    },
    { params: ParamsSchema, body: SetInstanceLockedSchema },
  )
  .delete(
    "/api/guest/instances/:id/logs",
    async ({ params, request }) => {
      const loaded = await loadManagedGuestInstance(params.id, request);
      if (!loaded.ok) {
        return loaded.error;
      }
      clearLogsForInstance(loaded.instance.id);
      return { message: "Logs cleared" };
    },
    { params: ParamsSchema },
  );
