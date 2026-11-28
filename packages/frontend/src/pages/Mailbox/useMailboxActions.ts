import type { Mailbox, MailFolder } from "shared";
import { useConfirm } from "primevue/useconfirm";
import type { Ref } from "vue";
import { useRouter } from "vue-router";
import { useNotify } from "@/composables";
import {
  useClearMessages,
  useDeleteMailbox,
  useExtendMailbox,
  useSetMailboxLocked,
  useSetMailboxPublic,
} from "@/queries/domains/useMailboxes";

export const useMailboxActions = ({
  mailboxId,
  mailbox,
  folder,
  selectMessage,
}: {
  mailboxId: Ref<string>;
  mailbox: Ref<Mailbox | undefined>;
  folder: Ref<MailFolder>;
  selectMessage: (id: string | undefined) => unknown;
}) => {
  const router = useRouter();
  const notify = useNotify();
  const confirm = useConfirm();

  const extendMutation = useExtendMailbox();
  const lockMutation = useSetMailboxLocked();
  const publicMutation = useSetMailboxPublic();
  const deleteMutation = useDeleteMailbox();
  const clearMutation = useClearMessages(mailboxId);

  const extend = () =>
    extendMutation.mutate(
      { id: mailboxId.value },
      {
        onSuccess: () => notify.success("Mailbox extended"),
        onError: (err) => notify.error("Failed to extend mailbox", err),
      },
    );

  const keepForever = () =>
    extendMutation.mutate(
      { id: mailboxId.value, input: { forever: true } },
      {
        onSuccess: () => notify.success("Mailbox will no longer expire"),
        onError: (err) => notify.error("Failed to update mailbox", err),
      },
    );

  const toggleLock = () => {
    const locked = !(mailbox.value?.locked ?? false);
    lockMutation.mutate(
      { id: mailboxId.value, locked },
      {
        onSuccess: () =>
          notify.success(locked ? "Mailbox locked" : "Mailbox unlocked"),
        onError: (err) => notify.error("Failed to update lock", err),
      },
    );
  };

  const togglePublic = () => {
    const isPublic = !(mailbox.value?.public ?? false);
    publicMutation.mutate(
      { id: mailboxId.value, isPublic },
      {
        onSuccess: () =>
          notify.success(
            isPublic ? "Mailbox is now public" : "Mailbox is now private",
          ),
        onError: (err) => notify.error("Failed to update visibility", err),
      },
    );
  };

  const clearFolder = () => {
    const target = folder.value;
    confirm.require({
      header: target === "sent" ? "Clear sent" : "Clear inbox",
      message: `Delete every message in ${target === "sent" ? "Sent" : "the inbox"}?`,
      rejectProps: { label: "Cancel", severity: "secondary", outlined: true },
      acceptProps: { label: "Clear", severity: "danger" },
      accept: () =>
        clearMutation.mutate(target, {
          onSuccess: () => selectMessage(undefined),
          onError: (err) => notify.error("Failed to clear messages", err),
        }),
    });
  };

  const deleteMailbox = () =>
    confirm.require({
      header: "Delete mailbox",
      message:
        "Delete this mailbox and all of its messages? This cannot be undone.",
      rejectProps: { label: "Cancel", severity: "secondary", outlined: true },
      acceptProps: { label: "Delete", severity: "danger" },
      accept: () =>
        deleteMutation.mutate(mailboxId.value, {
          onSuccess: () => router.push("/mail"),
          onError: (err) => notify.error("Failed to delete mailbox", err),
        }),
    });

  return {
    extend,
    keepForever,
    toggleLock,
    togglePublic,
    clearFolder,
    deleteMailbox,
  };
};
