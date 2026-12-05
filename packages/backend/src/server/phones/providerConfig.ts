import {
  phoneProviders,
  type PhoneProviderConfig,
  type PhoneProviderId,
  type SavePhoneProviderInput,
} from "shared";
import {
  deletePhoneProvider,
  getAllPhoneProviders,
  getPhoneProvidersByUser,
  setPhoneProvider,
  type PhoneProviderRecord,
} from "../../storage";
import { credentialsKeyEnv, secretBox } from "../secretBox";
import { fail, type ServiceResult } from "../serviceResult";
import { attempt, PhoneProviderError } from "./provider";
import {
  cacheInstance,
  createProvider,
  findRecord,
  forgetInstance,
  readCredentials,
  secretContext,
} from "./registry";

const maskValue = (value: string) =>
  value.length > 4 ? `••••${value.slice(-4)}` : "••••";

const toConfig = (record: PhoneProviderRecord): PhoneProviderConfig => {
  const credentials = readCredentials(record);
  if (credentials === undefined) {
    return {
      provider: record.provider,
      credentials: {},
      unreadable: true,
      createdAt: record.createdAt,
    };
  }
  return {
    provider: record.provider,
    credentials: Object.fromEntries(
      phoneProviders[record.provider].fields.map((field) => {
        const value = credentials[field.key] ?? "";
        return [field.key, field.secret ? maskValue(value) : value];
      }),
    ),
    createdAt: record.createdAt,
  };
};

export const listPhoneProviderConfigs = (
  userId: string,
): PhoneProviderConfig[] => getPhoneProvidersByUser(userId).map(toConfig);

const fieldsError = (input: SavePhoneProviderInput) => {
  const expected = phoneProviders[input.provider].fields.map(
    (field) => field.key,
  );
  const given = Object.keys(input.credentials);
  const missing = expected.filter((key) => !given.includes(key));
  const extra = given.filter((key) => !expected.includes(key));
  if (missing.length > 0) return `Missing ${missing.join(", ")}`;
  if (extra.length > 0) return `Unknown field ${extra.join(", ")}`;
  return undefined;
};

export const savePhoneProvider = async (
  userId: string,
  input: SavePhoneProviderInput,
): Promise<ServiceResult<PhoneProviderConfig>> => {
  if (!secretBox.canSeal) {
    return fail(
      `This server cannot store phone provider credentials until its operator sets ${credentialsKeyEnv}.`,
      503,
    );
  }
  const invalid = fieldsError(input);
  if (invalid !== undefined) {
    return fail(invalid, 400);
  }
  const previous = findRecord(userId, input.provider);
  const record: PhoneProviderRecord = {
    userId,
    provider: input.provider,
    credentialsCiphertext: secretBox.seal(
      JSON.stringify(input.credentials),
      secretContext(userId, input.provider),
    ),
    createdAt: Date.now(),
  };
  const provider = createProvider[input.provider](input.credentials);
  const verified = await attempt(() => provider.listPhones());
  if (!verified.ok) {
    return verified;
  }
  if (!setPhoneProvider(record, previous?.credentialsCiphertext)) {
    return fail(
      "Phone provider configuration changed while verifying credentials. Try again.",
      409,
    );
  }
  cacheInstance(record, { sealed: record.credentialsCiphertext, provider });
  return { ok: true, value: toConfig(record) };
};

export const testPhoneProvider = async (
  userId: string,
  providerId: PhoneProviderId,
): Promise<ServiceResult<{ phoneCount: number }>> => {
  const record = findRecord(userId, providerId);
  if (record === undefined) {
    return fail("Phone provider not configured", 404);
  }
  return attempt(async () => {
    const credentials = readCredentials(record);
    if (credentials === undefined) {
      throw new PhoneProviderError(
        `Stored ${phoneProviders[record.provider].name} credentials can no longer be decrypted. Save them again in Settings → Phones.`,
        409,
      );
    }
    const provider = createProvider[record.provider](credentials);
    const phones = (await provider.listPhones()).map((phone) => ({
      ...phone,
      provider: record.provider,
    }));
    const current = findRecord(userId, providerId);
    if (current?.credentialsCiphertext === record.credentialsCiphertext) {
      cacheInstance(current, {
        sealed: current.credentialsCiphertext,
        provider,
        phones: { at: Date.now(), values: phones },
      });
    }
    return { phoneCount: phones.length };
  });
};

export const removePhoneProvider = (
  userId: string,
  providerId: PhoneProviderId,
): boolean => {
  const deleted = deletePhoneProvider(userId, providerId);
  forgetInstance(userId, providerId);
  return deleted;
};

export const resealPhoneProviderCredentials = () => {
  const counts = { resealed: 0, stale: 0, unreadable: 0 };
  for (const record of getAllPhoneProviders()) {
    const context = secretContext(record.userId, record.provider);
    const opened = secretBox.open(record.credentialsCiphertext, context);
    if (opened === undefined) {
      counts.unreadable += 1;
      continue;
    }
    if (opened.current) continue;
    const resealed =
      secretBox.canSeal &&
      setPhoneProvider(
        {
          ...record,
          credentialsCiphertext: secretBox.seal(opened.plaintext, context),
        },
        record.credentialsCiphertext,
      );
    counts[resealed ? "resealed" : "stale"] += 1;
  }
  return counts;
};
