import { describe, expect, test, vi } from "vitest";

vi.mock("./commands", () => ({
  getDockerComposeBaseCommand: () => "docker-compose",
}));

import {
  buildFinalChecklist,
  createInitialState,
  ensureConfig,
  getAdminAccountCommand,
  getComposeCommand,
  getNextWizardStep,
  getStepIndex,
  shouldRestartAtCollectConfig,
} from "./flow";
import type { SetupConfig, SetupState } from "./types";

const baseConfig: SetupConfig = {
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

describe("setup flow helpers", () => {
  test("creates the initial setup state", () => {
    expect(createInitialState()).toEqual({
      version: 1,
      currentStep: "preflight",
    });
  });

  test("returns a stable step ordering", () => {
    expect(getStepIndex("preflight")).toBeLessThan(getStepIndex("verify-http"));
    expect(getStepIndex("done")).toBeGreaterThan(getStepIndex("oauth"));
  });

  test("requires collect-config when saved config is incomplete later in the flow", () => {
    const state: SetupState = {
      version: 1,
      currentStep: "verify-http",
    };

    expect(
      shouldRestartAtCollectConfig(state, {
        ...baseConfig,
        instancesAcmeChallengeDomain: undefined,
      }),
    ).toBe(true);
    expect(shouldRestartAtCollectConfig(state, baseConfig)).toBe(false);
  });

  test("requires collect-config when saved config contains blank strings", () => {
    const state: SetupState = {
      version: 1,
      currentStep: "verify-http",
    };

    expect(
      shouldRestartAtCollectConfig(state, {
        ...baseConfig,
        instancesDomain: "",
      }),
    ).toBe(true);
    expect(
      shouldRestartAtCollectConfig(state, {
        ...baseConfig,
        credentialsEncryptionKey: "",
      }),
    ).toBe(true);
  });

  test("computes the next wizard step for the mandatory interaction flow", () => {
    expect(getNextWizardStep("collect-config")).toBe("verify-dns-records");
    expect(getNextWizardStep("verify-dns-records")).toBe("oauth");
    expect(getNextWizardStep("oauth")).toBe("start-stack");
    expect(getNextWizardStep("verify-http")).toBe("verify-dns-service");
  });

  test("always uses the DNS compose override and updated interaction checklist", () => {
    expect(getComposeCommand(baseConfig)).toBe(
      "docker-compose -f docker-compose.yml -f docker-compose.dns.yml up -d --build",
    );

    const checklist = buildFinalChecklist(baseConfig);
    expect(checklist).toContain("- Open https://example.com");
    expect(checklist[1]).toContain("<instance>.instances.example.com");
    expect(checklist[2]).toContain("dig <instance>.instances.example.com A");
    expect(checklist[3]).toContain(
      "curl https://<instance>.instances.example.com",
    );
  });

  test("keeps the SMTP compose override when SMTP is enabled", () => {
    const smtpConfig: SetupConfig = {
      ...baseConfig,
      authMode: "password",
      smtpEnabled: true,
    };
    expect(getComposeCommand(smtpConfig)).toBe(
      "docker-compose -f docker-compose.yml -f docker-compose.dns.yml -f docker-compose.smtp.yml up -d --build",
    );
    expect(getAdminAccountCommand(smtpConfig)).toBe(
      "docker-compose -f docker-compose.yml -f docker-compose.dns.yml -f docker-compose.smtp.yml exec backend bun run user:password admin",
    );
    const checklist = buildFinalChecklist(smtpConfig);
    expect(checklist[1]).toContain("-f docker-compose.smtp.yml exec backend");
    expect(checklist.at(-1)).toContain("-f docker-compose.smtp.yml up -d");
  });

  test("throws when required config is missing", () => {
    expect(() =>
      ensureConfig(
        {
          ...baseConfig,
          dnsEnabled: false,
        },
        "start-stack",
      ),
    ).toThrow("Missing saved configuration before start-stack");
    expect(() =>
      ensureConfig(
        {
          ...baseConfig,
          dnsNameservers: [],
        },
        "start-stack",
      ),
    ).toThrow("Missing saved configuration before start-stack");
    expect(ensureConfig(baseConfig, "done")).toEqual(baseConfig);
  });

  test("only requires Google credentials in Google mode", () => {
    const passwordConfig: SetupConfig = {
      ...baseConfig,
      authMode: "password",
      googleClientId: "",
      googleClientSecret: "",
    };
    expect(ensureConfig(passwordConfig, "start-stack")).toEqual(passwordConfig);
    expect(() =>
      ensureConfig({ ...passwordConfig, authMode: "google" }, "start-stack"),
    ).toThrow("Missing saved configuration before start-stack");
  });
});
