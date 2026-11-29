import type { ApiKeyScope } from "shared";
import { availableApiKeyScopes, hasEveryAvailableApiKeyScope } from "shared";
import { config } from "@/config";

const scopeLabels: Record<ApiKeyScope, string> = {
  "instances:read": "Read instances",
  "instances:write": "Create and update instances",
  "instances:delete": "Delete instances",
  "logs:read": "Read logs",
  "logs:stream": "Watch logs",
  "mailboxes:read": "Read mail",
  "mailboxes:write": "Manage mailboxes",
  "mailboxes:send": "Send mail",
  "phones:read": "Read phones and SMS",
  "phones:write": "Wake phone lines",
};

export const scopeOptions = availableApiKeyScopes(config).map((scope) => ({
  value: scope,
  label: scopeLabels[scope],
}));

export const formatScopes = (scopes: ApiKeyScope[]) => {
  if (hasEveryAvailableApiKeyScope(scopes, config)) {
    return "All";
  }

  return scopeOptions
    .filter((option) => scopes.includes(option.value))
    .map((option) => option.label)
    .join(", ");
};
