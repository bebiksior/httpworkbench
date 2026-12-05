import { describe, expect, test } from "vitest";
import {
  buildDnsRecordsResult,
  buildDnsServiceResult,
  buildHttpHealthFallbackResult,
  buildHttpHealthSuccessResult,
} from "./verification";
import type { SetupConfig } from "./types";

const config: SetupConfig = {
  domain: "example.com",
  frontendUrl: "https://example.com",
  serverIp: "203.0.113.10",
  instancesDomain: "instances.example.com",
  instancesAcmeChallengeDomain:
    "_acme-challenge.instances-wildcard.example.com",
  jwtSecret: "secret",
  credentialsEncryptionKey: "credentials-key",
  authMode: "google",
  googleClientId: "google-client-id",
  googleClientSecret: "google-client-secret",
  cloudflareApiToken: "cloudflare-token",
  dnsEnabled: true,
  dnsPort: 53,
  dnsNameservers: ["ns1.example.com", "ns2.example.com"],
  smtpEnabled: false,
};

describe("setup verification helpers", () => {
  test("requires address records and a complete delegation for DNS verification", () => {
    const records = {
      config,
      rootRecords: [config.serverIp],
      ns1Records: [config.serverIp],
      ns2Records: [config.serverIp],
      delegatedNameservers: config.dnsNameservers,
    };
    const complete = buildDnsRecordsResult(records);
    expect(complete.success).toBe(true);
    expect(complete.items.map(({ ok }) => ok)).toEqual([
      true,
      true,
      true,
      true,
    ]);

    const incomplete = buildDnsRecordsResult({
      ...records,
      rootRecords: [],
      delegatedNameservers: ["ns1.example.com"],
    });
    expect(incomplete.success).toBe(false);
    expect(incomplete.items.map(({ ok }) => ok)).toEqual([
      false,
      true,
      true,
      false,
    ]);
    expect(incomplete.items[3]?.details).toContain("ns1.example.com");
  });

  test("builds health results for HTTPS and HTTP fallback states", () => {
    const httpsResult = buildHttpHealthSuccessResult({
      httpsUrl: "https://example.com/api/health",
      status: 200,
      body: '{"status":"ok"}',
    });
    expect(httpsResult.success).toBe(true);

    const fallbackResult = buildHttpHealthFallbackResult({
      httpsUrl: "https://example.com/api/health",
      httpUrl: "http://example.com/api/health",
      httpsError: new Error("certificate pending"),
      httpStatus: 200,
      httpBody: '{"status":"ok"}',
    });
    expect(fallbackResult.success).toBe(false);
    expect(fallbackResult.items[1]?.ok).toBe(true);
  });

  test("evaluates direct and public DNS service reachability", () => {
    const result = buildDnsServiceResult({
      config,
      directSoa: "ns1.example.com / hostmaster.instances.example.com",
      directNs: ["ns1.example.com", "ns2.example.com"],
      publicSoa: "ns1.example.com / hostmaster.instances.example.com",
    });

    expect(result.success).toBe(true);
    expect(result.items[0]?.details).toContain("Direct SOA");
  });
});
