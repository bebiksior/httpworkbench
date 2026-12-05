import { useStorage } from "@vueuse/core";
import { computed, readonly, toValue, type MaybeRefOrGetter } from "vue";
import { decodeSmtpLog } from "./decodeMime";

export type SmtpLogDisplayMode = "raw" | "decoded" | "html";

export const smtpLogDisplayModes: {
  id: SmtpLogDisplayMode;
  label: string;
  title: string;
}[] = [
  { id: "raw", label: "Raw", title: "Exactly as received" },
  {
    id: "decoded",
    label: "Decoded",
    title: "Quoted-printable, base64 text and encoded headers decoded",
  },
  { id: "html", label: "HTML", title: "Rendered like the mailbox" },
];

const isSmtpLogDisplayMode = (value: string): value is SmtpLogDisplayMode =>
  smtpLogDisplayModes.some((mode) => mode.id === value);

const displayMode = useStorage<SmtpLogDisplayMode>(
  "httpworkbench.smtp.displayMode",
  "html",
  undefined,
  {
    writeDefaults: false,
    onError: () => undefined,
    serializer: {
      read: (value) => (isSmtpLogDisplayMode(value) ? value : "html"),
      write: (value) => value,
    },
  },
);
const sharedDisplayMode = readonly(displayMode);

const setDisplayMode = (mode: SmtpLogDisplayMode) => {
  displayMode.value = mode;
};

export const useSmtpLogDisplay = (raw: MaybeRefOrGetter<string>) => {
  const displayedRaw = computed(() =>
    displayMode.value === "decoded"
      ? decodeSmtpLog(toValue(raw))
      : toValue(raw),
  );

  return {
    displayMode: sharedDisplayMode,
    displayedRaw,
    setDisplayMode,
  };
};
