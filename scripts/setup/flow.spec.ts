import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test, vi } from "vitest";

vi.mock("./commands", () => ({
  getDockerComposeBaseCommand: () => "docker-compose",
}));

import {
  buildFinalChecklist,
  ensureConfig,
  getAdminAccountCommand,
  getComposeCommand,
  getRemainingWizardSteps,
  shouldRestartAtCollectConfig,
} from "./flow";
import { loadState, saveState } from "./state";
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
  test("restarts later setup steps when required config is missing or blank", () => {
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

  test("ignores obsolete checkpoints instead of treating them as completed setup", ({
    onTestFinished,
  }) => {
    const dir = mkdtempSync(join(tmpdir(), "httpworkbench-setup-"));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    const saved: SetupState = { version: 1, currentStep: "verify-http" };
    saveState(dir, saved);
    expect(loadState(dir)).toEqual(saved);
    writeFileSync(
      join(dir, ".httpworkbench", "setup-state.json"),
      JSON.stringify({ ...saved, currentStep: "verify-main-dns" }),
    );
    expect(loadState(dir)).toBeUndefined();
  });

  test("resumes at the interrupted step without rerunning the stack start", () => {
    expect(getRemainingWizardSteps("verify-http")).toEqual([
      "verify-http",
      "verify-dns-service",
    ]);
    expect(getRemainingWizardSteps("done")).toEqual([]);
  });

  test("recollects incomplete config on resume without skipping preflight", () => {
    const config = { ...baseConfig, jwtSecret: undefined };
    expect(
      shouldRestartAtCollectConfig(
        { version: 1, currentStep: "preflight" },
        config,
      ),
    ).toBe(false);
    expect(
      shouldRestartAtCollectConfig(
        { version: 1, currentStep: "verify-http" },
        config,
      ),
    ).toBe(true);
    expect(() => ensureConfig(config, "verify-http")).toThrow(
      "Missing saved configuration",
    );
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
