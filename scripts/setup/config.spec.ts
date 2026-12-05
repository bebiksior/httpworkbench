import { describe, expect, test } from "vitest";
import {
  buildDefaultInstancesAcmeChallengeDomain,
  buildDefaultInstancesDomain,
  buildDefaultNameservers,
  formatNameservers,
  isValidDomain,
  isValidIpv4,
  normalizeDomain,
  normalizeNameservers,
  pickSubdomainInstancesDomain,
  validateSeparateInstancesDomain,
} from "./config";

describe("setup config helpers", () => {
  test("normalizes domains from user input", () => {
    expect(normalizeDomain("https://Example.COM/path")).toBe("example.com");
  });

  test("builds delegated dns defaults", () => {
    expect(buildDefaultInstancesDomain("example.com")).toBe(
      "instances.example.com",
    );
    expect(buildDefaultInstancesAcmeChallengeDomain("example.com")).toBe(
      "_acme-challenge.instances-wildcard.example.com",
    );
    expect(buildDefaultNameservers("example.com")).toEqual([
      "ns1.example.com",
      "ns2.example.com",
    ]);
  });

  test("normalizes nameserver lists", () => {
    expect(
      normalizeNameservers("NS1.Example.com, ns2.example.com., ,"),
    ).toEqual(["ns1.example.com", "ns2.example.com"]);
    expect(formatNameservers(["ns1.example.com", "ns2.example.com"])).toBe(
      "ns1.example.com,ns2.example.com",
    );
  });

  test("validates domains and IPv4 addresses", () => {
    expect(isValidDomain("example.com")).toBe(true);
    expect(isValidDomain("bad domain")).toBe(false);
    expect(isValidIpv4("203.0.113.10")).toBe(true);
    expect(isValidIpv4(" 203.0.113.10 ")).toBe(true);
    expect(isValidIpv4("999.0.0.1")).toBe(false);
    expect(isValidIpv4("1.2.3")).toBe(false);
    expect(isValidIpv4("::1")).toBe(false);
  });
});

describe("validateSeparateInstancesDomain", () => {
  test("accepts an unrelated domain", () => {
    expect(
      validateSeparateInstancesDomain("hwbin.com", "httpworkbench.com"),
    ).toBeUndefined();
  });

  test("rejects the app domain, names under it and names above it", () => {
    expect(
      validateSeparateInstancesDomain("httpworkbench.com", "httpworkbench.com"),
    ).toBeDefined();
    expect(
      validateSeparateInstancesDomain(
        "x.httpworkbench.com",
        "httpworkbench.com",
      ),
    ).toBeDefined();
    expect(
      validateSeparateInstancesDomain("hwbin.com", "app.hwbin.com"),
    ).toBeDefined();
    expect(
      validateSeparateInstancesDomain(
        "capture.example.co.uk",
        "app.example.co.uk",
      ),
    ).toBeDefined();
    expect(
      validateSeparateInstancesDomain("i.hwbin.com", "httpworkbench.com"),
    ).toBe("Enter the registered domain itself (hwbin.com), not a subdomain.");
    expect(validateSeparateInstancesDomain("co.uk", "example.com")).toBe(
      "Enter a domain you registered, not a public suffix.",
    );
    expect(
      validateSeparateInstancesDomain(
        "example-interact.co.uk",
        "example.co.uk",
      ),
    ).toBeUndefined();
    expect(validateSeparateInstancesDomain("not a domain", "a.com")).toBe(
      "Enter a valid domain name.",
    );
  });
});

describe("pickSubdomainInstancesDomain", () => {
  test("keeps a saved zone under the app domain", () => {
    expect(
      pickSubdomainInstancesDomain("example.com", "capture.example.com"),
    ).toBe("capture.example.com");
  });

  test("keeps a saved sibling zone of a subdomain app", () => {
    expect(
      pickSubdomainInstancesDomain("app.example.com", "capture.example.com"),
    ).toBe("capture.example.com");
    expect(
      pickSubdomainInstancesDomain(
        "app.example.co.uk",
        "capture.example.co.uk",
      ),
    ).toBe("capture.example.co.uk");
  });

  test.each([
    ["app.example.com", ""],
    ["app.example.com", "app.example.com"],
    ["app.example.com", "example.com"],
    ["a.app.example.com", "app.example.com"],
    ["app.example.com", "hwbin.com"],
    ["app.example.com", "x.hwbin.com"],
    ["app.example.com", "bad zone.example.com"],
  ])("falls back to the default zone for %s with saved %j", (domain, saved) => {
    expect(pickSubdomainInstancesDomain(domain, saved)).toBe(
      `instances.${domain}`,
    );
  });
});
