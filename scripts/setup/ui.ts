import {
  cancel,
  confirm,
  intro,
  isCancel,
  log,
  note,
  outro,
  password,
  select,
  spinner,
  text,
  type CANCEL_SYMBOL,
  type TextOptions,
  type PasswordOptions,
  type ConfirmOptions,
  type SelectOptions,
} from "@clack/prompts";
import * as pc from "picocolors";
import type { CheckResult } from "./types";

export { intro, log, note, outro, spinner };

export const colorSuccess = (value: string): string => pc.green(value);
export const colorError = (value: string): string => pc.red(value);

export const cancelled = (message: string): never => {
  cancel(message);
  process.exit(0);
};

const unwrapPrompt = <T>(value: T | typeof CANCEL_SYMBOL): T => {
  if (isCancel(value)) {
    return cancelled(
      "Setup paused. Re-run the wizard to continue from the same step.",
    );
  }

  return value;
};

export const promptText = async (options: TextOptions): Promise<string> => {
  return unwrapPrompt(
    await text({
      ...options,
      initialValue: options.initialValue ?? options.defaultValue,
    }),
  );
};

export const promptPassword = async (
  options: PasswordOptions,
): Promise<string> => {
  return unwrapPrompt(await password(options));
};

export const promptConfirm = async (
  options: ConfirmOptions,
): Promise<boolean> => {
  return unwrapPrompt(await confirm(options));
};

export const promptSelect = async <T extends string>(
  options: SelectOptions<T>,
): Promise<T> => {
  return unwrapPrompt(await select(options));
};

export const renderChecks = (items: CheckResult[]): string => {
  return items
    .map((item) => {
      const prefix = item.ok ? colorSuccess("[ok]") : colorError("[x]");
      const label = item.ok ? colorSuccess(item.label) : colorError(item.label);

      return `${prefix} ${label}\n${item.details}`;
    })
    .join("\n\n");
};
