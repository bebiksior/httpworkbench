import type { InfiniteData } from "@tanstack/vue-query";
import type { Mailbox, MailMessage, MailMessagesPage } from "shared";
import { effectScope, nextTick, reactive, ref } from "vue";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({ markRead: vi.fn() }));

const route = reactive<{ query: Record<string, string | undefined> }>({
  query: { message: "m1" },
});
const mailbox = ref<Mailbox>();
const messages = ref<InfiniteData<MailMessagesPage>>();
const selectedMessage = ref<MailMessage>();

vi.mock("vue-router", () => ({
  useRoute: () => route,
  useRouter: () => ({}),
}));

vi.mock("@/stores/auth", () => ({
  useAuthStore: () => ({ user: { id: "owner" } }),
}));

vi.mock("@/queries/domains/useMailboxes", () => ({
  useMailbox: () => ({ data: mailbox, error: ref() }),
  useMailMessages: () => ({ data: messages }),
  useMailMessage: () => ({ data: selectedMessage }),
  useMailboxes: () => ({ data: ref([]) }),
  useMarkMessageRead: () => ({ mutateAsync: mocks.markRead }),
}));

import { useMailboxPage } from "./useMailboxPage";

const ownedMailbox: Mailbox = {
  id: "mbx",
  ownerId: "owner",
  localPart: "inbox",
  address: "inbox@mbx.instances.example.com",
  createdAt: 0,
  locked: false,
  public: false,
};

const message = (id: string, read: boolean): MailMessage => ({
  id,
  mailboxId: "mbx",
  direction: "inbound",
  timestamp: 0,
  read,
  to: [],
  subject: "",
  preview: "",
  attachmentCount: 0,
  sizeBytes: 1,
  cc: [],
  replyTo: [],
  attachments: [],
  headers: [],
  envelope: { mailFrom: "", rcptTo: [] },
});

let scope = effectScope();

beforeEach(() => {
  mocks.markRead.mockReset();
  mocks.markRead.mockResolvedValue(undefined);
  route.query = { message: "m1" };
  mailbox.value = undefined;
  messages.value = undefined;
  selectedMessage.value = undefined;
});

afterEach(() => {
  scope.stop();
  scope = effectScope();
});

test("a message opened by link is marked read once ownership resolves after it loads", async () => {
  scope.run(() => useMailboxPage(ref("mbx")));

  selectedMessage.value = message("m1", false);
  await nextTick();
  expect(mocks.markRead).not.toHaveBeenCalled();

  mailbox.value = ownedMailbox;
  await nextTick();
  expect(mocks.markRead).toHaveBeenCalledWith({
    mailboxId: "mbx",
    messageId: "m1",
  });
});

test("a linked message outside the loaded pages is marked read once", async () => {
  mailbox.value = ownedMailbox;
  scope.run(() => useMailboxPage(ref("mbx")));
  messages.value = {
    pages: [{ messages: [message("newer", false)] }],
    pageParams: [undefined],
  };
  await nextTick();
  expect(mocks.markRead).not.toHaveBeenCalled();

  selectedMessage.value = message("m1", false);
  await nextTick();
  selectedMessage.value = message("m1", false);
  await nextTick();

  expect(mocks.markRead).toHaveBeenCalledTimes(1);
  expect(mocks.markRead).toHaveBeenCalledWith({
    mailboxId: "mbx",
    messageId: "m1",
  });
});

test("a message that is already read is left alone", async () => {
  mailbox.value = ownedMailbox;
  scope.run(() => useMailboxPage(ref("mbx")));

  selectedMessage.value = message("m1", true);
  await nextTick();

  expect(mocks.markRead).not.toHaveBeenCalled();
});

test("reopening a message retries mark-read after an overlapping mutation failed", async () => {
  let failM1: (err: Error) => void = () => undefined;
  let resolveM2: () => void = () => undefined;
  let m1Attempts = 0;
  mocks.markRead.mockImplementation(({ messageId }: { messageId: string }) => {
    if (messageId === "m1") {
      m1Attempts += 1;
      if (m1Attempts === 1) {
        return new Promise<void>((_resolve, reject) => {
          failM1 = reject;
        });
      }
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      resolveM2 = resolve;
    });
  });

  mailbox.value = ownedMailbox;
  scope.run(() => useMailboxPage(ref("mbx")));

  selectedMessage.value = message("m1", false);
  await nextTick();

  route.query = { message: "m2" };
  selectedMessage.value = message("m2", false);
  await nextTick();

  resolveM2();
  await Promise.resolve();
  failM1(new Error("offline"));
  await new Promise((resolve) => setTimeout(resolve, 0));

  route.query = { message: "m1" };
  selectedMessage.value = message("m1", false);
  await nextTick();

  expect(mocks.markRead).toHaveBeenCalledTimes(3);
  expect(mocks.markRead).toHaveBeenNthCalledWith(3, {
    mailboxId: "mbx",
    messageId: "m1",
  });
});
