import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import {
  buildDefaultInstancesAcmeChallengeDomain,
  buildDefaultNameservers,
  getDelegationZone,
  isValidDomain,
  isValidIpv4,
  normalizeDomain,
  pickSubdomainInstancesDomain,
  validateSeparateInstancesDomain,
} from "./config";
import { buildEnvFileContent, readEnvFileContent } from "./env";
import { rootDir } from "./flow";
import {
  buildCloudflareDomainActivationInstructions,
  buildCloudflareTokenInstructions,
  buildDomainSetupInstructions,
  buildGoogleOauthClientSetupInstructions,
  buildInteractionDomainInstructions,
  buildNameserverInstructions,
  buildServerIpInstructions,
} from "./instructions";
import {
  cancelled,
  log,
  note,
  promptConfirm,
  promptPassword,
  promptSelect,
  promptText,
} from "./ui";
import type { AuthMode } from "shared";
import type { SetupConfig, SetupState } from "./types";

const getSuggestedServerIp = (
  existingConfig: Partial<SetupConfig>,
  state: SetupState | undefined,
): string => {
  return (
    state?.serverIp ?? state?.detectedServerIp ?? existingConfig.serverIp ?? ""
  );
};

const promptSecretWithKeep = async (params: {
  message: string;
  existingValue?: string;
}): Promise<string> => {
  return promptPassword({
    message:
      params.existingValue === undefined
        ? params.message
        : `${params.message} (leave blank to keep the saved value)`,
    mask: "*",
    validate: (value) => {
      if ((value ?? "").trim() !== "" || params.existingValue !== undefined) {
        return undefined;
      }

      return "This value is required.";
    },
  }).then((value) => {
    const trimmed = value.trim();
    return trimmed === "" ? (params.existingValue ?? "") : trimmed;
  });
};

const generateSecret = (): string => randomBytes(32).toString("base64");

const promptInstancesDomain = async (
  domain: string,
  savedInstancesDomain: string,
): Promise<string> => {
  const savedIsSeparate =
    savedInstancesDomain !== "" &&
    validateSeparateInstancesDomain(savedInstancesDomain, domain) === undefined;
  const subdomain = pickSubdomainInstancesDomain(domain, savedInstancesDomain);

  const placement = await promptSelect<"subdomain" | "separate">({
    message: "Where should instance hosts live?",
    initialValue: savedIsSeparate ? "separate" : "subdomain",
    options: [
      {
        value: "subdomain",
        label: subdomain,
        hint: `Delegated from your ${getDelegationZone(domain)} zone`,
      },
      {
        value: "separate",
        label: "A separate domain",
        hint: "Recommended: instance pages stay off your app's site",
      },
    ],
  });

  if (placement === "subdomain") {
    return subdomain;
  }

  return normalizeDomain(
    await promptText({
      message: "Which domain should host instances?",
      placeholder: "example-interact.com",
      defaultValue: savedIsSeparate ? savedInstancesDomain : "",
      validate: (value) => validateSeparateInstancesDomain(value ?? "", domain),
    }),
  );
};

