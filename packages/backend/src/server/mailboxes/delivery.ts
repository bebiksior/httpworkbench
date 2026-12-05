import type { MxRecord } from "node:dns";
import { Resolver } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import type { SmtpRelay } from "../../config";
import {
  sendSmtp,
  type SmtpClientOptions,
  type SmtpEnvelope,
} from "../smtp/client";
import {
  SmtpConnectionError,
  SmtpTransientError,
  SmtpUnknownOutcomeError,
  type SmtpDeliveryResult,
  type SmtpRecipientFailure,
} from "../smtp/errors";
import { matchInstanceZone } from "../nameResolution";

export type DeliveryConfig = {
  instancesDomain: string;
  instancesDomainAliases?: readonly string[];
  localSmtpPort: number;
  heloName: string;
  relay?: SmtpRelay;
};

export type DeliveryDeps = {
  send: (
    options: SmtpClientOptions,
    envelope: SmtpEnvelope,
  ) => Promise<SmtpDeliveryResult>;
  resolveMx: (domain: string) => Promise<MxRecord[]>;
  resolveAddresses: (host: string) => Promise<string[]>;
};

const commandTimeoutMs = 15_000;
const deliveryDeadlineMs = 45_000;
const maxMxHostsTried = 3;
const maxAddressesTriedPerHost = 3;

const privateRanges = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const) {
  privateRanges.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
  ["::", 96],
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001::", 32],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
] as const) {
  privateRanges.addSubnet(network, prefix, "ipv6");
}

export const isPublicAddress = (address: string) => {
  const family = isIP(address);
  if (family === 0) {
    return false;
  }
  return !privateRanges.check(address, family === 4 ? "ipv4" : "ipv6");
};

const dnsErrorCode = (error: unknown): string | undefined =>
  error instanceof Error && "code" in error && typeof error.code === "string"
    ? error.code
    : undefined;

const resolver = new Resolver({ timeout: 4_000, tries: 2 });

const defaultDeps: DeliveryDeps = {
  send: sendSmtp,
  resolveMx: (domain) => resolver.resolveMx(domain),
  resolveAddresses: async (host) => {
    const [v4, v6] = await Promise.allSettled([
      resolver.resolve4(host),
      resolver.resolve6(host),
    ]);
    const addresses = [
      ...(v4.status === "fulfilled" ? v4.value : []),
      ...(v6.status === "fulfilled" ? v6.value : []),
    ];
    if (addresses.length > 0) {
      return addresses;
    }
    const transient = [v4, v6]
      .flatMap((outcome) =>
        outcome.status === "rejected" ? [outcome.reason] : [],
      )
      .find((error) => {
        const code = dnsErrorCode(error);
        return code !== "ENODATA" && code !== "ENOTFOUND";
      });
    if (transient !== undefined) {
      throw transient;
    }
    return [];
  },
};

const rejectAll = (
  recipients: string[],
  error: string,
): SmtpDeliveryResult => ({
  accepted: [],
  rejected: recipients.map((address) => ({ address, error })),
});

const unknownOutcome = (
  error: SmtpUnknownOutcomeError,
  message: string,
): SmtpDeliveryResult => ({
  accepted: [],
  rejected: [
    ...error.rejected,
    ...error.unconfirmed.map((address) => ({ address, error: message })),
  ],
});

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : "Delivery failed";

const domainOf = (address: string) =>
  address.slice(address.lastIndexOf("@") + 1).toLowerCase();

const isLocalRecipient = (address: string, zones: readonly string[]) =>
  matchInstanceZone(domainOf(address), zones) !== undefined;

const prefixRejections = (
  result: SmtpDeliveryResult,
  prefix: string,
): SmtpDeliveryResult => ({
  accepted: result.accepted,
  rejected: result.rejected.map(({ address, error }) => ({
    address,
    error: `${prefix}: ${error}`,
  })),
});

const flattenResult = (result: SmtpDeliveryResult): SmtpDeliveryResult => ({
  accepted: result.accepted,
  rejected: [...result.rejected, ...(result.deferred ?? [])],
});

