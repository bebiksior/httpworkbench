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
        smtpEnabled: false,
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
      smtpEnabled: false,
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
      smtpEnabled: false,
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
        smtpEnabled: false,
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
        smtpEnabled: false,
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

describe("setup env file rewriting", () => {
  const config: SetupConfig = {
    domain: "example.com",
    frontendUrl: "https://example.com",
    serverIp: "203.0.113.10",
    instancesDomain: "instances.example.com",
    instancesAcmeChallengeDomain:
      "_acme-challenge.instances-wildcard.example.com",
    jwtSecret: "jwt",
    credentialsEncryptionKey: "key",
    authMode: "password",
    googleClientId: "",
    googleClientSecret: "",
    cloudflareApiToken: "token",
    dnsEnabled: true,
    dnsPort: 5353,
    dnsNameservers: ["ns1.example.com", "ns2.example.com"],
    smtpEnabled: false,
  };

  const withEnvFile = (content: string, run: (dir: string) => void) => {
    const tempDir = mkdtempSync(path.join(os.tmpdir(), "httpworkbench-setup-"));
    try {
      writeFileSync(getEnvFilePath(tempDir), content);
      run(tempDir);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  };

  test("reads every assignment of a CRLF .env file", () => {
    withEnvFile(
      [
        "DOMAIN=example.com",
        "IS_HOSTED=true",
        "SMTP_ENABLED=true",
        "JWT_SECRET=jwt",
        "CREDENTIALS_ENCRYPTION_KEY=saved-key",
        'SMTP_RELAY_CA="line1\r\nline2"',
        "DNS_PORT=5353",
        "",
      ].join("\r\n"),
      (dir) => {
        expect(readEnvFile(dir)).toEqual({
          DOMAIN: "example.com",
          IS_HOSTED: "true",
          SMTP_ENABLED: "true",
          JWT_SECRET: "jwt",
          CREDENTIALS_ENCRYPTION_KEY: "saved-key",
          SMTP_RELAY_CA: "line1\nline2",
          DNS_PORT: "5353",
        });
        expect(loadExistingConfig(dir)).toMatchObject({
          jwtSecret: "jwt",
          credentialsEncryptionKey: "saved-key",
          dnsPort: 5353,
          smtpEnabled: true,
        });
      },
    );
  });

  test("keeps CRLF settings on rerun and writes LF line endings", () => {
    const existing = [
      "DOMAIN=old.example.com",
      "IS_HOSTED=true",
      "SMTP_ENABLED=true",
      "JWT_SECRET=jwt",
      "",
    ].join("\r\n");
    const content = buildEnvFileContent(config, existing);

    expect(content).not.toContain("\r");
    expect(content).toContain("IS_HOSTED=true\n");
    expect(content).toContain("SMTP_ENABLED=true\n");
    expect(content).not.toContain("IS_HOSTED=false");
    expect(content.match(/^DOMAIN=/gm)).toHaveLength(1);
    expect(buildEnvFileContent(config, content)).toBe(content);
  });

  test("escapes $ so Docker Compose does not interpolate secrets", () => {
    withEnvFile(
      buildEnvFileContent({
        ...config,
        cloudflareApiToken: "it's $HOME and ${PATH}\\x\r\n",
      }),
      (dir) => {
        const content = readEnvFileContent(dir);
        expect(content).toContain(
          'CLOUDFLARE_API_TOKEN="it\'s \\$HOME and \\${PATH}\\\\x\\r\\n"',
        );
        expect(readEnvFile(dir).CLOUDFLARE_API_TOKEN).toBe(
          "it's $HOME and ${PATH}\\x\r\n",
        );
      },
    );
    expect(
      buildEnvFileContent({ ...config, cloudflareApiToken: "a$b" }),
    ).toContain("CLOUDFLARE_API_TOKEN='a$b'");
  });

  test("updates its keys in place and appends new ones after the user's", () => {
    const existing = [
      "# app",
      "DOMAIN=old.example.com",
      "BASE=https://${DOMAIN}",
      "SMTP_ENABLED=true",
      "GOOGLE_CLIENT_ID=stale",
      "AUTH_MODE=google",
      "GOOGLE_CLIENT_SECRET=stale-secret",
      "export DNS_PORT=53 # custom",
      "CUSTOM=${BASE}/x",
    ].join("\n");
    const content = buildEnvFileContent(config, existing);

    expect(content.split("\n").slice(0, 8)).toEqual([
      "# app",
      "DOMAIN=example.com",
      "BASE=https://${DOMAIN}",
      "SMTP_ENABLED=true",
      "AUTH_MODE=password",
      "DNS_PORT=5353",
      "CUSTOM=${BASE}/x",
      "FRONTEND_URL=https://example.com",
    ]);
    expect(content).not.toContain("GOOGLE_CLIENT");
    expect(
      content.endsWith("DNS_NAMESERVERS=ns1.example.com,ns2.example.com\n"),
    ).toBe(true);
    expect(buildEnvFileContent(config, content)).toBe(content);
  });

  test("adds Google credentials when switching to Google sign-in", () => {
    const content = buildEnvFileContent(
      {
        ...config,
        authMode: "google",
        googleClientId: "client-id",
        googleClientSecret: "client-secret",
      },
      "AUTH_MODE=password\nIS_HOSTED=true\n",
    );

    expect(content.startsWith("AUTH_MODE=google\nIS_HOSTED=true\n")).toBe(true);
    expect(content).toContain("GOOGLE_CLIENT_ID=client-id\n");
    expect(content).toContain("GOOGLE_CLIENT_SECRET=client-secret\n");
  });

  test("writes the default layout for a new .env and round-trips it", () => {
    const content = buildEnvFileContent(config);

    expect(content.startsWith("DOMAIN=example.com\nFRONTEND_URL=")).toBe(true);
    expect(content).toContain("\n\nAPI_PORT=8081\nINSTANCES_PORT=8082\n\n");
    expect(content).toContain("DNS_PORT=5353\n");
    expect(content.endsWith("\n")).toBe(true);
    expect(content.endsWith("\n\n")).toBe(false);
    expect(buildEnvFileContent(config, content)).toBe(content);
  });

  test("preserves variable references when keeping saved secrets unchanged", () => {
    const existing = [
      "KEY_SOURCE=secret-value",
      "JWT_SECRET=${KEY_SOURCE}",
      "CREDENTIALS_ENCRYPTION_KEY=${KEY_SOURCE}",
      "",
    ].join("\n");
    const content = buildEnvFileContent(
      {
        ...config,
        jwtSecret: "${KEY_SOURCE}",
        credentialsEncryptionKey: "${KEY_SOURCE}",
      },
      existing,
    );

    expect(content).toContain("JWT_SECRET=${KEY_SOURCE}\n");
    expect(content).toContain("CREDENTIALS_ENCRYPTION_KEY=${KEY_SOURCE}\n");
    expect(content).not.toContain("'${KEY_SOURCE}'");
  });

  test("handles escaped quotes inside single-quoted values and trailing backslashes", () => {
    const existing = [
      "NOTE='it\\'s multiline",
      "DOMAIN=inner.example.com",
      "still inside note'",
      "DOMAIN=old.example.com",
      "",
    ].join("\n");
    const content = buildEnvFileContent(
      { ...config, cloudflareApiToken: "ends-with-slash\\" },
      existing,
    );

    expect(content).toContain(
      "NOTE='it\\'s multiline\nDOMAIN=inner.example.com\nstill inside note'\n",
    );
    expect(content).toContain("\nDOMAIN=example.com\n");
    expect(content).toContain('CLOUDFLARE_API_TOKEN="ends-with-slash\\\\"');
  });

  test("resolves interpolated SMTP_ENABLED and respects process env precedence", () => {
    withEnvFile("MAIL_ON=true\nSMTP_ENABLED=${MAIL_ON}\n", (dir) => {
      expect(loadExistingConfig(dir, {}).smtpEnabled).toBe(true);
      expect(
        loadExistingConfig(dir, { SMTP_ENABLED: "false" }).smtpEnabled,
      ).toBe(false);
    });
    withEnvFile("SMTP_ENABLED=${MAIL_FLAG-true}\n", (dir) => {
      expect(loadExistingConfig(dir, {}).smtpEnabled).toBe(true);
      expect(loadExistingConfig(dir, { MAIL_FLAG: "" }).smtpEnabled).toBe(
        false,
      );
    });
    withEnvFile("SMTP_ENABLED=${MAIL_FLAG:-true}\n", (dir) => {
      expect(loadExistingConfig(dir, { MAIL_FLAG: "" }).smtpEnabled).toBe(true);
    });
    withEnvFile("SMTP_ENABLED=${MAIL_FLAG:+true}\n", (dir) => {
      expect(loadExistingConfig(dir, {}).smtpEnabled).toBe(false);
      expect(loadExistingConfig(dir, { MAIL_FLAG: "1" }).smtpEnabled).toBe(
        true,
      );
    });
    withEnvFile("SMTP_ENABLED='${MAIL_FLAG-true}'\n", (dir) => {
      expect(loadExistingConfig(dir, {}).smtpEnabled).toBe(false);
    });
  });
});
