import type { McpServer } from "@modelcontextprotocol/server";
import {
  InstanceRouteSchema,
  RouteMethodSchema,
  RoutePathSchema,
} from "shared";
import * as z from "zod/v4";
import { deleteInstanceRoute, setInstanceRoute } from "../instances/service";
import {
  getAuthContext,
  instanceResult,
  requireScope,
  toolError,
} from "./context";

export const registerInstanceRouteTools = (server: McpServer) => {
  server.registerTool(
    "set_instance_route",
    {
      title: "Set Path Response",
      description:
        "Serve a raw HTTP response for one path on an owned instance, replacing any existing one for the same method and path. Paths without a route get the instance's raw response.",
      inputSchema: z.object({
        instanceId: z.string().min(1),
        method: InstanceRouteSchema.shape.method,
        path: InstanceRouteSchema.shape.path,
        raw: InstanceRouteSchema.shape.raw,
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ instanceId, method, path, raw }, extra) => {
      const auth = getAuthContext(extra);
      requireScope(auth, "instances:write");
      const result = setInstanceRoute({
        instanceId,
        ownerId: auth.user.id,
        route: { ...(method === undefined ? {} : { method }), path, raw },
      });
      return !result.ok && result.error.code === "invalid_routes"
        ? toolError(
            `${result.error.message}; delete one with delete_instance_route or use another instance`,
          )
        : instanceResult(result, auth, instanceId);
    },
  );

  server.registerTool(
    "delete_instance_route",
    {
      title: "Delete Path Response",
      description: "Remove one path's response from an owned instance.",
      inputSchema: z.object({
        instanceId: z.string().min(1),
        method: RouteMethodSchema.optional(),
        path: RoutePathSchema,
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ instanceId, method, path }, extra) => {
      const auth = getAuthContext(extra);
      requireScope(auth, "instances:write");
      return instanceResult(
        deleteInstanceRoute({
          instanceId,
          ownerId: auth.user.id,
          route: { method, path },
        }),
        auth,
        instanceId,
      );
    },
  );
};
