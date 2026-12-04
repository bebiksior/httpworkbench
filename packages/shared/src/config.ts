import { z } from "zod";
import { INSTANCE_RAW_LIMIT_BYTES } from "./constants";
import { AuthModeSchema } from "./schemas";
import type { Config } from "./schemas";

const weekInMs = 7 * 24 * 60 * 60 * 1000;
const defaultInstanceTtlMs = 2 * weekInMs;
const maxInstanceTtlMs = 30 * 24 * 60 * 60 * 1000;
const hostedInstanceLimit = 300;
const defaultInstancesSubdomain = "instances";

export type PublicConfigEnv = {
  AUTH_MODE?: string;
  IS_HOSTED?: string;
  ALLOW_GUEST?: string;
  DNS_ENABLED?: string;
  SMTP_ENABLED?: string;
  SMTP_SENDING_ENABLED?: string;
  DOMAIN?: string;
  INSTANCES_DOMAIN?: string;
  MAX_INSTANCES_PER_OWNER?: string;
};

const resolveEnvString = (value: string | undefined): string | undefined => {
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed === "" ? undefined : trimmed;
};

export const parseBooleanEnv = (
  value: string | undefined,
): boolean | undefined => {
  if (value === undefined) {
    return undefined;
  }

  const lower = value.toLowerCase();

  if (lower === "true" || lower === "1" || lower === "yes" || lower === "y") {
    return true;
  }

  if (lower === "false" || lower === "0" || lower === "no" || lower === "n") {
    return false;
  }

  return undefined;
};

export const parseOptionalPositiveIntegerEnv = (
  value: string | undefined,
): number | undefined =>
  z.coerce.number().int().positive().safeParse(value).data;

export const normalizeDnsName = (value: string): string => {
  return value.trim().replace(/\.+$/, "").toLowerCase();
};

export const isSameOrSubdomain = (name: string, parent: string): boolean => {
  const normalizedName = normalizeDnsName(name);
  const normalizedParent = normalizeDnsName(parent);
  return (
    normalizedName === normalizedParent ||
    normalizedName.endsWith(`.${normalizedParent}`)
  );
};

export const resolveDomain = (
  value: string | undefined,
): string | undefined => {
  const domain = resolveEnvString(value);
  return domain === undefined ? undefined : normalizeDnsName(domain);
};

export const resolveInstancesDomain = (env: PublicConfigEnv): string => {
  const domain = resolveDomain(env.DOMAIN);
  const fallbackInstancesDomain =
    domain === undefined
      ? `${defaultInstancesSubdomain}.localhost`
      : `${defaultInstancesSubdomain}.${domain}`;
  const configuredInstancesDomain = resolveEnvString(env.INSTANCES_DOMAIN);

  return normalizeDnsName(configuredInstancesDomain ?? fallbackInstancesDomain);
};

export const buildPublicConfig = (env: PublicConfigEnv): Config => {
  const isHosted = parseBooleanEnv(env.IS_HOSTED) ?? false;
  const smtpEnabled = parseBooleanEnv(env.SMTP_ENABLED) ?? false;

  return {
    authMode: AuthModeSchema.parse(resolveEnvString(env.AUTH_MODE) ?? "google"),
    isHosted,
    allowGuest: parseBooleanEnv(env.ALLOW_GUEST) ?? false,
    defaultTtlMs: isHosted ? defaultInstanceTtlMs : undefined,
    maxTtlMs: maxInstanceTtlMs,
    maxInstancesPerOwner:
      parseOptionalPositiveIntegerEnv(env.MAX_INSTANCES_PER_OWNER) ??
      (isHosted ? hostedInstanceLimit : undefined),
    rawLimitBytes: INSTANCE_RAW_LIMIT_BYTES,
    dnsEnabled: parseBooleanEnv(env.DNS_ENABLED) ?? false,
    smtpEnabled,
    smtpSendingEnabled:
      smtpEnabled && (parseBooleanEnv(env.SMTP_SENDING_ENABLED) ?? false),
    instancesDomain: resolveInstancesDomain(env),
  };
};
