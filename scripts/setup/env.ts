import { existsSync, readFileSync } from "node:fs";
import * as path from "node:path";
import { parseBooleanEnv } from "shared";
import {
  buildDefaultInstancesAcmeChallengeDomain,
  buildDefaultNameservers,
  formatNameservers,
  normalizeDomain,
  normalizeNameservers,
} from "./config";
import type { SetupConfig } from "./types";

const parseInteger = (value: string | undefined, fallback: number): number => {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isNaN(parsed) ? fallback : parsed;
};

type EnvAssignment = {
  key: string;
  value: string;
  interpolatable: boolean;
  start: number;
  end: number;
};

const ASSIGNMENT_PATTERN = /^\s*(?:export\s+)?([A-Za-z_][\w.-]*)\s*=\s*(.*)$/;

const normalizeLineEndings = (content: string): string =>
  content.replace(/\r\n?/g, "\n");

const findClosingQuote = (
  content: string,
  start: number,
  quote: string,
): number | undefined => {
  for (let index = start; index < content.length; index++) {
    if ((quote === '"' || quote === "'") && content[index] === "\\") {
      index++;
    } else if (content[index] === quote) {
      return index;
    }
  }
  return undefined;
};

const ESCAPES: Record<string, string> = { n: "\n", r: "\r", t: "\t" };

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

    assignments.push({
      key,
      value,
      interpolatable: !(closingQuote !== undefined && quote === "'"),
      start: offset,
      end,
    });
    offset = end + 1;
  }

  return assignments;
};

const formatEnvValue = (value: string): string => {
  if (/^[\w.,:/@+=%-]*$/.test(value)) {
    return value;
  }
  if (!value.includes("'") && !value.includes("\\")) {
    return `'${value}'`;
  }
  return `"${value
    .replace(/[\\"$]/g, "\\$&")
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r")}"`;
};

type EnvEntry = {
  value: string;
  interpolatable: boolean;
};

const findClosingBrace = (input: string, start: number): number | undefined => {
  let depth = 1;
  for (let index = start; index < input.length; index++) {
    if (input[index] === "$" && input[index + 1] === "{") {
      depth += 1;
      index += 1;
    } else if (input[index] === "}") {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
    }
  }
  return undefined;
};

const interpolateString = (
  input: string,
  env: Record<string, EnvEntry>,
  processEnv: Record<string, string | undefined>,
  seen: Set<string>,
): string => {
  let output = "";
  for (let index = 0; index < input.length; index++) {
    if (input[index] !== "$") {
      output += input[index];
      continue;
    }
    const next = input[index + 1];
    if (next === "$") {
      output += "$";
      index += 1;
      continue;
    }
    if (next === "{") {
      const close = findClosingBrace(input, index + 2);
      if (close !== undefined) {
        const expr = input.slice(index + 2, close);
        const match = /^([A-Za-z_]\w*)(?:(:?-|:\+|\+|:\?|\?)(.*))?$/s.exec(
          expr,
        );
        if (match !== null) {
          const [, name = "", operator, word = ""] = match;
          const value = resolveInterpolatedValue(
            name,
            env,
            processEnv,
            new Set(seen),
          );
          const isSet = value !== undefined;
          const isNonEmpty = value !== undefined && value !== "";
          if (operator === undefined) {
            output += value ?? "";
          } else if (operator === ":-") {
            output += isNonEmpty
              ? value
              : interpolateString(word, env, processEnv, seen);
          } else if (operator === "-") {
            output += isSet
              ? value
              : interpolateString(word, env, processEnv, seen);
          } else if (operator === ":+") {
            output += isNonEmpty
              ? interpolateString(word, env, processEnv, seen)
              : "";
          } else if (operator === "+") {
            output += isSet
              ? interpolateString(word, env, processEnv, seen)
              : "";
          } else if (operator === ":?") {
            output += isNonEmpty ? value : "";
          } else if (operator === "?") {
            output += isSet ? value : "";
          }
          index = close;
          continue;
        }
      }
    }
    const bareMatch = /^([A-Za-z_]\w*)/.exec(input.slice(index + 1));
    if (bareMatch?.[1] !== undefined) {
      const name = bareMatch[1];
      const value = resolveInterpolatedValue(
        name,
        env,
        processEnv,
        new Set(seen),
      );
      output += value ?? "";
      index += name.length;
      continue;
    }
    output += "$";
  }
  return output;
};

