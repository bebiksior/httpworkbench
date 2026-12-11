import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  createTestDatabase,
  removeTestDatabase,
} from "../../test/testDatabase";

process.env.JWT_SECRET = "phones-test-secret";
delete process.env.CREDENTIALS_ENCRYPTION_KEY;
delete process.env.CREDENTIALS_ENCRYPTION_PREVIOUS_KEYS;
// Alice's credentials sealed by the v1 scheme with the JWT_SECRET above.
const legacyAliceCiphertext =
  "v1.TV9sLj7X8yH7oh9s.QJwRQW8ON4ylZCXR_fXMw2So0jmslmxZYHvOnFqzQ-rxAFRl86k8hJqffcaCMiaylTTTuJffF6cD2f6FFjbeGz4Xd1Ed3JCSy_I";

const [
  { addUser, getDb },
  {
    listPhoneProviderConfigs,
    resealPhoneProviderCredentials,
    savePhoneProvider,
  },
] = await Promise.all([import("../../storage"), import("./providerConfig")]);

describe("phone providers without CREDENTIALS_ENCRYPTION_KEY", () => {
  let dataDir = "";

  beforeEach(() => {
    dataDir = createTestDatabase("phones-nokey");
    addUser({ id: "alice", googleId: "google-a", createdAt: 1 });
  });

  afterEach(() => {
    removeTestDatabase(dataDir);
  });

  test("refuses to store new credentials", async () => {
    const saved = await savePhoneProvider("alice", {
      provider: "textverified",
      credentials: { username: "alice@example.com", apiKey: "alice-key-0001" },
    });

    expect(saved).toEqual({
      ok: false,
      error: {
        status: 503,
        message: expect.stringContaining("CREDENTIALS_ENCRYPTION_KEY"),
      },
    });
    expect(listPhoneProviderConfigs("alice")).toEqual([]);
  });

  test("keeps reading v1 credentials and leaves them for the key to reseal", () => {
    getDb()
      .$client.prepare(
        "INSERT INTO phoneProviders VALUES ('alice', 'textverified', ?, 1)",
      )
      .run(legacyAliceCiphertext);

    expect(listPhoneProviderConfigs("alice")).toMatchObject([
      { credentials: { username: "alice@example.com", apiKey: "••••0001" } },
    ]);
    expect(resealPhoneProviderCredentials()).toEqual({
      resealed: 0,
      stale: 1,
      unreadable: 0,
    });
  });
});
