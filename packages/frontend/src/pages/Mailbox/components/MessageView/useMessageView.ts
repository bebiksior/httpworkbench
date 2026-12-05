import { computed, ref, watch, type Ref } from "vue";
import { useSanitizedEmail } from "@/components/EmailFrame";
import {
  useMailMessage,
  useMessageSource,
} from "@/queries/domains/useMailboxes";
import { linkifyText } from "../../mail";

export type ViewMode = "html" | "text" | "source";

export const useMessageView = (
  mailboxId: Ref<string>,
  messageId: Ref<string>,
) => {
  const {
    data: message,
    isLoading,
    error,
  } = useMailMessage(mailboxId, messageId);

  const mode = ref<ViewMode>("html");
  const allowRemote = ref(false);

  const modes = computed(() => {
    const available: { id: ViewMode; label: string }[] = [];
    if (message.value?.html !== undefined)
      available.push({ id: "html", label: "HTML" });
    if (message.value?.text !== undefined)
      available.push({ id: "text", label: "Text" });
    available.push({ id: "source", label: "Source" });
    return available;
  });

  watch(
    () => message.value?.id,
    (id) => {
      if (id !== undefined) {
        allowRemote.value = false;
        mode.value = modes.value[0]?.id ?? "source";
      }
    },
    { immediate: true },
  );

  const { data: source, isLoading: isLoadingSource } = useMessageSource(
    mailboxId,
    messageId,
    () => mode.value === "source" && message.value?.id === messageId.value,
  );

  const { email: sanitizedHtml, failed: sanitizeFailed } = useSanitizedEmail(
    () => message.value?.html,
  );

  const showRemoteNotice = computed(
    () =>
      mode.value === "html" &&
      !allowRemote.value &&
      sanitizedHtml.value?.hasRemoteContent === true,
  );

  const textSegments = computed(() => linkifyText(message.value?.text ?? ""));

  return {
    message,
    isLoading,
    error,
    mode,
    modes,
    allowRemote,
    source,
    isLoadingSource,
    sanitizedHtml,
    sanitizeFailed,
    showRemoteNotice,
    textSegments,
  };
};
