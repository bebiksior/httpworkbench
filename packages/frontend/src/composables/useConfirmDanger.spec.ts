import { expect, test, vi } from "vitest";

const confirm = vi.hoisted(() => ({ require: vi.fn(), close: vi.fn() }));

vi.mock("primevue/useconfirm", () => ({ useConfirm: () => confirm }));

import { useConfirmDanger } from "./useConfirmDanger";

test("confirmations focus the reject button so Enter does not accept them", () => {
  const accept = vi.fn();
  useConfirmDanger().require({ message: "Delete?", accept });

  expect(confirm.require).toHaveBeenCalledWith({
    defaultFocus: "reject",
    message: "Delete?",
    accept,
  });
});

test("an explicit focus choice is kept", () => {
  useConfirmDanger().require({ message: "Leave?", defaultFocus: "accept" });

  expect(confirm.require).toHaveBeenLastCalledWith({
    message: "Leave?",
    defaultFocus: "accept",
  });
});

test("close is passed through", () => {
  useConfirmDanger().close();

  expect(confirm.close).toHaveBeenCalledTimes(1);
});
