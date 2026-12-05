import type { Mailbox, MailFolder } from "shared";
import { ref } from "vue";
import { beforeEach, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  confirmRequire: vi.fn(),
  notifySuccess: vi.fn(),
  notifyError: vi.fn(),
  clearMutate: vi.fn(),
  deleteMutate: vi.fn(),
}));

vi.mock("vue-router", () => ({
  useRouter: () => ({ push: mocks.push }),
}));

vi.mock("@/composables", () => ({
  useConfirmDanger: () => ({ require: mocks.confirmRequire }),
  useNotify: () => ({
    success: mocks.notifySuccess,
    error: mocks.notifyError,
  }),
}));

vi.mock("@/queries/domains/useMailboxes", () => ({
  useExtendMailbox: () => ({ mutate: vi.fn() }),
  useSetMailboxLocked: () => ({ mutate: vi.fn() }),
  useSetMailboxPublic: () => ({ mutate: vi.fn() }),
  useDeleteMailbox: () => ({ mutate: mocks.deleteMutate }),
  useClearMessages: () => ({ mutate: mocks.clearMutate }),
}));

import { useMailboxActions } from "./useMailboxActions";

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset());
});

test("clearing a folder clears selection only while still viewing that mailbox and folder", () => {
  const mailboxId = ref("mbx-1");
  const mailbox = ref<Mailbox | undefined>(undefined);
  const folder = ref<MailFolder>("inbox");
  const selectMessage = vi.fn();

  const actions = useMailboxActions({
    mailboxId,
    mailbox,
    folder,
    selectMessage,
  });

  actions.clearFolder();
  const confirmOptions = mocks.confirmRequire.mock.calls[0]?.[0] as {
    accept: () => void;
  };
  confirmOptions.accept();

  const clearCallbacks = mocks.clearMutate.mock.calls[0]?.[1] as {
    onSuccess: () => void;
  };

  folder.value = "sent";
  clearCallbacks.onSuccess();
  expect(selectMessage).not.toHaveBeenCalled();

  folder.value = "inbox";
  mailboxId.value = "mbx-2";
  clearCallbacks.onSuccess();
  expect(selectMessage).not.toHaveBeenCalled();

  mailboxId.value = "mbx-1";
  clearCallbacks.onSuccess();
  expect(selectMessage).toHaveBeenCalledWith(undefined);
});

test("deleting a mailbox navigates only while still viewing that mailbox", () => {
  const mailboxId = ref("mbx-1");
  const mailbox = ref<Mailbox | undefined>(undefined);
  const folder = ref<MailFolder>("inbox");

  const actions = useMailboxActions({
    mailboxId,
    mailbox,
    folder,
    selectMessage: vi.fn(),
  });

  actions.deleteMailbox();
  const confirmOptions = mocks.confirmRequire.mock.calls[0]?.[0] as {
    accept: () => void;
  };
  confirmOptions.accept();

  const deleteCallbacks = mocks.deleteMutate.mock.calls[0]?.[1] as {
    onSuccess: () => void;
  };

  mailboxId.value = "mbx-2";
  deleteCallbacks.onSuccess();
  expect(mocks.push).not.toHaveBeenCalled();

  mailboxId.value = "mbx-1";
  deleteCallbacks.onSuccess();
  expect(mocks.push).toHaveBeenCalledWith({ name: "mailboxes" });
});