const resolveInterpolatedValue = (
  key: string,
  env: Record<string, EnvEntry>,
  processEnv: Record<string, string | undefined>,
  seen = new Set<string>(),
): string | undefined => {
  const fromProcess = processEnv[key];
  if (fromProcess !== undefined) {
    return fromProcess;
  }
  const entry = env[key];
  if (entry === undefined || !entry.interpolatable || seen.has(key)) {
    return entry?.value;
  }
  seen.add(key);
  return interpolateString(entry.value, env, processEnv, seen);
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
    parseEnvAssignments(normalizeLineEndings(readEnvFileContent(rootDir))).map(
      ({ key, value }) => [key, value],
    ),
  );

export const hasEnvFile = (rootDir: string): boolean => {
  return existsSync(getEnvFilePath(rootDir));
};

export const loadExistingConfig = (
  rootDir: string,
  processEnv: Record<string, string | undefined> = process.env,
): Partial<SetupConfig> => {
  const envEntries = Object.fromEntries(
    parseEnvAssignments(normalizeLineEndings(readEnvFileContent(rootDir))).map(
      ({ key, value, interpolatable }) => [key, { value, interpolatable }],
    ),
  );
  const env = Object.fromEntries(
    Object.entries(envEntries).map(([key, entry]) => [key, entry.value]),
  );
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
    dnsEnabled:
      parseBooleanEnv(
        resolveInterpolatedValue("DNS_ENABLED", envEntries, processEnv),
      ) ?? false,
    dnsPort: parseInteger(
      resolveInterpolatedValue("DNS_PORT", envEntries, processEnv),
      53,
    ),
    dnsNameservers,
    smtpEnabled:
      parseBooleanEnv(
        resolveInterpolatedValue("SMTP_ENABLED", envEntries, processEnv),
      ) ?? false,
  };
};

type LayoutEntry = { key: string; value: string; wizardOwned: boolean };

const GOOGLE_ENV_KEYS = new Set(["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]);

const buildLayout = (config: SetupConfig): (LayoutEntry | undefined)[] => {
  const set = (key: string, value: string): LayoutEntry => ({
    key,
    value,
    wizardOwned: true,
  });
  const fallback = (key: string, value: string): LayoutEntry => ({
    key,
    value,
    wizardOwned: false,
  });
  return [
    set("DOMAIN", config.domain),
    set("FRONTEND_URL", config.frontendUrl),
    set("INSTANCES_DOMAIN", config.instancesDomain),
    set("INSTANCES_ACME_CHALLENGE_DOMAIN", config.instancesAcmeChallengeDomain),
    undefined,
    fallback("API_PORT", "8081"),
    fallback("INSTANCES_PORT", "8082"),
    undefined,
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
    undefined,
    set("CLOUDFLARE_API_TOKEN", config.cloudflareApiToken),
    undefined,
    fallback("DATA_DIR", "/app/data"),
    undefined,
    fallback("IS_HOSTED", "false"),
    fallback("ALLOW_GUEST", "false"),
    undefined,
    set("DNS_ENABLED", config.dnsEnabled ? "true" : "false"),
    set("DNS_PORT", String(config.dnsPort)),
    set("DNS_NAMESERVERS", formatNameservers(config.dnsNameservers)),
  ];
};

const formatAssignment = ({ key, value }: LayoutEntry): string =>
  `${key}=${formatEnvValue(value)}`;

export const buildEnvFileContent = (
  config: SetupConfig,
  existingContent = "",
): string => {
  const layout = buildLayout(config);
  if (existingContent.trim() === "") {
    return `${layout
      .map((entry) => (entry === undefined ? "" : formatAssignment(entry)))
      .join("\n")}\n`;
  }

  const entries = layout.filter((entry) => entry !== undefined);
  const byKey = new Map(entries.map((entry) => [entry.key, entry]));
  const content = normalizeLineEndings(existingContent);
  const assignments = parseEnvAssignments(content);
  const savedKeys = new Set(assignments.map(({ key }) => key));
  let output = "";
  let offset = 0;
  for (const { key, value, start, end } of assignments) {
    const entry = byKey.get(key);
    output += content.slice(offset, start);
    offset = end;
    if (entry === undefined && GOOGLE_ENV_KEYS.has(key)) {
      offset = end + 1;
    } else if (entry?.wizardOwned === true && value !== entry.value) {
      output += formatAssignment(entry);
    } else {
      output += content.slice(start, end);
    }
  }
  output += content.slice(offset);

  const added = entries.filter(({ key }) => !savedKeys.has(key));
  if (added.length === 0) {
    return output.endsWith("\n") ? output : `${output}\n`;
  }
  const separator = output.endsWith("\n") ? "" : "\n";
  return `${output}${separator}${added.map(formatAssignment).join("\n")}\n`;
};
