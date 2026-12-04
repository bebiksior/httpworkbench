import { describe, expect, test, vi } from "vitest";

vi.mock("./commands", () => ({
  getDockerComposeBaseCommand: () => "docker compose",
}));

import {
  buildPort53CheckResult,
  buildCloudflareDomainActivationInstructions,
  buildCloudflareTokenInstructions,
  buildDnsRecordsInstructions,
  buildDnsServiceInstructions,
  buildDomainSetupInstructions,
  buildGoogleOauthClientSetupInstructions,
  buildHttpVerificationInstructions,
  buildInteractionDomainInstructions,
  buildNameserverInstructions,
  buildOauthInstructions,
  buildServerIpInstructions,
  buildStartServicesNote,
  getSuggestedServerIp,
} from "./steps";
import type { SetupConfig, SetupState } from "./types";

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
};

describe("setup step helpers", () => {
  test("builds combined DNS setup instructions", () => {
    const instructions = buildDnsRecordsInstructions(config);
    expect(instructions).toContain("example.com");
    expect(instructions).toContain("ns1.example.com");
    expect(instructions).toContain("instances.example.com");
    expect(instructions).toContain("NS   instances.example.com");
    expect(instructions).toContain("Do not create *.instances.example.com");
    expect(instructions).toContain(
      "_acme-challenge.instances.example.com as a CNAME",
    );
    expect(instructions).toContain("203.0.113.10");
    expect(instructions).toContain("Proxied or DNS only");
    expect(instructions).toContain(
      "Open public ports 53/tcp, 53/udp, 80, and 443",
    );
  });

  test("sends a separate instances domain to the registrar instead of Cloudflare", () => {
    const instructions = buildDnsRecordsInstructions({
      ...config,
      instancesDomain: "hwbin.com",
    });
    expect(instructions).not.toContain("NS   hwbin.com");
    expect(instructions).toContain("At the registrar of hwbin.com:");
    expect(instructions).toContain(
      "Set its nameservers to ns1.example.com and ns2.example.com.",
    );
    expect(instructions).toContain("glue records");
    expect(instructions).toContain("Turn off DNSSEC");
    expect(instructions).toContain("Do not add hwbin.com to Cloudflare");
    expect(instructions).not.toContain("Do not create *.");
    expect(instructions).toContain(
      "_acme-challenge.hwbin.com as a CNAME to _acme-challenge.instances-wildcard.example.com",
    );
  });

  test("delegates a sibling subdomain from Cloudflare when the app is on a subdomain", () => {
    const instructions = buildDnsRecordsInstructions({
      ...config,
      domain: "app.example.com",
    });
    expect(instructions).toContain("NS   instances.example.com");
    expect(instructions).not.toContain("At the registrar of");
  });

  test("builds service startup and onboarding instructions", () => {
    expect(buildStartServicesNote()).toContain("docker-compose.dns.yml");
    expect(buildStartServicesNote()).toContain("53/tcp and 53/udp");
    expect(buildOauthInstructions(config)).toContain(
      "https://example.com/api/auth/google/callback",
    );
    expect(buildDomainSetupInstructions()).toContain(
      "instances.yourdomain.com for interaction hosts",
    );
    expect(buildDomainSetupInstructions()).toContain(
      "one wildcard certificate",
    );
    expect(buildCloudflareTokenInstructions(config)).toContain(
      "Edit zone DNS template",
    );
    expect(buildInteractionDomainInstructions(config)).toContain(
      "Interaction zone:",
    );
    expect(buildInteractionDomainInstructions(config)).toContain(
      "Example hosts:",
    );
    expect(buildInteractionDomainInstructions(config)).toContain(
      "ACME challenge alias:",
    );
    expect(buildNameserverInstructions(config)).toContain(
      "ns1.example.com, ns2.example.com",
    );
    expect(buildCloudflareDomainActivationInstructions(config)).toContain(
      "Replace the current nameservers with the two Cloudflare nameservers.",
    );
    expect(
      buildGoogleOauthClientSetupInstructions({
        frontendUrl: "https://example.com",
      }),
    ).toContain("Create an OAuth 2.0 Client ID.");
  });

  test("builds HTTP and DNS verification instructions", () => {
    expect(buildHttpVerificationInstructions(config)).toContain(
      "https://example.com/api/health",
    );
    expect(buildHttpVerificationInstructions(config)).toContain(
      "First startup provisions the main app certificate and the instances wildcard certificate.",
    );
    expect(buildDnsServiceInstructions(config)).toContain(
      "dig demo.instances.example.com A",
    );
    expect(buildDnsServiceInstructions(config)).toContain(
      "dig @203.0.113.10 _acme-challenge.instances.example.com CNAME",
    );
  });

  test("uses the detected server IP as the suggested default", () => {
    const state: SetupState = {
      version: 1,
      currentStep: "collect-config",
      detectedServerIp: "203.0.113.10",
    };

    expect(getSuggestedServerIp({}, state)).toBe("203.0.113.10");
    expect(getSuggestedServerIp({ serverIp: "198.51.100.12" }, undefined)).toBe(
      "198.51.100.12",
    );
    expect(buildServerIpInstructions(state)).toContain("Detected public IPv4");
  });

  test("builds a clear port 53 conflict result", () => {
    expect(buildPort53CheckResult(undefined)).toEqual({
      label: "Host port 53 is available",
      ok: true,
      details: "Nothing is listening on port 53.",
    });

    expect(
      buildPort53CheckResult(
        "udp   UNCONN 0      0      127.0.0.53:53      0.0.0.0:*",
      ).details,
    ).toContain("Port 53 is already in use.");
  });
});
