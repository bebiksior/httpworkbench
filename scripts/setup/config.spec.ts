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
    expect(isValidIpv4("999.0.0.1")).toBe(false);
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
