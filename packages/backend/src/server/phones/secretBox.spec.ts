import { describe, expect, test } from "bun:test";

const jwtSecret = "phones-test-secret";
process.env.JWT_SECRET = jwtSecret;

const { createSecretBox } = await import("./secretBox");
const keyA = Buffer.alloc(32, 1).toString("base64");
const keyB = Buffer.alloc(32, 2).toString("base64");
// Sealed by the v1 implementation with JWT_SECRET=phones-test-secret.
const legacySealed =
  "v1.ptmf8yTNq1Ax1l26.QbIEiakSlP4Co0aSAunTPdTexYDy0ViTyp3JybT-caY";

const box = (env: Record<string, string> = {}) =>
  createSecretBox({ JWT_SECRET: jwtSecret, ...env });

describe("secretBox", () => {
  test("seals with the credentials key and binds the value to its context", () => {
    const secrets = box({ CREDENTIALS_ENCRYPTION_KEY: keyA });
    const sealed = secrets.seal("api-key", "ctx");

    expect(sealed).toStartWith("v2.");
    expect(sealed).not.toContain("api-key");
    expect(secrets.open(sealed, "ctx")).toEqual({
      plaintext: "api-key",
      current: true,
    });
    expect(secrets.open(sealed, "other")).toBeUndefined();
    expect(secrets.seal("api-key", "ctx")).not.toBe(sealed);
  });

  test("keeps the credentials key independent from JWT_SECRET", () => {
    const sealed = box({ CREDENTIALS_ENCRYPTION_KEY: keyA }).seal("v", "ctx");
    const rotatedJwt = createSecretBox({
      JWT_SECRET: "rotated-jwt-secret",
      CREDENTIALS_ENCRYPTION_KEY: keyA,
    });

    expect(rotatedJwt.open(sealed, "ctx")?.plaintext).toBe("v");
  });

  test("reads values sealed by the JWT_SECRET-derived v1 scheme as stale", () => {
    expect(box().open(legacySealed, "ctx")).toEqual({
      plaintext: "legacy plaintext",
      current: false,
    });
    expect(
      box({ CREDENTIALS_ENCRYPTION_KEY: keyA }).open(legacySealed, "ctx"),
    ).toEqual({ plaintext: "legacy plaintext", current: false });
    expect(
      createSecretBox({ JWT_SECRET: "other" }).open(legacySealed, "ctx"),
    ).toBeUndefined();
  });

  test("opens values from a previous key after rotation", () => {
    const sealed = box({ CREDENTIALS_ENCRYPTION_KEY: keyA }).seal("v", "ctx");
    const rotated = box({
      CREDENTIALS_ENCRYPTION_KEY: keyB,
      CREDENTIALS_ENCRYPTION_PREVIOUS_KEYS: ` ${keyA} ,`,
    });

    expect(rotated.open(sealed, "ctx")).toEqual({
      plaintext: "v",
      current: false,
    });
    expect(rotated.open(rotated.seal("v", "ctx"), "ctx")?.current).toBe(true);
    expect(
      box({ CREDENTIALS_ENCRYPTION_KEY: keyB }).open(sealed, "ctx"),
    ).toBeUndefined();
  });

  test("rejects a value whose key id was swapped", () => {
    const rotated = box({
      CREDENTIALS_ENCRYPTION_KEY: keyB,
      CREDENTIALS_ENCRYPTION_PREVIOUS_KEYS: keyA,
    });
    const [, , iv, payload] = box({ CREDENTIALS_ENCRYPTION_KEY: keyA })
      .seal("v", "ctx")
      .split(".");
    const keyBId = rotated.seal("v", "ctx").split(".")[1];

    expect(
      rotated.open(`v2.${keyBId}.${iv}.${payload}`, "ctx"),
    ).toBeUndefined();
    expect(rotated.open("v3.x.y.z", "ctx")).toBeUndefined();
    expect(rotated.open("", "ctx")).toBeUndefined();
  });

  test("rejects truncated payloads, short IVs and short auth tags", () => {
    const secrets = box({ CREDENTIALS_ENCRYPTION_KEY: keyA });
    const [, keyId = "", iv = "", payload = ""] = secrets
      .seal("v", "ctx")
      .split(".");
    const ivBytes = Buffer.from(iv, "base64url");
    const payloadBytes = Buffer.from(payload, "base64url");
    const sealed = (ivPart: Buffer, payloadPart: Buffer) =>
      `v2.${keyId}.${ivPart.toString("base64url")}.${payloadPart.toString("base64url")}`;

    expect(secrets.open(sealed(ivBytes, payloadBytes), "ctx")?.plaintext).toBe(
      "v",
    );
    expect(
      secrets.open(sealed(ivBytes.subarray(0, 8), payloadBytes), "ctx"),
    ).toBeUndefined();
    expect(
      secrets.open(
        sealed(Buffer.concat([ivBytes, ivBytes]), payloadBytes),
        "ctx",
      ),
    ).toBeUndefined();
    expect(
      secrets.open(sealed(ivBytes, payloadBytes.subarray(0, 15)), "ctx"),
    ).toBeUndefined();
    expect(
      secrets.open(sealed(ivBytes, payloadBytes.subarray(0, 13)), "ctx"),
    ).toBeUndefined();
    expect(
      secrets.open(sealed(ivBytes, Buffer.alloc(0)), "ctx"),
    ).toBeUndefined();
    expect(
      secrets.open(`${sealed(ivBytes, payloadBytes)}=`, "ctx"),
    ).toBeUndefined();
  });

  test("refuses to seal without a credentials key", () => {
    const secrets = box();

    expect(secrets.canSeal).toBe(false);
    expect(() => secrets.seal("v", "ctx")).toThrow(
      "CREDENTIALS_ENCRYPTION_KEY is not set",
    );
  });

  test.each([
    ["a passphrase", { CREDENTIALS_ENCRYPTION_KEY: "correct horse battery" }],
    [
      "a short key",
      { CREDENTIALS_ENCRYPTION_KEY: Buffer.alloc(16).toString("base64") },
    ],
    ["unpadded base64", { CREDENTIALS_ENCRYPTION_KEY: keyA.replace("=", "") }],
    [
      "JWT_SECRET reused",
      { CREDENTIALS_ENCRYPTION_KEY: keyA, JWT_SECRET: keyA },
    ],
    [
      "a bad previous key",
      {
        CREDENTIALS_ENCRYPTION_KEY: keyA,
        CREDENTIALS_ENCRYPTION_PREVIOUS_KEYS: "nope",
      },
    ],
    ["previous keys alone", { CREDENTIALS_ENCRYPTION_PREVIOUS_KEYS: keyA }],
  ])("refuses to start with %s", (_label, env) => {
    expect(() => box(env)).toThrow();
  });
});