const transientFailure = (error: SmtpTransientError, recipients: string[]) =>
  error.result === undefined
    ? rejectAll(recipients, error.message)
    : flattenResult(error.result);

const attempt = async (
  deps: DeliveryDeps,
  options: SmtpClientOptions,
  envelope: SmtpEnvelope,
) => {
  try {
    return flattenResult(await deps.send(options, envelope));
  } catch (error) {
    if (error instanceof SmtpUnknownOutcomeError) {
      return unknownOutcome(error, error.message);
    }
    if (error instanceof SmtpTransientError) {
      return transientFailure(error, envelope.to);
    }
    return rejectAll(envelope.to, errorMessage(error));
  }
};

const lookupMxHosts = async (
  deps: DeliveryDeps,
  domain: string,
): Promise<string[] | string> => {
  try {
    const records = await deps.resolveMx(domain);
    if (records.length === 0) {
      return [domain];
    }
    const hosts = records
      .toSorted((a, b) => a.priority - b.priority)
      .map(({ exchange }) => exchange.replace(/\.$/, ""));
    return hosts.every((host) => host === "")
      ? "Domain does not accept mail"
      : hosts.filter((host) => host !== "");
  } catch (error) {
    const code = dnsErrorCode(error);
    if (code === "ENODATA") {
      return [domain];
    }
    if (code === "ENOTFOUND") {
      return `Domain ${domain} not found`;
    }
    return `Could not look up mail servers for ${domain}${code === undefined ? "" : ` (${code})`}, try again later`;
  }
};

const timing = (deadlineAt: number) => ({
  timeoutMs: commandTimeoutMs,
  deadlineMs: Math.max(0, deadlineAt - Date.now()),
});

const deliverToDomain = async (
  deps: DeliveryDeps,
  config: DeliveryConfig,
  domain: string,
  envelope: SmtpEnvelope,
  deadlineAt: number,
): Promise<SmtpDeliveryResult> => {
  const hosts = await lookupMxHosts(deps, domain);
  if (typeof hosts === "string") {
    return rejectAll(envelope.to, hosts);
  }

  const accepted: string[] = [];
  const permanentRejected: SmtpRecipientFailure[] = [];
  let remaining = [...envelope.to];
  let lastDeferred = remaining.map((address) => ({
    address,
    error: `No reachable mail server for ${domain}`,
  }));

  for (const host of hosts.slice(0, maxMxHostsTried)) {
    if (remaining.length === 0 || Date.now() >= deadlineAt) {
      break;
    }
    let resolved: string[];
    try {
      resolved = await deps.resolveAddresses(host);
    } catch (error) {
      const code = dnsErrorCode(error);
      const message =
        code === "ENOTFOUND"
          ? `${host} not found`
          : `Could not look up addresses for ${host}${code === undefined ? "" : ` (${code})`}, try again later`;
      lastDeferred = remaining.map((address) => ({ address, error: message }));
      continue;
    }
    const addresses = resolved
      .filter(isPublicAddress)
      .slice(0, maxAddressesTriedPerHost);
    if (addresses.length === 0) {
      lastDeferred = remaining.map((address) => ({
        address,
        error: `${host} has no public address`,
      }));
      continue;
    }
    for (const address of addresses) {
      if (remaining.length === 0 || Date.now() >= deadlineAt) {
        return { accepted, rejected: [...permanentRejected, ...lastDeferred] };
      }
      try {
        const result = await deps.send(
          {
            host,
            address,
            port: 25,
            tls: "opportunistic",
            verifyCertificate: false,
            heloName: config.heloName,
            ...timing(deadlineAt),
          },
          { ...envelope, to: remaining },
        );
        accepted.push(...result.accepted);
        permanentRejected.push(...result.rejected);
        if (result.deferred !== undefined && result.deferred.length > 0) {
          remaining = result.deferred.map(({ address: target }) => target);
          lastDeferred = result.deferred.map(({ address: target, error }) => ({
            address: target,
            error: `${host}: ${error}`,
          }));
          continue;
        }
        return { accepted, rejected: permanentRejected };
      } catch (error) {
        if (error instanceof SmtpUnknownOutcomeError) {
          return {
            accepted,
            rejected: [
              ...permanentRejected,
              ...unknownOutcome(error, `${host}: ${error.message}`).rejected,
            ],
          };
        }
        if (error instanceof SmtpTransientError) {
          if (error.result !== undefined) {
            accepted.push(...error.result.accepted);
            if (error.result.deferred !== undefined) {
              permanentRejected.push(...error.result.rejected);
              remaining = error.result.deferred.map(
                ({ address: target }) => target,
              );
              lastDeferred = error.result.deferred.map(
                ({ address: target, error: reason }) => ({
                  address: target,
                  error: `${host}: ${reason}`,
                }),
              );
              if (remaining.length === 0) {
                return { accepted, rejected: permanentRejected };
              }
            } else {
              const retries =
                error.result.rejected.length > 0
                  ? error.result.rejected
                  : remaining.map((target) => ({
                      address: target,
                      error: error.message,
                    }));
              lastDeferred = retries.map(
                ({ address: target, error: reason }) => ({
                  address: target,
                  error: `${host}: ${reason}`,
                }),
              );
            }
          } else {
            lastDeferred = remaining.map((target) => ({
              address: target,
              error: `${host}: ${error.message}`,
            }));
          }
          continue;
        }
        if (!(error instanceof SmtpConnectionError)) {
          return {
            accepted,
            rejected: [
              ...permanentRejected,
              ...rejectAll(remaining, errorMessage(error)).rejected,
            ],
          };
        }
        lastDeferred = remaining.map((target) => ({
          address: target,
          error: `${host}: ${error.message}`,
        }));
      }
    }
  }
  return {
    accepted,
    rejected: [...permanentRejected, ...lastDeferred],
  };
};

