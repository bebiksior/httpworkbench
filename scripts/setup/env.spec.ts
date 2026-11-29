import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import * as path from "node:path";
import { describe, expect, test } from "vitest";
import {
  buildEnvFileContent,
  getEnvFilePath,
  hasEnvFile,
  loadExistingConfig,
  readEnvFile,
  readEnvFileContent,
} from "./env";
import type { SetupConfig } from "./types";

describe("setup env helpers", () => {
  test("loads safely when .env does not exist", () => {
    const tempDir = mkdtempSync(path.join(os.tmpdir(), "httpworkbench-setup-"));

    try {
      expect(hasEnvFile(tempDir)).toBe(false);
      expect(getEnvFilePath(tempDir)).toBe(path.join(tempDir, ".env"));
      expect(loadExistingConfig(tempDir)).toEqual({
        domain: "",
        frontendUrl: undefined,
        instancesDomain: "",
        instancesAcmeChallengeDomain: "",
        serverIp: undefined,
        jwtSecret: undefined,
        credentialsEncryptionKey: undefined,
        authMode: "password",
        googleClientId: undefined,
        googleClientSecret: undefined,
        cloudflareApiToken: undefined,
        dnsEnabled: false,
        dnsPort: 53,
        dnsNameservers: [],
      });
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test("falls back to https://domain when FRONTEND_URL is missing", () => {
    const tempDir = mkdtempSync(path.join(os.tmpdir(), "httpworkbench-setup-"));

    try {
      writeFileSync(
        getEnvFilePath(tempDir),
        ["DOMAIN=example.com", "DNS_ENABLED=true"].join("\n"),
      );

      expect(hasEnvFile(tempDir)).toBe(true);
      expect(loadExistingConfig(tempDir)).toMatchObject({
        domain: "example.com",
        frontendUrl: "https://example.com",
        instancesDomain: "instances.example.com",
        instancesAcmeChallengeDomain:
          "_acme-challenge.instances-wildcard.example.com",
        dnsEnabled: true,
        serverIp: undefined,
        dnsNameservers: ["ns1.example.com", "ns2.example.com"],
      });
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test("writes only the env keys used by the current setup flow", () => {
    const content = buildEnvFileContent({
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
    });

    expect(content).toContain("PUBLIC_IP=203.0.113.10");
    expect(content).toContain("CREDENTIALS_ENCRYPTION_KEY=credentials-key");
    expect(content).toContain("CLOUDFLARE_API_TOKEN=cloudflare-token");
    expect(content).toContain("IS_HOSTED=false");
    expect(content).not.toContain("AUTO_HTTPS=");
    expect(content).not.toContain("TLS_MAIN_DIRECTIVE=");
    expect(content).not.toContain("TLS_WILDCARD_DIRECTIVE=");
  });

  test("omits Google credentials in password mode", () => {
    const content = buildEnvFileContent({
      domain: "example.com",
      frontendUrl: "https://example.com",
      serverIp: "203.0.113.10",
      instancesDomain: "instances.example.com",
      instancesAcmeChallengeDomain:
        "_acme-challenge.instances-wildcard.example.com",
      jwtSecret: "secret",
      credentialsEncryptionKey: "credentials-key",
      authMode: "password",
      googleClientId: "",
      googleClientSecret: "",
      cloudflareApiToken: "cloudflare-token",
      dnsEnabled: true,
      dnsPort: 53,
      dnsNameservers: ["ns1.example.com", "ns2.example.com"],
    });

    expect(content).toContain("AUTH_MODE=password");
    expect(content).not.toContain("GOOGLE_CLIENT");
  });

  test("keeps the saved credentials encryption key", () => {
    const tempDir = mkdtempSync(path.join(os.tmpdir(), "httpworkbench-setup-"));

    try {
      writeFileSync(
        getEnvFilePath(tempDir),
        "JWT_SECRET=jwt\nCREDENTIALS_ENCRYPTION_KEY=saved-key\n",
      );
      expect(loadExistingConfig(tempDir)).toMatchObject({
        jwtSecret: "jwt",
        credentialsEncryptionKey: "saved-key",
      });
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test("keeps Google sign-in for env files written before AUTH_MODE", () => {
    const tempDir = mkdtempSync(path.join(os.tmpdir(), "httpworkbench-setup-"));

    try {
      writeFileSync(getEnvFilePath(tempDir), "GOOGLE_CLIENT_ID=client-id\n");
      expect(loadExistingConfig(tempDir).authMode).toBe("google");
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test("keeps settings the wizard does not ask about when rewriting .env", () => {
    const tempDir = mkdtempSync(path.join(os.tmpdir(), "httpworkbench-setup-"));
    const preserved = {
      CREDENTIALS_ENCRYPTION_PREVIOUS_KEYS: "old-key-1,old-key-2",
      IS_HOSTED: "true",
      ALLOW_GUEST: "true",
      SMTP_ENABLED: "true",
      SMTP_PORT: "2525",
      SMTP_SENDING_ENABLED: "true",
      SMTP2GO_USERNAME: "smtp-user",
      SMTP2GO_PASSWORD: "smtp=pass",
      SMTP_RELAY_URL: "",
      REAP_UNUSED_INSTANCES_AFTER_HOURS: "48",
      MAX_INSTANCES_PER_OWNER: "500",
      REMOVE_NOISY_INSTANCES: "true",
    };

    try {
      writeFileSync(
        getEnvFilePath(tempDir),
        Object.entries({
          DOMAIN: "example.com",
          JWT_SECRET: "jwt",
          CREDENTIALS_ENCRYPTION_KEY: "new-key",
          AUTH_MODE: "password",
          GOOGLE_CLIENT_ID: "stale-client-id",
          ...preserved,
        })
          .map(([key, value]) => `${key}=${value}`)
          .join("\n"),
      );
      const loaded = loadExistingConfig(tempDir);
      const config: SetupConfig = {
        domain: "example.com",
        frontendUrl: "https://example.com",
        serverIp: "203.0.113.10",
        instancesDomain: "instances.example.com",
        instancesAcmeChallengeDomain:
          "_acme-challenge.instances-wildcard.example.com",
        jwtSecret: loaded.jwtSecret ?? "",
        credentialsEncryptionKey: loaded.credentialsEncryptionKey ?? "",
        authMode: loaded.authMode ?? "google",
        googleClientId: "",
        googleClientSecret: "",
        cloudflareApiToken: "cloudflare-token",
        dnsEnabled: true,
        dnsPort: 53,
        dnsNameservers: ["ns1.example.com", "ns2.example.com"],
      };
      writeFileSync(
        getEnvFilePath(tempDir),
        buildEnvFileContent(config, readEnvFileContent(tempDir)),
      );

      const rewritten = readEnvFile(tempDir);
      expect(rewritten).toMatchObject({
        ...preserved,
        CREDENTIALS_ENCRYPTION_KEY: "new-key",
      });
      expect(rewritten.GOOGLE_CLIENT_ID).toBeUndefined();
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test("rewrites only its own keys and keeps other assignments as written", () => {
    const tempDir = mkdtempSync(path.join(os.tmpdir(), "httpworkbench-setup-"));
    const untouched = [
      'SMTP_RELAY_CA="-----BEGIN CERTIFICATE-----\nMIIB=abc#def\n-----END CERTIFICATE-----"',
      "export SMTP2GO_PASSWORD='pa=ss #word'",
      "SMTP_RELAY_URL=smtp://user:p=ss@relay.example.com:587/#x # relay",
      'CREDENTIALS_ENCRYPTION_PREVIOUS_KEYS="old \\"quoted\\" key"',
      "export API_PORT=9000",
    ];

    try {
      writeFileSync(
        getEnvFilePath(tempDir),
        [
          "# deployment settings",
          'DOMAIN="old.example.com"',
          ...untouched,
          "JWT_SECRET='jwt secret'",
          "",
        ].join("\n"),
      );
      expect(readEnvFile(tempDir)).toMatchObject({
        DOMAIN: "old.example.com",
        SMTP_RELAY_CA:
          "-----BEGIN CERTIFICATE-----\nMIIB=abc#def\n-----END CERTIFICATE-----",
        SMTP2GO_PASSWORD: "pa=ss #word",
        SMTP_RELAY_URL: "smtp://user:p=ss@relay.example.com:587/#x",
        CREDENTIALS_ENCRYPTION_PREVIOUS_KEYS: 'old "quoted" key',
        API_PORT: "9000",
        JWT_SECRET: "jwt secret",
      });

      const loaded = loadExistingConfig(tempDir);
      const config: SetupConfig = {
        domain: "example.com",
        frontendUrl: "https://example.com",
        serverIp: "203.0.113.10",
        instancesDomain: "instances.example.com",
        instancesAcmeChallengeDomain:
          "_acme-challenge.instances-wildcard.example.com",
        jwtSecret: loaded.jwtSecret ?? "",
        credentialsEncryptionKey: "key",
        authMode: "password",
        googleClientId: "",
        googleClientSecret: "",
        cloudflareApiToken: "token",
        dnsEnabled: false,
        dnsPort: 53,
        dnsNameservers: ["ns1.example.com", "ns2.example.com"],
      };
      const content = buildEnvFileContent(config, readEnvFileContent(tempDir));
      writeFileSync(getEnvFilePath(tempDir), content);

      for (const assignment of untouched) {
        expect(content).toContain(assignment);
      }
      expect(content).not.toContain("old.example.com");
      expect(readEnvFile(tempDir)).toMatchObject({
        DOMAIN: "example.com",
        JWT_SECRET: "jwt secret",
        SMTP_RELAY_CA:
          "-----BEGIN CERTIFICATE-----\nMIIB=abc#def\n-----END CERTIFICATE-----",
        SMTP2GO_PASSWORD: "pa=ss #word",
        API_PORT: "9000",
      });
      expect(buildEnvFileContent(config, readEnvFileContent(tempDir))).toBe(
        content,
      );
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
