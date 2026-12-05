import {
  buildPublicConfig,
  isSameOrSubdomain,
  normalizeDnsName,
  parseBooleanEnv,
  parseOptionalPositiveIntegerEnv,
  resolveDomain,
  resolveInstancesDomain,
} from "shared";

const defaultDnsPort = 53;
const defaultSmtpPort = 25;
const env: Record<string, string | undefined> = Bun.env;
const appConfig = buildPublicConfig(env);

const reapUnusedAfterHours = parseOptionalPositiveIntegerEnv(
  env.REAP_UNUSED_INSTANCES_AFTER_HOURS,
);

export const authMode = appConfig.authMode;

export const instancePolicies = {
  isHosted: appConfig.isHosted,
  allowGuest: appConfig.allowGuest,
  defaultTtlMs: appConfig.defaultTtlMs,
  maxTtlMs: appConfig.maxTtlMs,
  maxInstancesPerOwner: appConfig.maxInstancesPerOwner,
  rawLimitBytes: appConfig.rawLimitBytes,
  reapUnusedAfterMs:
    reapUnusedAfterHours === undefined
      ? undefined
      : reapUnusedAfterHours * 60 * 60 * 1000,
};

export type DnsConfig = {
  dnsEnabled: boolean;
  instancesDomain: string;
  instancesDomainAliases?: readonly string[];
  instancesAcmeChallengeDomain: string;
  instancesDnsCnames?: ReadonlyMap<string, string>;
  dnsPort?: number;
  dnsNameservers?: string[];
  publicIp?: string;
};

const isValidPort = (port: number) =>
  Number.isInteger(port) && port >= 1 && port <= 65535;

export const parsePortEnv = (
  name: string,
  value: string | undefined,
  fallback: number,
): number => {
  const source = value?.trim() ?? "";
  if (source === "") {
    return fallback;
  }
  const port = /^\d+$/.test(source) ? Number(source) : Number.NaN;
  if (!isValidPort(port)) {
    throw new Error(`${name} must be a port number from 1 to 65535`);
  }
  return port;
};

const parseNameservers = (
  value: string | undefined,
  domain: string | undefined,
): string[] | undefined => {
  const fallbackDomain = resolveDomain(domain);

  const defaults =
    fallbackDomain === undefined
      ? undefined
      : [`ns1.${fallbackDomain}`, `ns2.${fallbackDomain}`];

  const source = value?.trim() === "" ? undefined : value;
  const names = (source ?? defaults?.join(","))
    ?.split(",")
    .map((name) => normalizeDnsName(name))
    .filter((name) => name !== "");

  if (names === undefined || names.length === 0) {
    return undefined;
  }

  return names;
};

export const parseInstancesDomainAliases = (
  value: string | undefined,
  instancesDomain: string,
): string[] => [
  ...new Set(
    (value ?? "")
      .split(",")
      .map(normalizeDnsName)
      .filter((alias) => alias !== "" && alias !== instancesDomain),
  ),
];

export const assertInstancesDomainLayout = (params: {
  domain: string | undefined;
  instancesDomain: string;
  aliases: readonly string[];
  instancesAcmeChallengeDomain: string;
  nameservers: string[] | undefined;
}) => {
  const { domain, instancesAcmeChallengeDomain, nameservers } = params;
  const zones = [params.instancesDomain, ...params.aliases];
  for (const zone of zones) {
    if (isSameOrSubdomain(instancesAcmeChallengeDomain, zone)) {
      throw new Error(
        `INSTANCES_ACME_CHALLENGE_DOMAIN (${instancesAcmeChallengeDomain}) must not be inside instances domain ${zone}`,
      );
    }
    if (domain !== undefined && isSameOrSubdomain(domain, zone)) {
      throw new Error(
        `DOMAIN (${domain}) must not be inside instances domain ${zone}`,
      );
    }
    const nestedNameserver = nameservers?.find((name) =>
      isSameOrSubdomain(name, zone),
    );
    if (nestedNameserver !== undefined) {
      throw new Error(
        `DNS nameserver ${nestedNameserver} must not be inside instances domain ${zone}`,
      );
    }
    const overlapping = zones.find(
      (other) => other !== zone && isSameOrSubdomain(other, zone),
    );
    if (overlapping !== undefined) {
      throw new Error(
        `Instances domains ${overlapping} and ${zone} must not overlap`,
      );
    }
  }
};

export const parseInstancesDnsCnames = (
  value: string | undefined,
  zones: readonly string[],
): ReadonlyMap<string, string> => {
  const records = new Map<string, string>();
  for (const entry of (value ?? "").split(",")) {
    if (entry.trim() === "") {
      continue;
    }
    const [name = "", target = "", ...rest] = entry.split("=");
    const host = normalizeDnsName(name);
    const destination = normalizeDnsName(target);
    if (host === "" || destination === "" || rest.length > 0) {
      throw new Error(
        `INSTANCES_DNS_CNAMES entry "${entry.trim()}" must look like name=target`,
      );
    }
    if (!zones.some((zone) => host !== zone && isSameOrSubdomain(host, zone))) {
      throw new Error(
        `INSTANCES_DNS_CNAMES name ${host} must be under an instances domain (${zones.join(", ")})`,
      );
    }
    records.set(host, destination);
  }
  return records;
};

