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

type EnvAssignment = { key: string; value: string; text: string };

const ASSIGNMENT_PATTERN = /^\s*(?:export\s+)?([A-Za-z_][\w.-]*)\s*=\s*(.*)$/;

const findClosingQuote = (
  content: string,
  start: number,
  quote: string,
): number | undefined => {
  for (let index = start; index < content.length; index++) {
    if (quote === '"' && content[index] === "\\") {
      index++;
    } else if (content[index] === quote) {
      return index;
    }
  }
  return undefined;
};

const ESCAPES: Record<string, string> = { n: "\n", r: "\r", t: "\t" };

// Follows the dotenv rules Docker Compose applies: quoted values may span
// lines, double quotes take backslash escapes, and an unquoted value ends at a
// "#" that follows whitespace.
const parseEnvAssignments = (content: string): EnvAssignment[] => {
  const assignments: EnvAssignment[] = [];
  let offset = 0;

  while (offset < content.length) {
    const lineEnd = content.indexOf("\n", offset);
    let end = lineEnd === -1 ? content.length : lineEnd;
    const match = ASSIGNMENT_PATTERN.exec(content.slice(offset, end));
    if (match === null) {
      offset = end + 1;
      continue;
    }

    const [line, key = "", rest = ""] = match;
    const valueStart = offset + line.length - rest.length;
    const quote = rest[0] ?? "";
    const closingQuote = ['"', "'", "`"].includes(quote)
      ? findClosingQuote(content, valueStart + 1, quote)
      : undefined;
    let value = rest.replace(/\s+#.*$/, "").trim();
    if (closingQuote !== undefined) {
      const quoted = content.slice(valueStart + 1, closingQuote);
      value =
        quote === '"'
          ? quoted.replace(
              /\\(.)/gs,
              (_, char: string) => ESCAPES[char] ?? char,
            )
          : quoted;
      const quotedLineEnd = content.indexOf("\n", closingQuote);
      end = quotedLineEnd === -1 ? content.length : quotedLineEnd;
    }

    assignments.push({ key, value, text: content.slice(offset, end) });
    offset = end + 1;
  }

  return assignments;
};

const formatEnvValue = (value: string): string => {
  if (/^[\w.,:/@+=%-]*$/.test(value)) {
    return value;
  }
  if (!value.includes("'")) {
    return `'${value}'`;
  }
  return `"${value.replace(/[\\"]/g, "\\$&").replace(/\n/g, "\\n")}"`;
};

export const getEnvFilePath = (rootDir: string): string => {
  return path.join(rootDir, ".env");
};

export const readEnvFileContent = (rootDir: string): string => {
  const filePath = getEnvFilePath(rootDir);
  return existsSync(filePath) ? readFileSync(filePath, "utf8") : "";
};

export const readEnvFile = (rootDir: string): Record<string, string> =>
  Object.fromEntries(
    parseEnvAssignments(readEnvFileContent(rootDir)).map(({ key, value }) => [
      key,
      value,
    ]),
  );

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

// Settings the wizard does not ask about keep their saved assignments verbatim,
// so a rerun cannot switch off hosting, mail or an in-progress credentials key
// rotation, nor mangle values it does not understand.
export const buildEnvFileContent = (
  config: SetupConfig,
  existingContent = "",
): string => {
  const existing = parseEnvAssignments(existingContent);
  const savedAssignments = new Map(
    existing.map(({ key, text }) => [key, text]),
  );
  const saved = (key: string, fallback: string) =>
    savedAssignments.get(key) ?? `${key}=${fallback}`;
  const set = (key: string, value: string) => `${key}=${formatEnvValue(value)}`;
  const lines = [
    set("DOMAIN", config.domain),
    set("FRONTEND_URL", config.frontendUrl),
    set("INSTANCES_DOMAIN", config.instancesDomain),
    set("INSTANCES_ACME_CHALLENGE_DOMAIN", config.instancesAcmeChallengeDomain),
    "",
    saved("API_PORT", "8081"),
    saved("INSTANCES_PORT", "8082"),
    "",
    set("PUBLIC_IP", config.serverIp),
    set("JWT_SECRET", config.jwtSecret),
    set("CREDENTIALS_ENCRYPTION_KEY", config.credentialsEncryptionKey),
    set("AUTH_MODE", config.authMode),
    ...(config.authMode === "google"
      ? [
          set("GOOGLE_CLIENT_ID", config.googleClientId),
          set("GOOGLE_CLIENT_SECRET", config.googleClientSecret),
        ]
      : []),
    "",
    set("CLOUDFLARE_API_TOKEN", config.cloudflareApiToken),
    "",
    saved("DATA_DIR", "/app/data"),
    "",
    saved("IS_HOSTED", "false"),
    saved("ALLOW_GUEST", "false"),
    "",
    set("DNS_ENABLED", config.dnsEnabled ? "true" : "false"),
    set("DNS_PORT", String(config.dnsPort)),
    set("DNS_NAMESERVERS", formatNameservers(config.dnsNameservers)),
    "",
  ];
  const writtenKeys = new Set([
    ...GOOGLE_ENV_KEYS,
    ...lines.map((line) => ASSIGNMENT_PATTERN.exec(line)?.[1]),
  ]);
  const kept = existing
    .filter(({ key }) => !writtenKeys.has(key))
    .map(({ text }) => text);
  return [...lines, ...(kept.length === 0 ? [] : [...kept, ""])].join("\n");
};
