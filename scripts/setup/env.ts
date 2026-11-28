import { existsSync, readFileSync } from "node:fs";
import * as path from "node:path";
import {
  buildDefaultInstancesAcmeChallengeDomain,
  buildDefaultNameservers,
  formatNameservers,
  normalizeDomain,
  normalizeNameservers,
} from "./config";
import type { SetupConfig } from "./types";

const parseBoolean = (value: string | undefined): boolean => {
  const normalized = value?.trim().toLowerCase();

  return (
    normalized === "true" ||
    normalized === "1" ||
    normalized === "yes" ||
    normalized === "y"
  );
};

const parseInteger = (value: string | undefined, fallback: number): number => {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isNaN(parsed) ? fallback : parsed;
};

const parseEnvFile = (filePath: string): Record<string, string> => {
  if (!existsSync(filePath)) {
    return {};
  }

  const raw = readFileSync(filePath, "utf8");
  const lines = raw.split("\n");

  return lines.reduce<Record<string, string>>((accumulator, line) => {
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) {
      return accumulator;
    }

    const separatorIndex = line.indexOf("=");
    if (separatorIndex === -1) {
      return accumulator;
    }

    const key = line.slice(0, separatorIndex).trim();
    const value = line.slice(separatorIndex + 1).trim();

    if (key !== "") {
      accumulator[key] = value;
    }

    return accumulator;
  }, {});
};

export const getEnvFilePath = (rootDir: string): string => {
  return path.join(rootDir, ".env");
};

export const readEnvFile = (rootDir: string): Record<string, string> =>
  parseEnvFile(getEnvFilePath(rootDir));

export const hasEnvFile = (rootDir: string): boolean => {
  return existsSync(getEnvFilePath(rootDir));
};

export const loadExistingConfig = (rootDir: string): Partial<SetupConfig> => {
  const env = readEnvFile(rootDir);
  const domain = normalizeDomain(env.DOMAIN ?? "");
  const frontendUrl = env.FRONTEND_URL?.trim();
  const instancesDomain =
    normalizeDomain(env.INSTANCES_DOMAIN ?? "") ||
    (domain === "" ? "" : `instances.${domain}`);
  const instancesAcmeChallengeDomain =
    normalizeDomain(env.INSTANCES_ACME_CHALLENGE_DOMAIN ?? "") ||
    (domain === "" ? "" : buildDefaultInstancesAcmeChallengeDomain(domain));
  const dnsNameservers = normalizeNameservers(
    env.DNS_NAMESERVERS ??
      (domain === "" ? "" : formatNameservers(buildDefaultNameservers(domain))),
  );

  const authMode =
    env.AUTH_MODE ??
    (env.GOOGLE_CLIENT_ID === undefined ? "password" : "google");

  return {
    domain,
    frontendUrl:
      frontendUrl !== undefined && frontendUrl !== ""
        ? frontendUrl
        : domain === ""
          ? undefined
          : `https://${domain}`,
    instancesDomain,
    instancesAcmeChallengeDomain,
    serverIp: env.PUBLIC_IP?.trim(),
    jwtSecret: env.JWT_SECRET?.trim(),
    credentialsEncryptionKey: env.CREDENTIALS_ENCRYPTION_KEY?.trim(),
    authMode: authMode === "google" ? "google" : "password",
    googleClientId: env.GOOGLE_CLIENT_ID?.trim(),
    googleClientSecret: env.GOOGLE_CLIENT_SECRET?.trim(),
    cloudflareApiToken: env.CLOUDFLARE_API_TOKEN?.trim(),
    dnsEnabled: parseBoolean(env.DNS_ENABLED),
    dnsPort: parseInteger(env.DNS_PORT, 53),
    dnsNameservers,
  };
};

const GOOGLE_ENV_KEYS = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"];

// Settings the wizard does not ask about keep their saved values, so a rerun
// cannot switch off hosting, mail or an in-progress credentials key rotation.
export const buildEnvFileContent = (
  config: SetupConfig,
  existingEnv: Record<string, string> = {},
): string => {
  const saved = (key: string, fallback: string) =>
    `${key}=${existingEnv[key] ?? fallback}`;
  const lines = [
    `DOMAIN=${config.domain}`,
    `FRONTEND_URL=${config.frontendUrl}`,
    `INSTANCES_DOMAIN=${config.instancesDomain}`,
    `INSTANCES_ACME_CHALLENGE_DOMAIN=${config.instancesAcmeChallengeDomain}`,
    "",
    saved("API_PORT", "8081"),
    saved("INSTANCES_PORT", "8082"),
    "",
    `PUBLIC_IP=${config.serverIp}`,
    `JWT_SECRET=${config.jwtSecret}`,
    `CREDENTIALS_ENCRYPTION_KEY=${config.credentialsEncryptionKey}`,
    `AUTH_MODE=${config.authMode}`,
    ...(config.authMode === "google"
      ? [
          `GOOGLE_CLIENT_ID=${config.googleClientId}`,
          `GOOGLE_CLIENT_SECRET=${config.googleClientSecret}`,
        ]
      : []),
    "",
    `CLOUDFLARE_API_TOKEN=${config.cloudflareApiToken}`,
    "",
    saved("DATA_DIR", "/app/data"),
    "",
    saved("IS_HOSTED", "false"),
    saved("ALLOW_GUEST", "false"),
    "",
    `DNS_ENABLED=${config.dnsEnabled ? "true" : "false"}`,
    `DNS_PORT=${config.dnsPort}`,
    `DNS_NAMESERVERS=${formatNameservers(config.dnsNameservers)}`,
    "",
  ];
  const writtenKeys = new Set([
    ...GOOGLE_ENV_KEYS,
    ...lines.map((line) => line.slice(0, line.indexOf("="))),
  ]);
  const kept = Object.entries(existingEnv)
    .filter(([key]) => !writtenKeys.has(key))
    .map(([key, value]) => `${key}=${value}`);
  return [...lines, ...(kept.length === 0 ? [] : [...kept, ""])].join("\n");
};
