import { computed, onScopeDispose, reactive, ref, type Ref } from "vue";
import {
  MAIL_CONTENT_TYPE_PATTERN,
  MAX_MAIL_ATTACHMENTS,
  type MailAttachmentInput,
} from "shared";
import { useNotify } from "@/composables";
import { useSendMail } from "@/queries/domains/useMailboxes";
import { formatSize } from "@/utils/format";
import {
  MAX_ATTACHMENT_BYTES,
  addAttachments,
  emptyDraft,
  parseRecipients,
  recipientsError,
  type ComposeDraft,
} from "../../mail";

const readBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result);
      resolve(dataUrl.slice(dataUrl.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

const toAttachment = async (file: File): Promise<MailAttachmentInput> => ({
  filename: file.name,
  contentType: MAIL_CONTENT_TYPE_PATTERN.test(file.type)
    ? file.type
    : undefined,
  content: await readBase64(file),
});

export const useComposeForm = (mailboxId: Ref<string>, onSent: () => void) => {
  const notify = useNotify();
  const sendMutation = useSendMail();
  const form = reactive<ComposeDraft>(emptyDraft());
  const files = ref<File[]>([]);
  const preparing = ref(false);
  let disposed = false;
  let sendGeneration = 0;

  onScopeDispose(() => {
    disposed = true;
    sendGeneration += 1;
  });

  const reset = (draft: ComposeDraft) => {
    sendGeneration += 1;
    preparing.value = false;
    Object.assign(form, emptyDraft(), draft);
    files.value = [];
  };

  const recipients = computed(() => parseRecipients(form.to));
  const isSending = computed(
    () => preparing.value || sendMutation.isPending.value,
  );
  const canSend = computed(
    () => recipients.value.length > 0 && !isSending.value,
  );

  const attach = (event: Event) => {
    const input = event.target as HTMLInputElement;
    const { files: next, skipped } = addAttachments(files.value, [
      ...(input.files ?? []),
    ]);
    files.value = next;
    input.value = "";
    if (skipped > 0) {
      notify.warn(
        "Too many attachments",
        `Up to ${MAX_MAIL_ATTACHMENTS} files, ${formatSize(MAX_ATTACHMENT_BYTES)} in total`,
      );
    }
  };

  const removeFile = (index: number) => files.value.splice(index, 1);

  const send = async () => {
    if (!canSend.value) {
      return;
    }
    const to = recipients.value;
    const invalidRecipients = recipientsError(to);
    if (invalidRecipients !== undefined) {
      notify.error(invalidRecipients);
      return;
    }
    const sendingMailboxId = mailboxId.value;
    const generation = ++sendGeneration;
    const message = {
      to,
      subject: form.subject,
      text: form.html ? "" : form.body,
      html: form.html ? form.body : undefined,
      inReplyTo: form.inReplyTo,
    };
    const isCurrent = () =>
      !disposed &&
      generation === sendGeneration &&
      mailboxId.value === sendingMailboxId;
    preparing.value = true;
    const attachments = await Promise.all(files.value.map(toAttachment))
      .catch((err: unknown) => {
        if (isCurrent()) {
          notify.error("Failed to read attachment", err);
        }
        return undefined;
      })
      .finally(() => {
        if (generation === sendGeneration) {
          preparing.value = false;
        }
      });
    if (attachments === undefined || !isCurrent()) {
      return;
    }
    sendMutation.mutate(
      {
        mailboxId: sendingMailboxId,
        input: {
          ...message,
          attachments: attachments.length > 0 ? attachments : undefined,
        },
      },
      {
        onSuccess: ({ rejected }) => {
          if (isCurrent()) {
            onSent();
          }
          if (rejected.length > 0) {
            notify.warn(
              `Not delivered to ${rejected.length === 1 ? rejected[0]?.address : `${rejected.length} recipients`}`,
              rejected.map(({ error }) => error).join("\n"),
            );
          } else {
            notify.success("Sent");
          }
        },
        onError: (err) => notify.error("Failed to send", err),
      },
    );
  };

  return { form, files, canSend, isSending, reset, attach, removeFile, send };
};
