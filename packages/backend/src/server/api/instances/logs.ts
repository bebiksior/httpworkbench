import { Elysia, status } from "elysia";
import { z } from "zod";
import {
  clearLogsForInstance,
  getInstanceAccessMetadata,
  getLogsForInstancePage,
} from "../../../storage";
import { authPlugin } from "../../auth";
import { getOwnedInstanceAccess } from "../../instances/service";
import {
  clampLogLimit,
  decodeLogsCursor,
  encodeLogsCursor,
} from "../../pagination/logPagination";
import { errorResponse, respond } from "../serviceResponse";
import { resolveReadableInstance } from "./access";
import { readRecentLogs, RecentLogsQuerySchema } from "./recentLogs";

const LogsQuerySchema = RecentLogsQuerySchema.extend({
  sinceTimestamp: z.coerce.number().int().min(0).optional(),
});

export const instanceLogsRoutes = new Elysia({ name: "routes/instance-logs" })
  .use(authPlugin)
  .get(
    "/api/instances/:id/logs/recent",
    async ({ params, query, request, cookie }) => {
      const loaded = await resolveReadableInstance(
        getInstanceAccessMetadata(params.id),
        request,
        cookie,
        "logs:read",
      );
      if (!loaded.ok) {
        return loaded.error;
      }
      return respond(readRecentLogs(loaded.instance.id, query));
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
        return errorResponse(owned.error);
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
