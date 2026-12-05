import { runCommand, runInteractiveCommand, tailLines } from "./commands";
import { getAdminAccountCommand, getComposeCommand, rootDir } from "./flow";
import {
  buildDnsRecordsInstructions,
  buildDnsServiceInstructions,
  buildHttpVerificationInstructions,
  buildOauthInstructions,
  buildStartServicesNote,
} from "./instructions";
import {
  cancelled,
  colorError,
  colorSuccess,
  log,
  note,
  promptConfirm,
  promptSelect,
  renderChecks,
  spinner,
} from "./ui";
import {
  verifyDnsRecords,
  verifyDnsService,
  verifyHttpHealth,
} from "./verification";
import type { SetupConfig, VerificationResult } from "./types";

const runVerificationStep = async (params: {
  title: string;
  instructions: string;
  verify: () => Promise<VerificationResult>;
  continueLabel?: string;
}): Promise<void> => {
  note(params.instructions, params.title);

  while (true) {
    const action = await promptSelect<"check" | "skip">({
      message: "What should the wizard do next?",
      options: [
        {
          value: "check",
          label: "Check now",
          hint: "Run the check",
        },
        {
          value: "skip",
          label: params.continueLabel ?? "Skip this check",
          hint: "Continue for now",
        },
      ],
    });

    if (action === "skip") {
      log.warn("Continuing without automated verification for this step.");
      return;
    }

    const progress = spinner();
    progress.start("Verifying");
    const result = await params.verify();
    progress.stop(
      result.success
        ? colorSuccess("Verification passed")
        : colorError("Verification not ready yet"),
    );

    note(
      renderChecks(result.items),
      result.success ? `${params.title} Verified` : `${params.title} Pending`,
    );

    if (result.success) {
      return;
    }
  }
};

export const runDnsRecordsVerification = async (
  config: SetupConfig,
): Promise<void> => {
  await runVerificationStep({
    title: "Setup DNS Records",
    instructions: buildDnsRecordsInstructions(config),
    verify: () => verifyDnsRecords(config),
  });
};

const createAdminAccount = async (config: SetupConfig): Promise<void> => {
  const command = getAdminAccountCommand(config);
  const create = await promptConfirm({
    message: "Create the admin account now?",
    initialValue: true,
  });
  if (create && (await runInteractiveCommand(command, rootDir))) {
    return;
  }
  log.warn(`Create an account later with: ${command}`);
};

export const startStack = async (config: SetupConfig): Promise<void> => {
  const composeCommand = getComposeCommand(config);

  note(buildStartServicesNote(config), "Start Services");

  while (true) {
    const action = await promptSelect<"start" | "skip">({
      message: "How should we proceed?",
      options: [
        {
          value: "start",
          label: "Start the stack now",
          hint: "Run docker compose and build the images",
        },
        {
          value: "skip",
          label: "Skip starting for now",
          hint: "You can run the compose command manually later",
        },
      ],
    });

    if (action === "skip") {
      log.warn("Skipping docker compose start for now.");
      return;
    }

    const progress = spinner();
    progress.start("Building and starting containers");

    const result = await runCommand(composeCommand, {
      cwd: rootDir,
      timeoutMs: 20 * 60_000,
    });

    if (result.success) {
      progress.stop("Containers started");
      log.success("Docker Compose finished successfully.");
      if (config.authMode === "password") {
        await createAdminAccount(config);
      }
      return;
    }

    progress.stop("Docker Compose failed");
    note(
      tailLines(
        [result.stdout, result.stderr].filter(Boolean).join("\n"),
        20,
      ) || "No output captured.",
      "Docker Compose Output",
    );

    const retry = await promptConfirm({
      message: "Docker Compose failed. Retry the start step?",
      initialValue: true,
    });

    if (!retry) {
      return;
    }
  }
};

export const showOauthInstructions = async (
  config: SetupConfig,
): Promise<void> => {
  if (config.authMode !== "google") {
    return;
  }

  note(buildOauthInstructions(config), "Google OAuth");

  const confirmed = await promptConfirm({
    message: "Have you added the Google OAuth redirect URI?",
    initialValue: true,
  });

  if (!confirmed) {
    cancelled("Setup paused while waiting for the Google OAuth redirect URI.");
  }
};

export const runHttpVerification = async (
  config: SetupConfig,
): Promise<void> => {
  await runVerificationStep({
    title: "HTTP Health",
    instructions: buildHttpVerificationInstructions(config),
    verify: () => verifyHttpHealth(config),
  });
};

export const runDnsServiceVerification = async (
  config: SetupConfig,
): Promise<void> => {
  await runVerificationStep({
    title: "DNS Service",
    instructions: buildDnsServiceInstructions(config),
    verify: () => verifyDnsService(config),
  });
};
