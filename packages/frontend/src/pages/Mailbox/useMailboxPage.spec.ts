import type { InfiniteData } from "@tanstack/vue-query";
import type { Mailbox, MailMessagesPage } from "shared";
import { effectScope, nextTick, ref } from "vue";
import { expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({ markRead: vi.fn() }));

const mailbox = ref<Mailbox>();
const messages = ref<InfiniteData<MailMessagesPage>>();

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
  useMailboxes: () => ({ data: ref([]) }),
  useMarkMessageRead: () => ({ mutate: mocks.markRead }),
}));

import { useMailboxPage } from "./useMailboxPage";

test("a message opened by link is marked read once ownership resolves after the messages", async () => {
  effectScope().run(() => useMailboxPage(ref("mbx")));

  messages.value = {
    pages: [
      {
        messages: [
          {
            id: "m1",
            mailboxId: "mbx",
            direction: "inbound",
            timestamp: 0,
            read: false,
            to: [],
            subject: "",
            preview: "",
            attachmentCount: 0,
            sizeBytes: 1,
          },
        ],
      },
    ],
    pageParams: [undefined],
  };
  await nextTick();
  expect(mocks.markRead).not.toHaveBeenCalled();

  mailbox.value = {
    id: "mbx",
    ownerId: "owner",
    localPart: "inbox",
    address: "inbox@mbx.instances.example.com",
    createdAt: 0,
    locked: false,
    public: false,
  };
  await nextTick();
  expect(mocks.markRead).toHaveBeenCalledWith("m1", expect.anything());
});
