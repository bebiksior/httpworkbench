import { isIPv4 } from "node:net";
import { isSameOrSubdomain } from "shared";
import { getDomain as getRegistrableDomain } from "tldts";

export const normalizeDomain = (value: string): string => {
  const trimmed = value.trim().toLowerCase();
  const withoutProtocol = trimmed.replace(/^[a-z]+:\/\//i, "");
  const [host] = withoutProtocol.split(/[/?#]/, 1);
  return (host ?? "").replace(/\.+$/, "");
};

export const isValidDomain = (value: string): boolean => {
  const normalized = normalizeDomain(value);
  if (normalized === "" || normalized.length > 253) {
    return false;
  }

  return normalized
    .split(".")
    .every(
      (label) =>
        label.length > 0 &&
        label.length <= 63 &&
        /^[a-z0-9-]+$/i.test(label) &&
        !label.startsWith("-") &&
        !label.endsWith("-"),
    );
};

export const isRegisteredDomain = (value: string): boolean => {
  const normalized = normalizeDomain(value);
  return getRegistrableDomain(normalized) === normalized;
};

export const getDelegationZone = (domain: string): string => {
  const normalized = normalizeDomain(domain);
  return getRegistrableDomain(normalized) ?? normalized;
};

export const validateSeparateInstancesDomain = (
  value: string,
  domain: string,
): string | undefined => {
  if (!isValidDomain(value)) {
    return "Enter a valid domain name.";
  }
  const registrable = getRegistrableDomain(normalizeDomain(value));
  if (registrable === null) {
    return "Enter a domain you registered, not a public suffix.";
  }
  if (registrable === getRegistrableDomain(normalizeDomain(domain))) {
    return `Pick a domain outside ${registrable}; subdomains of it are still the same site as the app.`;
  }
  if (registrable !== normalizeDomain(value)) {
    return `Enter the registered domain itself (${registrable}), not a subdomain.`;
  }
  return undefined;
};

export const buildDefaultInstancesDomain = (domain: string): string => {
  return `instances.${normalizeDomain(domain)}`;
};

export const pickSubdomainInstancesDomain = (
  domain: string,
  savedInstancesDomain: string,
): string => {
  const saved = normalizeDomain(savedInstancesDomain);
  const registrable = getRegistrableDomain(saved);
  const isDelegatableSubdomain =
    isValidDomain(saved) &&
    registrable !== null &&
    registrable === getRegistrableDomain(normalizeDomain(domain)) &&
    !isSameOrSubdomain(domain, saved);
  return isDelegatableSubdomain ? saved : buildDefaultInstancesDomain(domain);
};

export const buildDefaultInstancesAcmeChallengeDomain = (
  domain: string,
): string => {
  return `_acme-challenge.instances-wildcard.${normalizeDomain(domain)}`;
};

export const buildDefaultNameservers = (domain: string): string[] => {
  const normalized = normalizeDomain(domain);
  return [`ns1.${normalized}`, `ns2.${normalized}`];
};

export const normalizeNameservers = (value: string | string[]): string[] => {
  const source = Array.isArray(value) ? value.join(",") : value;

  return source
    .split(",")
    .map((name) => normalizeDomain(name))
    .filter((name) => name !== "");
};

export const formatNameservers = (value: string[]): string => {
  return value.join(",");
};

export const isValidIpv4 = (value: string): boolean => {
  return isIPv4(value.trim());
};
