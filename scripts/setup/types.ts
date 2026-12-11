import type { AuthMode } from "shared";

export const stepOrder = [
  "preflight",
  "collect-config",
  "verify-dns-records",
  "oauth",
  "start-stack",
  "verify-http",
  "verify-dns-service",
  "done",
] as const;

export type WizardStepId = (typeof stepOrder)[number];

export type SetupConfig = {
  domain: string;
  frontendUrl: string;
  serverIp: string;
  instancesDomain: string;
  instancesAcmeChallengeDomain: string;
  jwtSecret: string;
  credentialsEncryptionKey: string;
  authMode: AuthMode;
  googleClientId: string;
  googleClientSecret: string;
  cloudflareApiToken: string;
  dnsEnabled: boolean;
  dnsPort: number;
  dnsNameservers: string[];
  smtpEnabled: boolean;
};

export type SetupState = {
  version: 1;
  currentStep: WizardStepId;
  serverIp?: string;
  detectedServerIp?: string;
};

export type CheckResult = {
  label: string;
  ok: boolean;
  details: string;
};

export type VerificationResult = {
  success: boolean;
  items: CheckResult[];
};
