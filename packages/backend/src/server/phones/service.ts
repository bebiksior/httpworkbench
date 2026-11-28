import { setTimeout as delay } from "node:timers/promises";
import { phoneProviders, type Phone, type PhoneWake, type Sms } from "shared";
import {
  attempt,
  PhoneProviderError,
  type PhoneServiceResult,
  type SmsCursor,
} from "./provider";
import {
  cachedPhones,
  configuredRecords,
  fetchPhones,
  instanceFor,
} from "./registry";

export type { PhoneServiceResult, SmsCursor };

const smsPollIntervalMs = 3_000;

export const listUserPhones = (
  userId: string,
): Promise<PhoneServiceResult<Phone[]>> =>
  attempt(async () => {
    const lists = await Promise.all(
      configuredRecords(userId).map((record) => {
        const instance = instanceFor(record);
        return cachedPhones(instance) ?? fetchPhones(record, instance);
      }),
    );
    return lists.flat();
  });

const resolvePhone = async (
  userId: string,
  phoneId: string,
  signal?: AbortSignal,
) => {
  for (const record of configuredRecords(userId)) {
    const instance = instanceFor(record);
    const match = (phone: Phone) => phone.id === phoneId;
    const phone =
      cachedPhones(instance)?.find(match) ??
      (await fetchPhones(record, instance, signal)).find(match);
    if (phone !== undefined) return { phone, instance };
  }
  throw new PhoneProviderError("Phone not found", 404);
};

export const getUserPhone = (
  userId: string,
  phoneId: string,
): Promise<PhoneServiceResult<Phone>> =>
  attempt(async () => (await resolvePhone(userId, phoneId)).phone);

const readSms = async (
  userId: string,
  phoneId: string,
  limit: number,
  after?: SmsCursor,
  signal?: AbortSignal,
): Promise<Sms[]> => {
  const { phone, instance } = await resolvePhone(userId, phoneId, signal);
  return instance.provider.listSms(phone, limit, after, signal);
};

export const listPhoneSms = (
  userId: string,
  phoneId: string,
  limit: number,
): Promise<PhoneServiceResult<Sms[]>> =>
  attempt(() => readSms(userId, phoneId, limit));

export const updatePhoneNotes = (
  userId: string,
  phoneId: string,
  notes: string,
): Promise<PhoneServiceResult<Phone>> =>
  attempt(async () => {
    const { phone, instance } = await resolvePhone(userId, phoneId);
    if (!instance.provider.capabilities.notes) {
      throw new PhoneProviderError(
        `${phoneProviders[phone.provider].name} does not support notes`,
        400,
      );
    }
    await instance.provider.setNotes(phone, notes);
    instance.phones = undefined;
    return { ...phone, notes: notes === "" ? undefined : notes };
  });

export const wakeUserPhone = (
  userId: string,
  phoneId: string,
): Promise<PhoneServiceResult<PhoneWake>> =>
  attempt(async () => {
    const { phone, instance } = await resolvePhone(userId, phoneId);
    if (phone.alwaysOn) {
      throw new PhoneProviderError(
        "This line is always on and needs no wake",
        400,
      );
    }
    if (!instance.provider.capabilities.wake) {
      throw new PhoneProviderError(
        `${phoneProviders[phone.provider].name} cannot wake lines`,
        400,
      );
    }
    return instance.provider.wake(phone);
  });

const latestCursor = (messages: Sms[]): SmsCursor => {
  const [latest] = messages;
  return latest === undefined
    ? { at: 0, id: "" }
    : { at: latest.timestamp, id: latest.id };
};

export const watchPhoneSms = (
  userId: string,
  phoneId: string,
  options: { cursor?: SmsCursor; timeoutMs: number; signal: AbortSignal },
): Promise<PhoneServiceResult<{ messages: Sms[]; cursor: SmsCursor }>> =>
  attempt(async () => {
    const signal = AbortSignal.any([
      options.signal,
      AbortSignal.timeout(options.timeoutMs),
    ]);
    let cursor = options.cursor;
    let fresh: Sms[] = [];
    try {
      if (cursor === undefined) {
        cursor = latestCursor(
          await readSms(userId, phoneId, 1, undefined, signal),
        );
      } else {
        fresh = await readSms(userId, phoneId, 20, cursor, signal);
      }
      while (fresh.length === 0) {
        await delay(smsPollIntervalMs, undefined, { signal });
        fresh = await readSms(userId, phoneId, 20, cursor, signal);
      }
    } catch (error) {
      if (!signal.aborted) throw error;
      if (cursor === undefined)
        throw new PhoneProviderError(
          "Could not start the SMS watch in time",
          504,
        );
    }
    const newest = fresh[0];
    return {
      messages: fresh.reverse(),
      cursor:
        newest === undefined ? cursor : { at: newest.timestamp, id: newest.id },
    };
  });