export const collectConfig = async (
  existingConfig: Partial<SetupConfig>,
  state: SetupState | undefined,
): Promise<SetupConfig> => {
  note(buildDomainSetupInstructions(), "Domain");

  const domain = normalizeDomain(
    await promptText({
      message: "What domain should host HTTP Workbench?",
      placeholder: "example.com",
      defaultValue: existingConfig.domain ?? "",
      validate: (value) => {
        if (!isValidDomain(value ?? "")) {
          return "Enter a valid domain name.";
        }
        return undefined;
      },
    }),
  );

  const isManagedInCloudflare = await promptConfirm({
    message: `Is ${domain} already managed in Cloudflare DNS?`,
    initialValue: true,
  });

  if (!isManagedInCloudflare) {
    note(
      buildCloudflareDomainActivationInstructions({ domain }),
      "Cloudflare Domain Setup",
    );

    const confirmed = await promptConfirm({
      message:
        "Have you added the domain to Cloudflare and updated the registrar nameservers?",
      initialValue: false,
    });

    if (!confirmed) {
      cancelled("Setup paused until the domain is active in Cloudflare DNS.");
    }
  }

  const saved: Partial<SetupConfig> =
    existingConfig.domain === domain ? existingConfig : {};
  const savedInstancesDomain = saved.instancesDomain ?? "";
  const defaultNameservers =
    saved.dnsNameservers !== undefined && saved.dnsNameservers.length > 0
      ? saved.dnsNameservers
      : buildDefaultNameservers(domain);
  const defaultInstancesAcmeChallengeDomain =
    saved.instancesAcmeChallengeDomain !== undefined &&
    saved.instancesAcmeChallengeDomain !== ""
      ? saved.instancesAcmeChallengeDomain
      : buildDefaultInstancesAcmeChallengeDomain(domain);

  const serverIpInstructions = buildServerIpInstructions(state);
  if (serverIpInstructions !== undefined) {
    note(serverIpInstructions, "Server IP");
  }

  const serverIp = (
    await promptText({
      message: "What is the public IPv4 of this server?",
      placeholder: "203.0.113.10",
      defaultValue: getSuggestedServerIp(existingConfig, state),
      validate: (value) => {
        if (!isValidIpv4(value ?? "")) {
          return "Enter a valid IPv4 address.";
        }
        return undefined;
      },
    })
  ).trim();

  const authMode = await promptSelect<AuthMode>({
    message: "How should users sign in?",
    initialValue: existingConfig.authMode ?? "password",
    options: [
      {
        value: "password",
        label: "Username and password",
        hint: "Accounts are created from the server",
      },
      { value: "google", label: "Google OAuth" },
    ],
  });

  let googleClientId = "";
  let googleClientSecret = "";
  if (authMode === "google") {
    note(
      buildGoogleOauthClientSetupInstructions({
        frontendUrl: `https://${domain}`,
      }),
      "Google OAuth Client",
    );

    googleClientId = (
      await promptText({
        message: "Google OAuth client ID",
        placeholder:
          existingConfig.googleClientId === undefined
            ? "your-google-client-id"
            : "Press enter to keep the saved value",
        defaultValue: existingConfig.googleClientId,
        validate: (value) => {
          if ((value ?? "").trim() === "") {
            return "Google OAuth client ID is required.";
          }
          return undefined;
        },
      })
    ).trim();

    googleClientSecret = await promptSecretWithKeep({
      message: "Google OAuth client secret",
      existingValue: existingConfig.googleClientSecret,
    });
  }

  note(buildCloudflareTokenInstructions({ domain }), "Cloudflare Token");

  const cloudflareApiToken = await promptSecretWithKeep({
    message: "Cloudflare API token with DNS edit access",
    existingValue: existingConfig.cloudflareApiToken,
  });

  const instancesDomain = await promptInstancesDomain(
    domain,
    savedInstancesDomain,
  );

  note(
    buildInteractionDomainInstructions({
      domain,
      instancesDomain,
      instancesAcmeChallengeDomain: defaultInstancesAcmeChallengeDomain,
    }),
    "Interaction Zone",
  );

  const instancesAcmeChallengeDomain = defaultInstancesAcmeChallengeDomain;
  const dnsNameservers = defaultNameservers;

  note(
    buildNameserverInstructions({
      dnsNameservers,
    }),
    "Nameservers",
  );

  const jwtSecret =
    existingConfig.jwtSecret !== undefined && existingConfig.jwtSecret !== ""
      ? existingConfig.jwtSecret
      : generateSecret();
  const credentialsEncryptionKey =
    existingConfig.credentialsEncryptionKey !== undefined &&
    existingConfig.credentialsEncryptionKey !== ""
      ? existingConfig.credentialsEncryptionKey
      : generateSecret();

  const config: SetupConfig = {
    domain,
    frontendUrl: `https://${domain}`,
    serverIp,
    instancesDomain,
    instancesAcmeChallengeDomain,
    jwtSecret,
    credentialsEncryptionKey,
    authMode,
    googleClientId,
    googleClientSecret,
    cloudflareApiToken,
    dnsEnabled: true,
    dnsPort: existingConfig.dnsPort ?? 53,
    dnsNameservers,
    smtpEnabled: existingConfig.smtpEnabled ?? false,
  };

  note(
    [
      `Domain: ${config.domain}`,
      `Server IP: ${config.serverIp}`,
      `Frontend URL: ${config.frontendUrl}`,
      ...(config.authMode === "google"
        ? [
            `Google Client ID: ${config.googleClientId}`,
            `Google Client Secret: ${config.googleClientSecret === "" ? "missing" : "saved"}`,
          ]
        : ["Sign-in: username and password"]),
      `Cloudflare Token: ${config.cloudflareApiToken === "" ? "missing" : "saved"}`,
      `Interaction zone: ${config.instancesDomain}`,
      `Wildcard ACME alias: ${config.instancesAcmeChallengeDomain}`,
      `Nameservers: ${config.dnsNameservers.join(", ")}`,
      "DNS and HTTP logging: enabled",
    ].join("\n"),
    "Configuration Summary",
  );

  const envPath = path.join(rootDir, ".env");
  const confirmed = await promptConfirm({
    message: existsSync(envPath)
      ? "Overwrite the existing .env with this configuration?"
      : "Write this configuration to .env?",
    initialValue: true,
  });

  if (!confirmed) {
    cancelled("Setup paused before writing .env.");
  }

  writeFileSync(
    envPath,
    buildEnvFileContent(config, readEnvFileContent(rootDir)),
    { mode: 0o600 },
  );
  log.success(`Saved configuration to ${envPath}`);

  return config;
};
