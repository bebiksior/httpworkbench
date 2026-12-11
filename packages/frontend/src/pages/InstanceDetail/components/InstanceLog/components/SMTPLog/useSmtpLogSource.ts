import { computed, type Ref } from "vue";
import { decodeSmtpLog } from "./decodeMime";
import { smtpDisplayMode } from "./displayMode";

export const useSmtpLogSource = (raw: Ref<string>) =>
  computed(() =>
    smtpDisplayMode.value === "decoded" ? decodeSmtpLog(raw.value) : raw.value,
  );
