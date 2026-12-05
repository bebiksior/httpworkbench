import { fail, type ServiceResult } from "../serviceResult";
import type { Phone, PhoneWake, Sms } from "shared";

export type ProviderPhone = Omit<Phone, "provider">;

export type SmsCursor = { at: number; id: string };

export class PhoneProviderError extends Error {
  constructor(
    message: string,
    readonly status = 502,
  ) {
    super(message);
    this.name = "PhoneProviderError";
  }
}

// The shared work keeps running for other callers; this caller just stops
// waiting for it.
export const untilAborted = <T>(
  promise: Promise<T>,
  signal?: AbortSignal,
): Promise<T> => {
  if (signal === undefined) {
    return promise;
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    promise
      .finally(() => signal.removeEventListener("abort", onAbort))
      .then(resolve, reject);
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });
  });
};

export const attempt = async <T>(
  run: () => Promise<T>,
): Promise<ServiceResult<T>> => {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    if (error instanceof PhoneProviderError) {
      return fail(error.message, error.status);
    }
    throw error;
  }
};

export type PhoneProvider = {
  capabilities: { wake: boolean };
  listPhones: (signal?: AbortSignal) => Promise<ProviderPhone[]>;
  // Newest first. With a cursor, return the first batch after it.
  listSms: (
    phone: ProviderPhone,
    limit: number,
    after?: SmsCursor,
    signal?: AbortSignal,
  ) => Promise<Sms[]>;
  wake: (phone: ProviderPhone) => Promise<PhoneWake>;
};
