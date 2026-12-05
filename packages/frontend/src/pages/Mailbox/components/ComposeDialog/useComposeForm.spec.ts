import { effectScope, ref } from "vue";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  error: vi.fn(),
  warn: vi.fn(),
  success: vi.fn(),
}));

vi.mock("@/composables", () => ({
  useNotify: () => ({
    error: mocks.error,
    warn: mocks.warn,
    success: mocks.success,
  }),
}));

vi.mock("@/queries/domains/useMailboxes", async () => {
  const { ref: vueRef } = await import("vue");
  return {
    useSendMail: () => ({ mutate: mocks.mutate, isPending: vueRef(false) }),
  };
});

import { useComposeForm } from "./useComposeForm";

type PendingRead = { file: File; finish: () => void };
const pendingReads: PendingRead[] = [];

class FakeFileReader {
  result: string | undefined = undefined;
  error: Error | undefined = undefined;
  onload: (() => void) | undefined = undefined;
  onerror: (() => void) | undefined = undefined;

  readAsDataURL(file: File) {
    pendingReads.push({
      file,
      finish: () => {
        this.result = `data:${file.type};base64,${btoa(file.name)}`;
        this.onload?.();
      },
    });
  }
}

let scope = effectScope();

beforeEach(() => {
  vi.stubGlobal("FileReader", FakeFileReader);
});

afterEach(() => {
  scope.stop();
  scope = effectScope();
  vi.unstubAllGlobals();
  pendingReads.length = 0;
  Object.values(mocks).forEach((mock) => mock.mockReset());
});

const setup = (to: string, onSent: () => void = () => undefined) => {
  const mailboxId = ref("mbx");
  const compose = scope.run(() => useComposeForm(mailboxId, onSent));
  if (compose === undefined) throw new Error("scope stopped");
  compose.form.to = to;
  compose.form.subject = "Hello";
  compose.form.body = "Body";
  return { mailboxId, ...compose };
};

const attachment = (name: string) =>
  new File(["content"], name, { type: "text/plain" });

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

test("sends to the mailbox that was open when sending started", async () => {
  const { send } = setup("a@b.co, c@d.co");

  await send();

  expect(mocks.mutate).toHaveBeenCalledWith(
    {
      mailboxId: "mbx",
      input: {
        to: ["a@b.co", "c@d.co"],
        subject: "Hello",
        text: "Body",
        html: undefined,
        inReplyTo: undefined,
        attachments: undefined,
      },
    },
    expect.anything(),
  );
});

test("invalid recipients are reported before any attachment is read", async () => {
  const { files, send } = setup("a@b.co, nope");
  files.value = [attachment("report.txt")];

  await send();

  expect(mocks.error).toHaveBeenCalledWith("Invalid address: nope");
  expect(pendingReads).toEqual([]);
  expect(mocks.mutate).not.toHaveBeenCalled();
});

test("too many recipients are reported before any attachment is read", async () => {
  const to = Array.from({ length: 11 }, (_, i) => `u${i}@x.com`).join(",");
  const { files, send } = setup(to);
  files.value = [attachment("report.txt")];

  await send();

  expect(mocks.error).toHaveBeenCalledWith("Up to 10 recipients per message");
  expect(pendingReads).toEqual([]);
});

test("attachments are read and sent as base64", async () => {
  const { files, send, isSending } = setup("a@b.co");
  files.value = [attachment("report.txt")];

  const sending = send();
  await flush();
  expect(isSending.value).toBe(true);
  pendingReads.forEach((read) => read.finish());
  await sending;

  expect(isSending.value).toBe(false);
  expect(mocks.mutate).toHaveBeenCalledWith(
    expect.objectContaining({
      mailboxId: "mbx",
      input: expect.objectContaining({
        attachments: [
          {
            filename: "report.txt",
            contentType: "text/plain",
            content: btoa("report.txt"),
          },
        ],
      }),
    }),
    expect.anything(),
  );
});

test("nothing is sent when the mailbox changes while attachments are read", async () => {
  const { mailboxId, files, send } = setup("a@b.co");
  files.value = [attachment("report.txt")];

  const sending = send();
  await flush();
  mailboxId.value = "other";
  pendingReads.forEach((read) => read.finish());
  await sending;

  expect(mocks.mutate).not.toHaveBeenCalled();
});

test("nothing is sent when the compose form unmounts while attachments are read", async () => {
  const { files, send } = setup("a@b.co");
  files.value = [attachment("report.txt")];

  const sending = send();
  await flush();
  scope.stop();
  pendingReads.forEach((read) => read.finish());
  await sending;

  expect(mocks.mutate).not.toHaveBeenCalled();
});

test("a completed send does not clear a newer draft opened while sending", async () => {
  const onSent = vi.fn();
  const { form, reset, send } = setup("a@b.co", onSent);

  await send();
  const callbacks = mocks.mutate.mock.calls[0]?.[1] as {
    onSuccess: (res: { rejected: unknown[] }) => void;
  };

  reset({
    to: "reply@b.co",
    subject: "Re: Later",
    body: "Reply body",
    html: false,
    inReplyTo: "<msg-2>",
  });
  callbacks.onSuccess({ rejected: [] });

  expect(onSent).not.toHaveBeenCalled();
  expect(form.body).toBe("Reply body");
  expect(mocks.success).toHaveBeenCalledWith("Sent");
});