const groupByDomain = (recipients: string[]) => {
  const groups = new Map<string, string[]>();
  for (const recipient of recipients) {
    const domain = domainOf(recipient);
    groups.set(domain, [...(groups.get(domain) ?? []), recipient]);
  }
  return groups;
};

export const deliverMail = async (
  config: DeliveryConfig,
  envelope: SmtpEnvelope,
  deps: DeliveryDeps = defaultDeps,
): Promise<SmtpDeliveryResult> => {
  const deadlineAt = Date.now() + deliveryDeadlineMs;
  const local = envelope.to.filter((address) =>
    isLocalRecipient(address, [
      config.instancesDomain,
      ...(config.instancesDomainAliases ?? []),
    ]),
  );
  const external = envelope.to.filter((address) => !local.includes(address));
  const tasks: Promise<SmtpDeliveryResult>[] = [];

  if (local.length > 0) {
    tasks.push(
      attempt(
        deps,
        {
          host: "127.0.0.1",
          port: config.localSmtpPort,
          tls: "none",
          verifyCertificate: false,
          heloName: config.heloName,
          ...timing(deadlineAt),
        },
        { ...envelope, to: local },
      ),
    );
  }

  const { relay } = config;
  if (external.length > 0 && relay !== undefined) {
    tasks.push(
      attempt(
        deps,
        {
          host: relay.host,
          port: relay.port,
          tls: relay.secure ? "implicit" : "starttls",
          verifyCertificate: true,
          auth: relay.auth,
          heloName: config.heloName,
          ...timing(deadlineAt),
        },
        { ...envelope, to: external },
      ).then((result) => prefixRejections(result, relay.name)),
    );
  }

  if (relay === undefined) {
    for (const [domain, recipients] of groupByDomain(external)) {
      tasks.push(
        deliverToDomain(
          deps,
          config,
          domain,
          { ...envelope, to: recipients },
          deadlineAt,
        ),
      );
    }
  }

  const results = await Promise.all(tasks);
  return {
    accepted: results.flatMap((result) => result.accepted),
    rejected: results.flatMap((result) => result.rejected),
  };
};
