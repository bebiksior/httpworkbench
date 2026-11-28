import { computed, reactive, ref, type Ref } from "vue";
import {
  MAIL_CONTENT_TYPE_PATTERN,
  MAX_MAIL_ATTACHMENTS,
  type MailAttachmentInput,
} from "shared";
import { useNotify } from "@/composables";
import { useSendMail } from "@/queries/domains/useMailboxes";
import {
  MAX_ATTACHMENT_BYTES,
  addAttachments,
  emptyDraft,
  formatSize,
  parseRecipients,
  type ComposeDraft,
} from "../../mail";

const readBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result);
      resolve(url.slice(url.indexOf(",") + 1));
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
  const sendMutation = useSendMail(mailboxId);
  const form = reactive<ComposeDraft>(emptyDraft());
  const files = ref<File[]>([]);
  const preparing = ref(false);

  const reset = (draft: ComposeDraft) => {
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
    preparing.value = true;
    const attachments = await Promise.all(files.value.map(toAttachment))
      .catch((err: unknown) => {
        notify.error("Failed to read attachment", err);
        return undefined;
      })
      .finally(() => (preparing.value = false));
    if (attachments === undefined) {
      return;
    }
    sendMutation.mutate(
      {
        to: recipients.value,
        subject: form.subject,
        text: form.html ? "" : form.body,
        html: form.html ? form.body : undefined,
        inReplyTo: form.inReplyTo,
        attachments: attachments.length > 0 ? attachments : undefined,
      },
      {
        onSuccess: ({ rejected }) => {
          onSent();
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
