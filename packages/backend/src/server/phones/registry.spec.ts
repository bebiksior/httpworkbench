import { describe, expect, test } from "bun:test";
import type { ProviderPhone } from "./provider";
import type { ProviderInstance } from "./registry";
import type { PhoneProviderRecord } from "../../storage";

process.env.JWT_SECRET = "phones-registry-test-secret";
process.env.CREDENTIALS_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");

const [
  { fetchPhones, cachedPhones, readCredentials, secretContext },
  { secretBox },
] = await Promise.all([import("./registry"), import("./secretBox")]);

const record: PhoneProviderRecord = {
  userId: "alice",
  provider: "textverified",
  credentialsCiphertext: "",
  createdAt: 1,
};

const phone = (id: string) => ({
  id,
  number: "+13305550100",
  state: "renewableActive",
  alwaysOn: true,
});

const instanceWith = (listPhones: () => Promise<ProviderPhone[]>) => {
  let calls = 0;
  const instance: ProviderInstance = {
    sealed: "",
    provider: {
      capabilities: { wake: false },
      listPhones: () => {
        calls += 1;
        return listPhones();
      },
      listSms: async () => [],
      wake: async () => ({ scheduled: false }),
    },
  };
  return { instance, calls: () => calls };
};

describe("fetchPhones", () => {
  test("shares one upstream request between concurrent callers", async () => {
    const upstream = Promise.withResolvers<ProviderPhone[]>();
    const { instance, calls } = instanceWith(() => upstream.promise);

    const first = fetchPhones(record, instance);
    const second = fetchPhones(record, instance);
    upstream.resolve([phone("lr_one")]);

    expect(await first).toEqual([
      { ...phone("lr_one"), provider: "textverified" },
    ]);
    expect(await second).toEqual(await first);
    expect(calls()).toBe(1);
    expect(cachedPhones(instance)).toEqual(await first);
  });

  test("stops only the waiting caller that aborts", async () => {
    const upstream = Promise.withResolvers<ProviderPhone[]>();
    const { instance } = instanceWith(() => upstream.promise);
    const controller = new AbortController();

    const aborted = fetchPhones(record, instance, controller.signal);
    const waiting = fetchPhones(record, instance);
    controller.abort(new Error("gave up"));
    upstream.resolve([phone("lr_one")]);

    await expect(aborted).rejects.toThrow("gave up");
    expect(await waiting).toHaveLength(1);
  });

  test("rejects at once for a caller whose signal already aborted", async () => {
    const { instance } = instanceWith(
      () => new Promise<ProviderPhone[]>(() => undefined),
    );

    await expect(
      fetchPhones(record, instance, AbortSignal.abort(new Error("late"))),
    ).rejects.toThrow("late");
  });

  test("keeps the previous snapshot when a refresh fails", async () => {
    let fail = false;
    const { instance } = instanceWith(async () => {
      if (fail) throw new Error("upstream down");
      return [phone("lr_one")];
    });
    await fetchPhones(record, instance);
    const snapshot = instance.phones;

    fail = true;
    await expect(fetchPhones(record, instance)).rejects.toThrow(
      "upstream down",
    );

    expect(instance.phones).toBe(snapshot);
    expect(instance.refreshing).toBeUndefined();
  });
});

describe("readCredentials", () => {
  const sealed = (plaintext: string) => ({
    ...record,
    credentialsCiphertext: secretBox.seal(
      plaintext,
      secretContext(record.userId, record.provider),
    ),
  });

  test("reads a sealed record of strings", () => {
    expect(readCredentials(sealed('{"username":"a","apiKey":"b"}'))).toEqual({
      username: "a",
      apiKey: "b",
    });
  });

  test.each([
    ["invalid JSON", "{"],
    ["an array", '["a"]'],
    ["null", "null"],
    ["a non-string value", '{"username":1}'],
  ])("returns undefined for %s", (_, plaintext) => {
    expect(readCredentials(sealed(plaintext))).toBeUndefined();
  });

  test("returns undefined for credentials sealed for another user", () => {
    expect(
      readCredentials({
        ...sealed('{"username":"a"}'),
        userId: "mallory",
      }),
    ).toBeUndefined();
  });
});
