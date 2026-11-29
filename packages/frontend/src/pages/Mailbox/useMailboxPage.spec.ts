import type { InfiniteData } from "@tanstack/vue-query";
import type { Mailbox, MailMessage, MailMessagesPage } from "shared";
import { effectScope, nextTick, ref } from "vue";
import { beforeEach, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({ markRead: vi.fn() }));

const mailbox = ref<Mailbox>();
const messages = ref<InfiniteData<MailMessagesPage>>();
const selectedMessage = ref<MailMessage>();

vi.mock("vue-router", () => ({
  useRoute: () => ({ query: { message: "m1" } }),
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
  useMarkMessageRead: () => ({ mutate: mocks.markRead }),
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

beforeEach(() => {
  mocks.markRead.mockReset();
  mailbox.value = undefined;
  messages.value = undefined;
  selectedMessage.value = undefined;
});

test("a message opened by link is marked read once ownership resolves after it loads", async () => {
  effectScope().run(() => useMailboxPage(ref("mbx")));

  selectedMessage.value = message("m1", false);
  await nextTick();
  expect(mocks.markRead).not.toHaveBeenCalled();

  mailbox.value = ownedMailbox;
  await nextTick();
  expect(mocks.markRead).toHaveBeenCalledWith("m1", expect.anything());
});

test("a linked message outside the loaded pages is marked read once", async () => {
  mailbox.value = ownedMailbox;
  effectScope().run(() => useMailboxPage(ref("mbx")));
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
  expect(mocks.markRead).toHaveBeenCalledWith("m1", expect.anything());
});

test("a message that is already read is left alone", async () => {
  mailbox.value = ownedMailbox;
  effectScope().run(() => useMailboxPage(ref("mbx")));

  selectedMessage.value = message("m1", true);
  await nextTick();

  expect(mocks.markRead).not.toHaveBeenCalled();
});
