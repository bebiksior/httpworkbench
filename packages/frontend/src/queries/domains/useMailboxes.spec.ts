import {
  QueryClient,
  VueQueryPlugin,
  type InfiniteData,
} from "@tanstack/vue-query";
import { createApp, effectScope, ref } from "vue";
import { afterEach, expect, test, vi } from "vitest";
import type {
  Mailbox,
  MailMessage,
  MailMessageSummary,
  MailMessagesPage,
} from "shared";
import { mailboxesApi } from "@/api/domains/mailboxes";
import { NotFoundError } from "@/api/errors";
import { queryKeys } from "../keys";
import {
  messagesRefetchInterval,
  useClearMessages,
  useDeleteMessage,
  useMailMessages,
  useMarkMessageRead,
  useSendMail,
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

  await run(() =>
    useMarkMessageRead().mutateAsync({ mailboxId: "mbx", messageId: "m1" }),
  );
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

const detail: MailMessage = {
  ...summary,
  cc: [],
  replyTo: [],
  attachments: [],
  headers: [],
  envelope: { mailFrom: "", rcptTo: [] },
};

const inboxRead = (key: readonly unknown[]) =>
  queryClient.getQueryData<InfiniteData<MailMessagesPage>>(key)?.pages[0]
    ?.messages[0]?.read;

test("marking a message read updates the inbox and the open message", async () => {
  const inboxKey = queryKeys.mailboxes.messages("mbx", "inbox");
  const messageKey = queryKeys.mailboxes.message("mbx", "m1");
  queryClient.setQueryData(inboxKey, inboxPages(false));
  queryClient.setQueryData(messageKey, detail);
  vi.spyOn(mailboxesApi, "setRead").mockResolvedValue();
  vi.spyOn(mailboxesApi, "getAll").mockResolvedValue([]);

  await run(() =>
    useMarkMessageRead().mutateAsync({ mailboxId: "mbx", messageId: "m1" }),
  );

  expect(inboxRead(inboxKey)).toBe(true);
  expect(queryClient.getQueryData<MailMessage>(messageKey)?.read).toBe(true);
});

test("a failed mark as read restores the inbox and the open message", async () => {
  const inboxKey = queryKeys.mailboxes.messages("mbx", "inbox");
  const messageKey = queryKeys.mailboxes.message("mbx", "m1");
  queryClient.setQueryData(inboxKey, inboxPages(false));
  queryClient.setQueryData(messageKey, detail);
  vi.spyOn(mailboxesApi, "setRead").mockRejectedValue(new Error("offline"));
  vi.spyOn(mailboxesApi, "getAll").mockResolvedValue([]);

  await expect(
    run(() =>
      useMarkMessageRead().mutateAsync({ mailboxId: "mbx", messageId: "m1" }),
    ),
  ).rejects.toThrow("offline");

  expect(inboxRead(inboxKey)).toBe(false);
  expect(queryClient.getQueryData<MailMessage>(messageKey)?.read).toBe(false);
});

test("a failed mark as read preserves another message's update and newer pages", async () => {
  const inboxKey = queryKeys.mailboxes.messages("mbx", "inbox");
  const messageAKey = queryKeys.mailboxes.message("mbx", "m1");
  const messageBKey = queryKeys.mailboxes.message("mbx", "m2");
  const summaryB: MailMessageSummary = { ...summary, id: "m2" };
  const summaryPage2: MailMessageSummary = { ...summary, id: "m3" };

  queryClient.setQueryData<InfiniteData<MailMessagesPage>>(inboxKey, {
    pages: [{ messages: [summary, summaryB] }],
    pageParams: [undefined],
  });
  queryClient.setQueryData<MailMessage>(messageAKey, detail);
  queryClient.setQueryData<MailMessage>(messageBKey, { ...detail, id: "m2" });

  let failA: (err: Error) => void = () => undefined;
  let resolveB: () => void = () => undefined;
  const setRead = vi
    .spyOn(mailboxesApi, "setRead")
    .mockImplementation((_mailboxId, id) => {
      if (id === "m1") {
        return new Promise<void>((_resolve, reject) => {
          failA = reject;
        });
      }
      return new Promise<void>((resolve) => {
        resolveB = resolve;
      });
    });
  vi.spyOn(mailboxesApi, "getAll").mockResolvedValue([]);

  const markRead = run(() => useMarkMessageRead());
  const pendingA = markRead.mutateAsync({ mailboxId: "mbx", messageId: "m1" });
  const pendingB = markRead.mutateAsync({ mailboxId: "mbx", messageId: "m2" });
  await vi.waitFor(() => expect(setRead).toHaveBeenCalledTimes(2));

  queryClient.setQueryData<InfiniteData<MailMessagesPage>>(inboxKey, (data) =>
    data === undefined
      ? data
      : {
          pages: [...data.pages, { messages: [summaryPage2] }],
          pageParams: [...data.pageParams, "cursor-2"],
        },
  );

  resolveB();
  await pendingB;
  expect(queryClient.getQueryState(inboxKey)?.isInvalidated).toBe(false);

  failA(new Error("offline"));
  await expect(pendingA).rejects.toThrow("offline");

  const updatedInbox =
    queryClient.getQueryData<InfiniteData<MailMessagesPage>>(inboxKey);
  expect(updatedInbox?.pages).toHaveLength(2);
  expect(updatedInbox?.pages[0]?.messages).toEqual([
    { ...summary, read: false },
    { ...summaryB, read: true },
  ]);
  expect(updatedInbox?.pages[1]?.messages).toEqual([summaryPage2]);
  expect(queryClient.getQueryData<MailMessage>(messageAKey)?.read).toBe(false);
  expect(queryClient.getQueryData<MailMessage>(messageBKey)?.read).toBe(true);
  expect(queryClient.getQueryState(inboxKey)?.isInvalidated).toBe(true);
  expect(queryClient.getQueryState(messageAKey)?.isInvalidated).toBe(true);
  expect(queryClient.getQueryState(messageBKey)?.isInvalidated).toBe(true);
});

test("sending refreshes the sent folder of the mailbox it was sent from", async () => {
  const mailboxId = ref("mbx");
  const send = vi.spyOn(mailboxesApi, "send").mockImplementation(async () => {
    mailboxId.value = "other";
    return { saved: true, rejected: [] };
  });
  vi.spyOn(mailboxesApi, "getAll").mockResolvedValue([]);
  const invalidate = vi.spyOn(queryClient, "invalidateQueries");

  await run(() =>
    useSendMail().mutateAsync({
      mailboxId: mailboxId.value,
      input: { to: ["a@b.co"], subject: "", text: "" },
    }),
  );

  expect(send).toHaveBeenCalledWith("mbx", expect.anything());
  expect(invalidate).toHaveBeenCalledWith({
    queryKey: queryKeys.mailboxes.messages("mbx", "sent"),
  });
});

test("deleting a message clears it from the mailbox it belonged to", async () => {
  const messageKey = queryKeys.mailboxes.message("mbx", "m1");
  queryClient.setQueryData(messageKey, detail);
  queryClient.setQueryData(queryKeys.mailboxes.message("other", "m1"), detail);
  vi.spyOn(mailboxesApi, "deleteMessage").mockResolvedValue();
  vi.spyOn(mailboxesApi, "getAll").mockResolvedValue([]);

  await run(() =>
    useDeleteMessage().mutateAsync({ mailboxId: "mbx", messageId: "m1" }),
  );

  expect(queryClient.getQueryData(messageKey)).toBeUndefined();
  expect(
    queryClient.getQueryData(queryKeys.mailboxes.message("other", "m1")),
  ).toEqual(detail);
});

test("clearing a folder clears the mailbox it was started in", async () => {
  queryClient.setQueryData(queryKeys.mailboxes.message("mbx", "m1"), detail);
  queryClient.setQueryData(queryKeys.mailboxes.message("other", "m1"), detail);
  const clear = vi.spyOn(mailboxesApi, "clearMessages").mockResolvedValue();
  vi.spyOn(mailboxesApi, "getAll").mockResolvedValue([]);

  await run(() =>
    useClearMessages().mutateAsync({ mailboxId: "mbx", folder: "inbox" }),
  );

  expect(clear).toHaveBeenCalledWith("mbx", "inbox");
  expect(
    queryClient.getQueryData(queryKeys.mailboxes.message("mbx", "m1")),
  ).toBeUndefined();
  expect(
    queryClient.getQueryData(queryKeys.mailboxes.message("other", "m1")),
  ).toEqual(detail);
});
