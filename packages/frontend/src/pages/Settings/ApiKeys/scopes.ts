import type { ApiKeyScope } from "shared";
import { config } from "@/config";

export const scopeOptions: Array<{ value: ApiKeyScope; label: string }> = [
  { value: "instances:read", label: "Read instances" },
  { value: "instances:write", label: "Create and update instances" },
  { value: "instances:delete", label: "Delete instances" },
  { value: "logs:read", label: "Read logs" },
  { value: "logs:stream", label: "Watch logs" },
  ...(config.smtpEnabled
    ? ([
        { value: "mailboxes:read", label: "Read mail" },
        { value: "mailboxes:write", label: "Manage mailboxes" },
      ] as const)
    : []),
  ...(config.smtpSendingEnabled
    ? ([{ value: "mailboxes:send", label: "Send mail" }] as const)
    : []),
  { value: "phones:read", label: "Read phones and SMS" },
  { value: "phones:write", label: "Manage phones" },
];

export const formatScopes = (scopes: ApiKeyScope[]) => {
  if (scopeOptions.every((scope) => scopes.includes(scope.value))) {
    return "All";
  }

  return scopes
    .map(
      (scope) => scopeOptions.find((option) => option.value === scope)?.label,
    )
    .filter((scope): scope is string => scope !== undefined)
    .join(", ");
};
