import { phoneProviders, type Phone, type PhoneProviderId } from "shared";
import { z } from "zod";
import {
  getPhoneProvidersByUser,
  type PhoneProviderRecord,
} from "../../storage";
import { secretBox } from "../secretBox";
import {
  PhoneProviderError,
  untilAborted,
  type PhoneProvider,
} from "./provider";
import { createTextverifiedProvider } from "./textverified";

const phonesTtlMs = 30_000;
const maxCachedUsers = 1_000;

export const createProvider: Record<
  PhoneProviderId,
  (credentials: Record<string, string>) => PhoneProvider
> = {
  textverified: (credentials) =>
    createTextverifiedProvider({
      username: credentials.username ?? "",
      apiKey: credentials.apiKey ?? "",
    }),
};

export const secretContext = (userId: string, provider: PhoneProviderId) =>
  `phone-provider:${userId}:${provider}`;

type PhoneCache = { at: number; values: Phone[] };

export type ProviderInstance = {
  sealed: string;
  provider: PhoneProvider;
  phones?: PhoneCache;
  refreshing?: Promise<Phone[]>;
};

const CredentialsSchema = z.record(z.string(), z.string());

const providerInstances = new Map<string, ProviderInstance>();

const instanceKey = (userId: string, provider: PhoneProviderId) =>
  `${userId}:${provider}`;

export const cacheInstance = (
  record: PhoneProviderRecord,
  instance: ProviderInstance,
) => {
  const key = instanceKey(record.userId, record.provider);
  providerInstances.delete(key);
  providerInstances.set(key, instance);
  if (providerInstances.size > maxCachedUsers) {
    const oldest = providerInstances.keys().next().value;
    if (oldest !== undefined) providerInstances.delete(oldest);
  }
};

export const forgetInstance = (userId: string, provider: PhoneProviderId) => {
  providerInstances.delete(instanceKey(userId, provider));
};

const parseCredentials = (plaintext: string) => {
  try {
    const parsed = CredentialsSchema.safeParse(JSON.parse(plaintext));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
};

export const readCredentials = (record: PhoneProviderRecord) => {
  const opened = secretBox.open(
    record.credentialsCiphertext,
    secretContext(record.userId, record.provider),
  );
  return opened === undefined ? undefined : parseCredentials(opened.plaintext);
};

export const instanceFor = (record: PhoneProviderRecord): ProviderInstance => {
  const cached = providerInstances.get(
    instanceKey(record.userId, record.provider),
  );
  if (cached?.sealed === record.credentialsCiphertext) {
    return cached;
  }
  const credentials = readCredentials(record);
  if (credentials === undefined) {
    throw new PhoneProviderError(
      `Stored ${phoneProviders[record.provider].name} credentials can no longer be decrypted. Save them again in Settings → Phones.`,
      409,
    );
  }
  const instance = {
    sealed: record.credentialsCiphertext,
    provider: createProvider[record.provider](credentials),
  };
  cacheInstance(record, instance);
  return instance;
};

export const findRecord = (userId: string, provider: PhoneProviderId) =>
  getPhoneProvidersByUser(userId).find(
    (record) => record.provider === provider,
  );

export const configuredRecords = (userId: string) => {
  const records = getPhoneProvidersByUser(userId);
  if (records.length === 0) {
    throw new PhoneProviderError(
      "No phone provider configured. Add one in Settings → Phones.",
      409,
    );
  }
  return records;
};

export const cachedPhones = (instance: ProviderInstance) => {
  const cached = instance.phones;
  return cached !== undefined && Date.now() - cached.at < phonesTtlMs
    ? cached.values
    : undefined;
};

export const fetchPhones = (
  record: PhoneProviderRecord,
  instance: ProviderInstance,
  signal?: AbortSignal,
): Promise<Phone[]> => {
  if (instance.refreshing === undefined) {
    const refreshing = instance.provider
      .listPhones()
      .then((phones) => {
        const values = phones.map((phone) => ({
          ...phone,
          provider: record.provider,
        }));
        instance.phones = { at: Date.now(), values };
        return values;
      })
      .finally(() => {
        if (instance.refreshing === refreshing) {
          instance.refreshing = undefined;
        }
      });
    instance.refreshing = refreshing;
  }
  return untilAborted(instance.refreshing, signal);
};
