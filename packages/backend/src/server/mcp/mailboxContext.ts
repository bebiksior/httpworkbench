import * as z from "zod/v4";
import type { ApiKeyAuthContext } from "../auth/apiKeys";
import { getOwnedMailbox } from "../mailboxes";

export const requireOwnedMailbox = (
  mailboxId: string,
  auth: ApiKeyAuthContext,
) => {
  const result = getOwnedMailbox(mailboxId, auth.user.id);
  if (!result.ok) {
    throw new Error(result.error.message);
  }
  return result.value;
};

export const mailboxIdInput = z.string().min(1);
