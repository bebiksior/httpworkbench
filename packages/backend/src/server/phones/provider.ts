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

export type PhoneServiceResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: { message: string; status: number } };

export const fail = (
  message: string,
  status: number,
): PhoneServiceResult<never> => ({ ok: false, error: { message, status } });

export const attempt = async <T>(
  run: () => Promise<T>,
): Promise<PhoneServiceResult<T>> => {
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
  capabilities: { wake: boolean; notes: boolean };
  listPhones: (signal?: AbortSignal) => Promise<ProviderPhone[]>;
  // Newest first. With a cursor, return the first batch after it.
  listSms: (
    phone: ProviderPhone,
    limit: number,
    after?: SmsCursor,
    signal?: AbortSignal,
  ) => Promise<Sms[]>;
  setNotes: (phone: ProviderPhone, notes: string) => Promise<void>;
  wake: (phone: ProviderPhone) => Promise<PhoneWake>;
};
