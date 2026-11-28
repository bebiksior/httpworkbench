import {
  QueryClient,
  VueQueryPlugin,
  type InfiniteData,
} from "@tanstack/vue-query";
import { createApp, effectScope } from "vue";
import { afterEach, expect, test, vi } from "vitest";
import type { Mailbox, MailMessageSummary, MailMessagesPage } from "shared";
import { mailboxesApi } from "@/api/domains/mailboxes";
import { NotFoundError } from "@/api/errors";
import { queryKeys } from "../keys";
import {
  messagesRefetchInterval,
  useMailMessages,
  useMarkMessageRead,
  useSetMailboxLocked,
} from "./useMailboxes";

const queryClient = new QueryClient();
const scope = effectScope();
const app = createApp({}).use(VueQueryPlugin, { queryClient });
const run = <T>(callback: () => T) =>
  app.runWithContext(() => scope.run(callback) as T);

afterEach(() => {
  vi.useRealTimers();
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

test("a poll that started before marking a message read does not undo it", async () => {
  const inboxKey = queryKeys.mailboxes.messages("mbx", "inbox");
  queryClient.setQueryData(inboxKey, inboxPages(false));
  let finishPoll: (page: InfiniteData<MailMessagesPage>) => void = () =>
    undefined;
  const poll = queryClient
    .fetchQuery({
      queryKey: inboxKey,
      queryFn: () =>
        new Promise<InfiniteData<MailMessagesPage>>((resolve) => {
          finishPoll = resolve;
        }),
    })
    .catch(() => undefined);
  vi.spyOn(mailboxesApi, "setRead").mockResolvedValue();
  vi.spyOn(mailboxesApi, "getAll").mockResolvedValue([]);

  await run(() => useMarkMessageRead("mbx").mutateAsync("m1"));
  finishPoll(inboxPages(false));
  await poll;

  expect(
    queryClient.getQueryData<InfiniteData<MailMessagesPage>>(inboxKey)?.pages[0]
      ?.messages[0]?.read,
  ).toBe(true);
});

test("messages poll every 4 s, back off to 20 s with older pages open and stop for a missing mailbox", () => {
  const twoPages: InfiniteData<MailMessagesPage> = {
    pages: [{ messages: [summary] }, { messages: [summary] }],
    pageParams: [undefined, "cursor"],
  };

  expect(messagesRefetchInterval({ error: null })).toBe(4_000);
  expect(
    messagesRefetchInterval({ data: inboxPages(false), error: null }),
  ).toBe(4_000);
  expect(messagesRefetchInterval({ data: twoPages, error: null })).toBe(20_000);
  expect(messagesRefetchInterval({ error: new NotFoundError() })).toBe(false);
});

test("messages of a missing mailbox are requested once", async () => {
  vi.useFakeTimers();
  const getMessages = vi
    .spyOn(mailboxesApi, "getMessages")
    .mockRejectedValue(new NotFoundError());

  const queryScope = effectScope();
  app.runWithContext(() =>
    queryScope.run(() => useMailMessages("gone", "inbox")),
  );
  await vi.advanceTimersByTimeAsync(30_000);
  queryScope.stop();

  expect(getMessages).toHaveBeenCalledTimes(1);
});
