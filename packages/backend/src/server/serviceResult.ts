export type ServiceError = { message: string; status: number };

export type ServiceResult<T> =
  { ok: true; value: T } | { ok: false; error: ServiceError };

export const fail = (
  message: string,
  status: number,
): ServiceResult<never> => ({
  ok: false,
  error: { message, status },
});
