import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import {
  deleteUnlockedInstancesMatching,
  listInstanceSummaries,
  type InstanceListCursor,
} from "../../storage";
import { closeLogStreams } from "../instances/logStream";
import {
  getAuthContext,
  jsonToolResult,
  requireScope,
  serializeInstanceSummary,
  toolError,
} from "./context";

const encodeListCursor = (cursor: InstanceListCursor) =>
  Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");

const ListCursorSchema = z.object({ createdAt: z.number(), id: z.string() });

const decodeListCursor = (cursor: string): InstanceListCursor | undefined => {
  try {
    return ListCursorSchema.parse(
      JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")),
    );
  } catch {
    return undefined;
  }
};

const instanceFilterSchema = {
  query: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .optional()
    .describe("Case-insensitive substring of the label or instance ID."),
  labelPrefix: z
    .string()
    .min(1)
    .max(100)
    .optional()
    .describe("Only instances whose label starts with this text."),
  hasLogs: z
    .boolean()
    .optional()
    .describe("true for instances that received traffic, false for unused."),
  createdByThisKey: z
    .boolean()
    .optional()
    .describe("Only instances created with the API key making this call."),
};

export const registerInstanceBulkTools = (server: McpServer) => {
  server.registerTool(
    "list_instances",
    {
      title: "List Instances",
      description:
        "Find owned instances, newest first, to reuse one or to look up an instanceId. Paged with nextCursor. Returns metadata only, not responses or logs.",
      inputSchema: z.object({
        ...instanceFilterSchema,
        locked: z.boolean().optional(),
        createdAfter: z
          .number()
          .int()
          .optional()
          .describe("Unix time in milliseconds."),
        limit: z.number().int().min(1).max(200).default(50),
        cursor: z.string().max(512).optional(),
      }),
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ cursor, limit, createdByThisKey, ...filters }, extra) => {
      const auth = getAuthContext(extra);
      requireScope(auth, "instances:read");
      const after = cursor === undefined ? undefined : decodeListCursor(cursor);
      if (cursor !== undefined && after === undefined) {
        return toolError("Invalid cursor");
      }
      const page = listInstanceSummaries({
        ownerId: auth.user.id,
        filters: {
          ...filters,
          createdByApiKeyId:
            createdByThisKey === true ? auth.apiKey.id : undefined,
        },
        limit,
        after,
      });
      return jsonToolResult({
        total: page.total,
        instances: page.instances.map(serializeInstanceSummary),
        nextCursor:
          page.next === undefined ? undefined : encodeListCursor(page.next),
      });
    },
  );

  server.registerTool(
    "delete_instances",
    {
      title: "Delete Instances",
      description:
        "Delete all owned, unlocked instances matching the filters, with their logs. Needs at least one filter. Use dryRun to preview.",
      inputSchema: z.object({
        ...instanceFilterSchema,
        createdBefore: z
          .number()
          .int()
          .optional()
          .describe("Unix time in milliseconds."),
        maxLogCount: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Only instances with at most this many logs."),
        dryRun: z.boolean().default(false),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ dryRun, createdByThisKey, ...filters }, extra) => {
      const auth = getAuthContext(extra);
      requireScope(auth, "instances:delete");
      const hasFilter =
        createdByThisKey === true ||
        Object.values(filters).some((value) => value !== undefined);
      if (!hasFilter) {
        return toolError(
          "Provide at least one filter: query, labelPrefix, hasLogs, createdByThisKey, createdBefore or maxLogCount.",
        );
      }
      const ids = deleteUnlockedInstancesMatching({
        ownerId: auth.user.id,
        filters: {
          ...filters,
          createdByApiKeyId:
            createdByThisKey === true ? auth.apiKey.id : undefined,
        },
        dryRun,
      });
      if (!dryRun) {
        for (const id of ids) {
          closeLogStreams(id);
        }
      }
      return jsonToolResult(
        dryRun
          ? { wouldDelete: ids.length, ids }
          : { deleted: ids.length, ids },
      );
    },
  );
};
