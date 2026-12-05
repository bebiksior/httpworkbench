import type { ServerContext } from "@modelcontextprotocol/server";
import {
  routeLabel,
  type ApiKeyScope,
  type Instance,
  type InstanceSummary,
} from "shared";
import type { ApiKeyAuthContext } from "../auth/apiKeys";
import type { InstanceServiceResult } from "../instances/validation";
import type { ServiceResult } from "../serviceResult";
import { dnsConfig } from "../../config";
import { hasApiKeyScope } from "../auth/apiKeys";
import { getOwnedInstanceAccess } from "../instances/service";
import { getRemovalNoticeForInstance } from "../../storage";

export const jsonToolResult = (value: Record<string, unknown>) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value) }],
  structuredContent: value,
});

export const toolError = (message: string) => ({
  content: [{ type: "text" as const, text: message }],
  isError: true,
});

export const serviceToolResult = <T>(
  result: ServiceResult<T>,
  wrap: (value: T) => Record<string, unknown>,
) =>
  result.ok
    ? jsonToolResult(wrap(result.value))
    : toolError(result.error.message);

export const getAuthContext = (extra: Pick<ServerContext, "http">) => {
  const context = extra.http?.authInfo?.extra?.httpworkbenchAuth;
  if (context === undefined) {
    throw new Error("Unauthorized");
  }
  return context as ApiKeyAuthContext;
};

export const requireScope = (auth: ApiKeyAuthContext, scope: ApiKeyScope) => {
  if (!hasApiKeyScope(auth.apiKey, scope)) {
    throw new Error(`Missing API key scope: ${scope}`);
  }
};

export const missingInstanceMessage = (
  instanceId: string,
  auth: ApiKeyAuthContext,
) => {
  const removal = getRemovalNoticeForInstance(instanceId, auth.user.id);
  return removal === undefined
    ? "Instance not found"
    : `Instance was removed automatically by abuse protection at ${new Date(removal.createdAt).toISOString()} after excessive traffic. Create a new instance; lock instances that must not be removed.`;
};

export const requireOwnedInstance = (
  instanceId: string,
  auth: ApiKeyAuthContext,
) => {
  const result = getOwnedInstanceAccess(instanceId, auth.user.id);
  if (!result.ok) {
    throw new Error(missingInstanceMessage(instanceId, auth));
  }
  return result.value;
};

const frontendBaseUrl = (
  Bun.env.FRONTEND_URL ?? "https://httpworkbench.com"
).replace(/\/+$/, "");

export const publicInstancePageUrl = `${frontendBaseUrl}/instances/:id`;

export const publicMailboxPageUrl = `${frontendBaseUrl}/mail/:id`;

const instanceUrl = (id: string) => `${id}.${dnsConfig.instancesDomain}`;

export const serializeInstance = (instance: Instance) => ({
  id: instance.id,
  label: instance.label,
  url: instanceUrl(instance.id),
  createdAt: instance.createdAt,
  expiresAt: instance.expiresAt,
  public: instance.public,
  locked: instance.locked,
  webhookIds: instance.webhookIds,
  raw: instance.raw,
  routes: instance.routes,
});

const serializeInstanceChange = (instance: Instance) => ({
  id: instance.id,
  label: instance.label,
  url: instanceUrl(instance.id),
  expiresAt: instance.expiresAt,
  public: instance.public,
  locked: instance.locked,
  routes: instance.routes.map(routeLabel),
});

export const serializeInstanceSummary = (instance: InstanceSummary) => ({
  id: instance.id,
  label: instance.label,
  url: instanceUrl(instance.id),
  createdAt: instance.createdAt,
  expiresAt: instance.expiresAt,
  logCount: instance.logCount,
  public: instance.public,
  locked: instance.locked,
});

export const instanceResult = (
  result: InstanceServiceResult<Instance>,
  auth: ApiKeyAuthContext,
  instanceId?: string,
) => {
  if (result.ok) {
    return jsonToolResult({ instance: serializeInstanceChange(result.value) });
  }
  const missing =
    instanceId !== undefined &&
    (result.error.code === "not_found" || result.error.code === "forbidden");
  return toolError(
    missing ? missingInstanceMessage(instanceId, auth) : result.error.message,
  );
};
