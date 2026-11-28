export type MailboxServiceError = { message: string; status: number };

export type MailboxServiceResult<T> =
  { ok: true; value: T } | { ok: false; error: MailboxServiceError };

export const fail = (
  message: string,
  status: number,
): MailboxServiceResult<never> => ({
  ok: false,
  error: { message, status },
});
