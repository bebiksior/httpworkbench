import * as pc from "picocolors";
import { hasEnvFile, loadExistingConfig } from "./env";
import {
  buildFinalChecklist,
  createInitialState,
  ensureConfig,
  getRemainingWizardSteps,
  rootDir,
  shouldRestartAtCollectConfig,
} from "./flow";
import {
  runDnsRecordsVerification,
  runDnsServiceVerification,
  runHttpVerification,
  showOauthInstructions,
  startStack,
} from "./deploy";
import { runPreflight } from "./preflight";
import { collectConfig } from "./prompts";
import { clearState, loadState, saveState } from "./state";
import { intro, log, outro, promptSelect } from "./ui";
import type { SetupConfig } from "./types";

const configuredSteps = {
  "verify-dns-records": runDnsRecordsVerification,
  oauth: showOauthInstructions,
  "start-stack": startStack,
  "verify-http": runHttpVerification,
  "verify-dns-service": runDnsServiceVerification,
};

const main = async (): Promise<void> => {
  intro(pc.bold("HTTP Workbench Setup Wizard"));

  if (!hasEnvFile(rootDir)) {
    log.message(
      "No .env file was found, so the wizard will start a fresh setup for this server.",
    );
  }

  const existingState = loadState(rootDir);
  let state = existingState ?? createInitialState();

  if (existingState !== undefined && existingState.currentStep !== "done") {
    const action = await promptSelect<"resume" | "restart">({
      message: "A previous setup session was found.",
      options: [
        {
          value: "resume",
          label: "Resume setup",
          hint: `Continue from ${existingState.currentStep}`,
        },
        {
          value: "restart",
          label: "Start over",
          hint: "Discard the saved setup progress and begin again",
        },
      ],
    });

    if (action === "restart") {
      clearState(rootDir);
      state = createInitialState();
    } else {
      log.message(`Resuming from ${existingState.currentStep}.`);
    }
  }

  let config: Partial<SetupConfig> = {
    ...loadExistingConfig(rootDir),
    serverIp: state.serverIp,
  };

  if (shouldRestartAtCollectConfig(state, config)) {
    log.warn(
      "Saved progress exists, but .env is missing required values. Restarting at collect-config.",
    );
    state.currentStep = "collect-config";
  }

  for (const step of getRemainingWizardSteps(state.currentStep)) {
    state.currentStep = step;
    saveState(rootDir, state);

    if (step === "preflight") {
      state.detectedServerIp = await runPreflight(state);
    } else if (step === "collect-config") {
      config = await collectConfig(config, state);
      state.serverIp = config.serverIp;
    } else {
      await configuredSteps[step](ensureConfig(config, step));
    }
  }

  clearState(rootDir);

  const finalConfig = ensureConfig(
    {
      ...loadExistingConfig(rootDir),
      serverIp: state.serverIp,
    },
    "done",
  );
  outro(
    [
      "Setup finished.",
      "",
      "Final checklist:",
      ...buildFinalChecklist(finalConfig),
    ].join("\n"),
  );
};

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
