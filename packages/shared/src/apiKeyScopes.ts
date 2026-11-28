import type { ApiKeyScope, Config } from "./schemas";

export const API_KEY_SCOPES = [
  "instances:read",
  "instances:write",
  "instances:delete",
  "logs:read",
  "logs:stream",
  "mailboxes:read",
  "mailboxes:write",
  "mailboxes:send",
  "phones:read",
  "phones:write",
] as const;

type ScopeFeatures = Pick<Config, "smtpEnabled" | "smtpSendingEnabled">;

const isScopeOffered = (scope: ApiKeyScope, features: ScopeFeatures) => {
  if (scope === "mailboxes:send") {
    return features.smtpSendingEnabled;
  }
  if (scope === "mailboxes:read" || scope === "mailboxes:write") {
    return features.smtpEnabled;
  }
  return true;
};

export const availableApiKeyScopes = (features: ScopeFeatures): ApiKeyScope[] =>
  API_KEY_SCOPES.filter((scope) => isScopeOffered(scope, features));

// A key made while a feature was off does not gain its scope when the feature
// is turned on, so it stops counting as full access until it is recreated.
export const hasEveryAvailableApiKeyScope = (
  scopes: readonly ApiKeyScope[],
  features: ScopeFeatures,
) => availableApiKeyScopes(features).every((scope) => scopes.includes(scope));