const buildDnsConfig = (
  runtimeEnv: Record<string, string | undefined>,
): DnsConfig => {
  const normalizedDomain = resolveDomain(runtimeEnv.DOMAIN);
  const instancesDomain = resolveInstancesDomain(runtimeEnv);
  const instancesDomainAliases = parseInstancesDomainAliases(
    runtimeEnv.INSTANCES_DOMAIN_ALIASES,
    instancesDomain,
  );
  const fallbackInstancesAcmeChallengeDomain =
    normalizedDomain === undefined
      ? "_acme-challenge.instances-wildcard.localhost"
      : `_acme-challenge.instances-wildcard.${normalizedDomain}`;
  const instancesAcmeChallengeDomain = normalizeDnsName(
    runtimeEnv.INSTANCES_ACME_CHALLENGE_DOMAIN ??
      fallbackInstancesAcmeChallengeDomain,
  );
  const dnsEnabled = parseBooleanEnv(runtimeEnv.DNS_ENABLED) ?? false;
  if (!dnsEnabled) {
    assertInstancesDomainLayout({
      domain: normalizedDomain,
      instancesDomain,
      aliases: instancesDomainAliases,
      instancesAcmeChallengeDomain,
      nameservers: undefined,
    });
    return {
      dnsEnabled: false,
      instancesDomain,
      instancesDomainAliases,
      instancesAcmeChallengeDomain,
    };
  }

  const dnsNameservers = parseNameservers(
    runtimeEnv.DNS_NAMESERVERS,
    runtimeEnv.DOMAIN,
  );
  assertInstancesDomainLayout({
    domain: normalizedDomain,
    instancesDomain,
    aliases: instancesDomainAliases,
    instancesAcmeChallengeDomain,
    nameservers: dnsNameservers,
  });

  return {
    dnsEnabled: true,
    instancesDomain,
    instancesDomainAliases,
    instancesAcmeChallengeDomain,
    instancesDnsCnames: parseInstancesDnsCnames(
      runtimeEnv.INSTANCES_DNS_CNAMES,
      [instancesDomain, ...instancesDomainAliases],
    ),
    dnsPort: parsePortEnv("DNS_PORT", runtimeEnv.DNS_PORT, defaultDnsPort),
    dnsNameservers,
    publicIp: runtimeEnv.PUBLIC_IP?.trim(),
  };
};

export const dnsConfig = buildDnsConfig(env);

export type SmtpConfig = {
  smtpEnabled: boolean;
  instancesDomain: string;
  instancesDomainAliases?: readonly string[];
  smtpPort?: number;
};

const buildSmtpConfig = (
  runtimeEnv: Record<string, string | undefined>,
): SmtpConfig => {
  const instancesDomain = resolveInstancesDomain(runtimeEnv);
  const instancesDomainAliases = parseInstancesDomainAliases(
    runtimeEnv.INSTANCES_DOMAIN_ALIASES,
    instancesDomain,
  );
  const smtpEnabled = parseBooleanEnv(runtimeEnv.SMTP_ENABLED) ?? false;
  if (!smtpEnabled) {
    return {
      smtpEnabled: false,
      instancesDomain,
      instancesDomainAliases,
    };
  }

  return {
    smtpEnabled: true,
    instancesDomain,
    instancesDomainAliases,
    smtpPort: parsePortEnv("SMTP_PORT", runtimeEnv.SMTP_PORT, defaultSmtpPort),
  };
};

export const smtpConfig = buildSmtpConfig(env);

export type SmtpRelay = {
  name: string;
  host: string;
  port: number;
  secure: boolean;
  auth?: { user: string; pass: string };
};

export type MailSendingConfig = {
  enabled: boolean;
  relay?: SmtpRelay;
};

export const parseSmtpRelayUrl = (value: string | undefined) => {
  const source = value?.trim();
  if (source === undefined || source === "") {
    return undefined;
  }
  const url = new URL(source);
  if (url.protocol !== "smtp:" && url.protocol !== "smtps:") {
    throw new Error("SMTP_RELAY_URL must use smtp:// or smtps://");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (host === "") {
    throw new Error("SMTP_RELAY_URL must include a host");
  }
  const secure = url.protocol === "smtps:";
  const port = url.port === "" ? (secure ? 465 : 587) : Number(url.port);
  if (!isValidPort(port)) {
    throw new Error("SMTP_RELAY_URL port must be from 1 to 65535");
  }
  const user = decodeURIComponent(url.username);
  return {
    name: host,
    host,
    port,
    secure,
    auth:
      user === ""
        ? undefined
        : { user, pass: decodeURIComponent(url.password) },
  } satisfies SmtpRelay;
};

const smtp2goRelay = (
  username: string | undefined,
  password: string | undefined,
): SmtpRelay | undefined => {
  const user = username?.trim() ?? "";
  const pass = password ?? "";
  if (user === "" && pass === "") {
    return undefined;
  }
  if (user === "" || pass === "") {
    throw new Error("Set both SMTP2GO_USERNAME and SMTP2GO_PASSWORD");
  }
  return {
    name: "SMTP2GO",
    host: "mail.smtp2go.com",
    port: 2525,
    secure: false,
    auth: { user, pass },
  };
};

export const resolveMailRelay = (
  runtimeEnv: Record<string, string | undefined>,
): SmtpRelay | undefined => {
  const custom = parseSmtpRelayUrl(runtimeEnv.SMTP_RELAY_URL);
  const smtp2go = smtp2goRelay(
    runtimeEnv.SMTP2GO_USERNAME,
    runtimeEnv.SMTP2GO_PASSWORD,
  );
  if (custom !== undefined && smtp2go !== undefined) {
    throw new Error(
      "Set either SMTP_RELAY_URL or SMTP2GO credentials, not both",
    );
  }
  return smtp2go ?? custom;
};

export const mailSendingConfig: MailSendingConfig = {
  enabled: appConfig.smtpSendingEnabled,
  relay: resolveMailRelay(env),
};
