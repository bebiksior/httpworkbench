import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { getDockerComposeBaseCommand } from "./commands";
import {
  stepOrder,
  type SetupConfig,
  type SetupState,
  type WizardStepId,
} from "./types";

export const rootDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

export const createInitialState = (): SetupState => {
  return {
    version: 1,
    currentStep: stepOrder[0],
  };
};

export const getRemainingWizardSteps = (from: WizardStepId) =>
  stepOrder.slice(stepOrder.indexOf(from)).filter((step) => step !== "done");

const getComposeFilesCommand = (
  config: Pick<SetupConfig, "smtpEnabled">,
): string => {
  return [
    getDockerComposeBaseCommand(),
    "-f docker-compose.yml",
    "-f docker-compose.dns.yml",
    ...(config.smtpEnabled ? ["-f docker-compose.smtp.yml"] : []),
  ].join(" ");
};

export const getComposeCommand = (
  config: Pick<SetupConfig, "smtpEnabled">,
): string => {
  return `${getComposeFilesCommand(config)} up -d --build`;
};

export const getAdminAccountCommand = (
  config: Pick<SetupConfig, "smtpEnabled">,
): string => {
  return `${getComposeFilesCommand(config)} exec backend bun run user:password admin`;
};

export const buildFinalChecklist = (config: SetupConfig): string[] => {
  return [
    `- Open ${config.frontendUrl}`,
    ...(config.authMode === "password"
      ? [`- Create or reset an account with: ${getAdminAccountCommand(config)}`]
      : []),
    `- Create an instance and note its interaction host: <instance>.${config.instancesDomain}`,
    `- Test DNS logging with: dig <instance>.${config.instancesDomain} A`,
    `- Test HTTP logging with: curl https://<instance>.${config.instancesDomain}`,
    `- Start or restart the stack anytime with: ${getComposeCommand(config)}`,
  ];
};

const hasRequiredConfig = (config: Partial<SetupConfig>) => {
  const required = [
    config.domain,
    config.frontendUrl,
    config.serverIp,
    config.instancesDomain,
    config.instancesAcmeChallengeDomain,
    config.jwtSecret,
    config.credentialsEncryptionKey,
    config.authMode,
    ...(config.authMode === "google"
      ? [config.googleClientId, config.googleClientSecret]
      : []),
    config.cloudflareApiToken,
  ];

  return (
    required.every((value) => value !== undefined && value !== "") &&
    config.dnsEnabled === true &&
    config.dnsPort !== undefined &&
    (config.dnsNameservers?.length ?? 0) > 0
  );
};

export const shouldRestartAtCollectConfig = (
  state: SetupState,
  config: Partial<SetupConfig>,
) =>
  stepOrder.indexOf(state.currentStep) > stepOrder.indexOf("collect-config") &&
  !hasRequiredConfig(config);

export const ensureConfig = (
  config: Partial<SetupConfig>,
  currentStep: WizardStepId,
): SetupConfig => {
  if (!hasRequiredConfig(config)) {
    throw new Error(
      `Missing saved configuration before ${currentStep}. Please rerun the collect-config step.`,
    );
  }

  return config as SetupConfig;
};
