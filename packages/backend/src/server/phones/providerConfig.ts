import {
  phoneProviders,
  type PhoneProviderConfig,
  type PhoneProviderId,
  type SavePhoneProviderInput,
} from "shared";
import {
  deletePhoneProvider,
  getPhoneProvidersByUser,
  setPhoneProvider,
  type PhoneProviderRecord,
} from "../../storage";
import { sealSecret } from "../secretBox";
import { attempt, fail, type PhoneServiceResult } from "./provider";
import {
  cacheInstance,
  createProvider,
  fetchPhones,
  findRecord,
  forgetInstance,
  instanceFor,
  readCredentials,
  secretContext,
} from "./registry";

const maskValue = (value: string) =>
  value.length > 4 ? `••••${value.slice(-4)}` : "••••";

const toConfig = (record: PhoneProviderRecord): PhoneProviderConfig => {
  const credentials = readCredentials(record) ?? {};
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
): Promise<PhoneServiceResult<PhoneProviderConfig>> => {
  const invalid = fieldsError(input);
  if (invalid !== undefined) {
    return fail(invalid, 400);
  }
  const previous = findRecord(userId, input.provider);
  const record: PhoneProviderRecord = {
    userId,
    provider: input.provider,
    credentialsCiphertext: sealSecret(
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
): Promise<PhoneServiceResult<{ phoneCount: number }>> => {
  const record = findRecord(userId, providerId);
  if (record === undefined) {
    return fail("Phone provider not configured", 404);
  }
  forgetInstance(userId, providerId);
  return attempt(async () => ({
    phoneCount: (await fetchPhones(record, instanceFor(record))).length,
  }));
};

export const removePhoneProvider = (
  userId: string,
  providerId: PhoneProviderId,
): boolean => {
  const deleted = deletePhoneProvider(userId, providerId);
  forgetInstance(userId, providerId);
  return deleted;
};
