import {
  QueryClient,
  VueQueryPlugin,
  type InfiniteData,
} from "@tanstack/vue-query";
import { createApp, effectScope } from "vue";
import { afterEach, expect, test, vi } from "vitest";
import type { Mailbox, MailMessageSummary, MailMessagesPage } from "shared";
import { mailboxesApi } from "@/api/domains/mailboxes";
import { queryKeys } from "../keys";
import { useSetMailboxLocked } from "./useMailboxes";

const queryClient = new QueryClient();
const scope = effectScope();
const app = createApp({}).use(VueQueryPlugin, { queryClient });
const run = <T>(callback: () => T) =>
  app.runWithContext(() => scope.run(callback) as T);

afterEach(() => {
  vi.restoreAllMocks();
  queryClient.clear();
});

const mailbox: Mailbox = {
  id: "mbx",
  ownerId: "user",
  localPart: "inbox",
  address: "inbox@mbx.instances.example.com",
  createdAt: 0,
  locked: false,
  public: false,
};

const summary: MailMessageSummary = {
  id: "m1",
  mailboxId: "mbx",
  direction: "inbound",
  timestamp: 0,
  read: false,
  to: [mailbox.address],
  subject: "Verify",
  preview: "",
  attachmentCount: 0,
  sizeBytes: 1,
};

const inboxPages = (read: boolean): InfiniteData<MailMessagesPage> => ({
  pages: [{ messages: [{ ...summary, read }] }],
  pageParams: [undefined],
});

test("mailbox settings update the cached mailbox without refetching messages", async () => {
  const messagesKey = queryKeys.mailboxes.messages("mbx", "inbox");
  queryClient.setQueryData(queryKeys.mailboxes.detail("mbx"), mailbox);
  queryClient.setQueryData(messagesKey, inboxPages(false));
  vi.spyOn(mailboxesApi, "setLocked").mockResolvedValue({
    ...mailbox,
    locked: true,
  });

  await run(() =>
    useSetMailboxLocked().mutateAsync({ id: "mbx", locked: true }),
  );

  expect(queryClient.getQueryData(queryKeys.mailboxes.detail("mbx"))).toEqual({
    ...mailbox,
    locked: true,
  });
  expect(queryClient.getQueryState(messagesKey)?.isInvalidated).toBe(false);
});
