import { Elysia, status } from "elysia";
import { z } from "zod";
import { GUEST_OWNER_ID, RecentLogsPageResponseSchema } from "shared";
import {
  clearLogsForInstance,
  getInstanceAccessMetadata,
  getLogsForInstancePage,
  getRecentLogsForInstancePage,
} from "../../storage";
import {
  apiKeyMissingScope,
  authPlugin,
  enforceApiKeyRateLimit,
  insufficientScopeResponse,
  readSessionCookie,
  resolveOptionalAccess,
} from "../auth";
import { canReadInstance } from "../instances/access";
import { getOwnedInstanceAccess } from "../instances/service";
import { clampLogLimit, decodeLogsCursor, encodeLogsCursor } from "../utils";
import { serviceErrorResponse } from "./instances";

const LogsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).optional(),
  cursor: z.string().max(256).optional(),
  type: z.enum(["http", "dns", "smtp"]).optional(),
  sinceTimestamp: z.coerce.number().int().min(0).optional(),
});

const RecentLogsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).optional(),
  cursor: z.string().max(256).optional(),
  type: z.enum(["http", "dns", "smtp"]).optional(),
});

export const instanceLogsRoutes = new Elysia({ name: "routes/instance-logs" })
  .use(authPlugin)
  .get(
    "/api/instances/:id/logs/recent",
    async ({ params, query, request, cookie }) => {
      const instance = getInstanceAccessMetadata(params.id);
      if (instance === undefined || instance.ownerId === GUEST_OWNER_ID) {
        return status(404, { error: "Not found" });
      }
      const access = await resolveOptionalAccess(
        request,
        readSessionCookie(cookie),
      );
      if (!canReadInstance({ instance, user: access?.user })) {
        return status(404, { error: "Not found" });
      }
      if (!enforceApiKeyRateLimit(access)) {
        return status(429, { error: "Rate limit exceeded" });
      }
      const publiclyReadable = canReadInstance({
        instance,
        user: undefined,
      });
      if (!publiclyReadable && apiKeyMissingScope(access, "logs:read")) {
        return insufficientScopeResponse("logs:read");
      }

      const before =
        query.cursor === undefined ? undefined : decodeLogsCursor(query.cursor);
      if (query.cursor !== undefined && before === undefined) {
        return status(400, { error: "Invalid cursor" });
      }
      const page = getRecentLogsForInstancePage({
        instanceId: instance.id,
        limit: clampLogLimit(query.limit),
        before,
        type: query.type,
      });
      return RecentLogsPageResponseSchema.parse({
        logs: page.logs,
        olderLogsCursor:
          page.olderCursor === undefined
            ? undefined
            : encodeLogsCursor(page.olderCursor),
      });
    },
    {
      query: RecentLogsQuerySchema,
      detail: {
        tags: ["Logs"],
        summary: "Read recent instance logs",
        description:
          "Read logs newest-page first and follow olderLogsCursor backward.",
      },
    },
  )
  .get(
    "/api/instances/:id/logs",
    ({ params, query, user }) => {
      const current = getInstanceAccessMetadata(params.id);
      if (current?.ownerId !== user.id) {
        return status(404, { error: "Not found" });
      }

      const cursor =
        query.cursor === undefined ? undefined : decodeLogsCursor(query.cursor);
      if (query.cursor !== undefined && cursor === undefined) {
        return status(400, { error: "Invalid cursor" });
      }

      const page = getLogsForInstancePage({
        instanceId: params.id,
        limit: clampLogLimit(query.limit),
        cursor,
        type: query.type,
        sinceTimestamp: query.sinceTimestamp,
      });
      return {
        logs: page.logs,
        nextCursor:
          page.nextCursor === undefined
            ? undefined
            : encodeLogsCursor(page.nextCursor),
      };
    },
    {
      scope: "logs:read",
      query: LogsQuerySchema,
      detail: {
        tags: ["Logs"],
        summary: "Read instance logs",
        description:
          "Read a page of HTTP/DNS/SMTP logs (oldest first). Page with nextCursor.",
      },
    },
  )
  .delete(
    "/api/instances/:id/logs",
    ({ params, user }) => {
      const owned = getOwnedInstanceAccess(params.id, user.id);
      if (!owned.ok) {
        return serviceErrorResponse(owned.error);
      }
      clearLogsForInstance(params.id);
      return { message: "Logs cleared" };
    },
    {
      scope: "instances:write",
      detail: {
        tags: ["Logs"],
        summary: "Clear instance logs",
        description: "Permanently remove all logs for an owned instance.",
      },
    },
  );
