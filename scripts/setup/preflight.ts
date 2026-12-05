import { commandExists, runCommand, tailLines } from "./commands";
import { detectPublicServerIp } from "./verification";
import { log, note, renderChecks, spinner } from "./ui";
import type { CheckResult, SetupState } from "./types";

const checkDependency = async (
  label: string,
  check: () => Promise<boolean>,
  installHint: string,
): Promise<CheckResult> => {
  const ok = await check();
  return {
    label,
    ok,
    details: ok ? "Found and ready." : installHint,
  };
};

const detectPort53Usage = async (): Promise<string | undefined> => {
  const checks = [
    "ss -ltnup | grep -E '(:53\\s|:53$)'",
    "lsof -nP -iTCP:53 -sTCP:LISTEN -iUDP:53",
  ];

  for (const command of checks) {
    const result = await runCommand(command);
    if (result.stdout !== "") {
      return tailLines(result.stdout, 8);
    }
  }

  return undefined;
};

export const buildPort53CheckResult = (
  port53Usage: string | undefined,
): CheckResult => {
  if (port53Usage === undefined) {
    return {
      label: "Host port 53 is available",
      ok: true,
      details: "Nothing is listening on port 53.",
    };
  }

  return {
    label: "Host port 53 is available",
    ok: false,
    details: [
      "Port 53 is already in use.",
      "Stop the service using it before continuing. Common causes are systemd-resolved, dnsmasq, or bind9.",
      "",
      port53Usage,
    ].join("\n"),
  };
};

export const runPreflight = async (
  state: SetupState | undefined,
): Promise<Pick<SetupState, "detectedServerIp">> => {
  const progress = spinner();
  progress.start("Checking server prerequisites");

  const dependencies = await Promise.all([
    checkDependency(
      "Docker",
      () => commandExists("docker"),
      "Install Docker first.",
    ),
    checkDependency(
      "Docker Compose",
      async () => {
        const dockerCompose = await runCommand("docker compose version");
        if (dockerCompose.success) {
          return true;
        }

        const dockerComposeLegacy = await runCommand("docker-compose version");
        return dockerComposeLegacy.success;
      },
      "Install Docker Compose or the Docker Compose plugin.",
    ),
  ]);

  const detectedServerIp =
    state?.detectedServerIp ?? (await detectPublicServerIp());
  const port53Usage = await detectPort53Usage();
  const port53Check = buildPort53CheckResult(port53Usage);

  progress.stop("Preflight checks complete");

  note(
    [
      renderChecks([...dependencies, port53Check]),
      "",
      `Detected public IPv4: ${detectedServerIp ?? "not detected automatically"}`,
    ].join("\n"),
    "Preflight",
  );

  const missingRequired = [...dependencies, port53Check].filter(
    (item) => !item.ok,
  );
  if (missingRequired.length > 0) {
    log.error(
      "Required prerequisites are missing. Install them and rerun the wizard.",
    );
    process.exit(1);
  }

  return { detectedServerIp };
};
