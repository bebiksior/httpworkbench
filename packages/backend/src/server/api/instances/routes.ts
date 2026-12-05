import { Elysia, status } from "elysia";
import { z } from "zod";
import {
  CreateInstanceSchema,
  RenameInstanceSchema,
  SetInstanceLockedSchema,
  SetInstancePublicSchema,
  UpdateInstanceSchema,
} from "shared";
import { getInstanceById, getInstanceSummariesByOwner } from "../../../storage";
import { apiKeyMissingScope, authPlugin } from "../../auth";
import { conditionalJson } from "../conditionalJson";
import {
  createInstance,
  deleteOwnedInstance,
  deleteOwnedInstancesMatching,
  extendInstance,
  renameInstance,
  replaceInstance,
  setInstanceLocked,
  setInstancePublic,
} from "../../instances/service";
import { errorResponse, respond } from "../serviceResponse";
import { resolveReadableInstance } from "./access";
import { readInstanceDetail } from "./recentLogs";

const booleanQuery = z
  .enum(["true", "false"])
  .transform((value) => value === "true")
  .optional();

const nonNegativeIntQuery = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(z.number().int().min(0).max(Number.MAX_SAFE_INTEGER))
  .optional();

const BulkDeleteQuerySchema = z.strictObject({
  query: z.string().trim().min(1).max(200).optional(),
  labelPrefix: z.string().min(1).max(100).optional(),
  createdBefore: nonNegativeIntQuery,
  maxLogCount: nonNegativeIntQuery,
  hasLogs: booleanQuery,
  createdByThisKey: booleanQuery,
  dryRun: booleanQuery,
});

export const instancesRoutes = new Elysia({ name: "routes/instances" })
  .use(authPlugin)
  .get(
    "/api/instances",
    ({ request, user }) =>
      conditionalJson(request, getInstanceSummariesByOwner(user.id)),
    {
      scope: "instances:read",
      detail: {
        tags: ["Instances"],
        summary: "List instances",
        description: "List every instance owned by the key's user.",
      },
    },
  )
  .post(
    "/api/instances",
    ({ body, user, access }) => {
      const result = createInstance({
        ownerId: user.id,
        raw: body.raw,
        routes: body.routes,
        webhookIds: body.webhookIds,
        createdByApiKeyId:
          access.via === "api_key" ? access.apiKey.id : undefined,
      });
      return respond(result, true);
    },
    {
      scope: "instances:write",
      body: CreateInstanceSchema,
      detail: {
        tags: ["Instances"],
        summary: "Create an instance",
        description:
          "Create an instance that serves the given raw HTTP response from a public URL. Optional routes serve different responses for specific request paths; raw is the fallback.",
      },
    },
  )
  .delete(
    "/api/instances",
    ({ user, access, query }) => {
      if (query.createdByThisKey === true && access.via !== "api_key") {
        return status(400, {
          error: "createdByThisKey requires API key authentication",
        });
      }
      const ids = deleteOwnedInstancesMatching({
        ownerId: user.id,
        filters: {
          query: query.query,
          labelPrefix: query.labelPrefix,
          createdBefore: query.createdBefore,
          maxLogCount: query.maxLogCount,
          hasLogs: query.hasLogs,
          createdByApiKeyId:
            query.createdByThisKey === true && access.via === "api_key"
              ? access.apiKey.id
              : undefined,
        },
        dryRun: query.dryRun,
      });
      return query.dryRun === true
        ? { wouldDelete: ids.length, ids }
        : { deleted: ids.length, ids };
    },
    {
      scope: "instances:delete",
      query: BulkDeleteQuerySchema,
      detail: {
        tags: ["Instances"],
        summary: "Delete unlocked instances",
        description:
          "Delete unlocked instances owned by the key's user, optionally filtered. Without filters every unlocked instance is deleted. Locked instances are always kept. Use dryRun=true to preview.",
      },
    },
  )
  .get(
    "/api/instances/:id",
    async ({ params, request, cookie }) => {
      const loaded = await resolveReadableInstance(
        getInstanceById(params.id),
        request,
        cookie,
        "instances:read",
      );
      if (!loaded.ok) {
        return loaded.error;
      }

      const { instance, access } = loaded;
      const includeLogs =
        instance.public || !apiKeyMissingScope(access, "logs:read");
      return readInstanceDetail(instance, includeLogs);
    },
    {
      detail: {
        tags: ["Instances"],
        summary: "Get an instance",
        description:
          "Get one instance and its 100 most recent logs. Logs are included for public instances, or when the key holds logs:read.",
      },
    },
  )
  .put(
    "/api/instances/:id",
    ({ params, body, user }) => {
      const result = replaceInstance({
        instanceId: params.id,
        ownerId: user.id,
        raw: body.raw,
        routes: body.routes,
        webhookIds: body.webhookIds,
      });
      return respond(result);
    },
    {
      scope: "instances:write",
      body: UpdateInstanceSchema,
      detail: {
        tags: ["Instances"],
        summary: "Replace an instance",
        description: "Replace an owned instance response.",
      },
    },
  )
  .delete(
    "/api/instances/:id",
    ({ params, user }) => {
      const result = deleteOwnedInstance({
        instanceId: params.id,
        ownerId: user.id,
      });
      return result.ok ? { message: "Deleted" } : errorResponse(result.error);
    },
    {
      scope: "instances:delete",
      detail: {
        tags: ["Instances"],
        summary: "Delete an instance",
        description: "Delete an owned, unlocked instance and its logs.",
      },
    },
  )
  .post(
    "/api/instances/:id/extend",
    ({ params, user }) => {
      const result = extendInstance({
        instanceId: params.id,
        ownerId: user.id,
      });
      return respond(result);
    },
    {
      scope: "instances:write",
      detail: {
        tags: ["Instances"],
        summary: "Extend instance expiration",
        description:
          "Extend the instance's expiration to the maximum lifetime from now. Instances without an expiration are unchanged.",
      },
    },
  )
  .patch(
    "/api/instances/:id/rename",
    ({ params, body, user }) => {
      const result = renameInstance({
        instanceId: params.id,
        ownerId: user.id,
        label: body.label,
      });
      return respond(result);
    },
    {
      scope: "instances:write",
      body: RenameInstanceSchema,
      detail: {
        tags: ["Instances"],
        summary: "Rename an instance",
        description: "Set or clear the instance label.",
      },
    },
  )
  .patch(
    "/api/instances/:id/lock",
    ({ params, body, user }) => {
      const result = setInstanceLocked({
        instanceId: params.id,
        ownerId: user.id,
        locked: body.locked,
      });
      return respond(result);
    },
    {
      scope: "instances:write",
      body: SetInstanceLockedSchema,
      detail: {
        tags: ["Instances"],
        summary: "Lock or unlock an instance",
        description:
          "Locked instances cannot be deleted, individually or in bulk. Locking an expiring instance extends it to the maximum lifetime. It does not block other changes.",
      },
    },
  )
  .patch(
    "/api/instances/:id/public",
    ({ params, body, user }) => {
      const result = setInstancePublic({
        instanceId: params.id,
        ownerId: user.id,
        public: body.public,
      });
      return respond(result);
    },
    {
      scope: "instances:write",
      body: SetInstancePublicSchema,
      detail: {
        tags: ["Instances"],
        summary: "Set instance visibility",
        description:
          "Public instances and their logs can be read by anyone with the ID.",
      },
    },
  );
