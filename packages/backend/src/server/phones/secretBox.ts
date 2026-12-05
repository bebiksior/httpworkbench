import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";

type SealingKey = { id: string; key: Buffer };

export type OpenedSecret = { plaintext: string; current: boolean };

export const credentialsKeyEnv = "CREDENTIALS_ENCRYPTION_KEY";
const previousKeysEnv = "CREDENTIALS_ENCRYPTION_PREVIOUS_KEYS";

const derive = (secret: string | Buffer, info: string, length: number) =>
  Buffer.from(hkdfSync("sha256", secret, Buffer.alloc(0), info, length));

const parseKey = (value: string, name: string): SealingKey => {
  const bytes = Buffer.from(value, "base64");
  if (bytes.length !== 32 || bytes.toString("base64") !== value) {
    throw new Error(
      `${name} must be 32 random bytes in base64, as printed by: openssl rand -base64 32`,
    );
  }
  return {
    id: derive(bytes, "httpworkbench credentials key id", 6).toString(
      "base64url",
    ),
    key: derive(bytes, "httpworkbench stored credentials v2", 32),
  };
};

const ivLength = 12;
const authTagLength = 16;

const encrypt = (key: Buffer, plaintext: string, context: string) => {
  const iv = randomBytes(ivLength);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(context, "utf8"));
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  return `${iv.toString("base64url")}.${ciphertext.toString("base64url")}`;
};

const decodeBase64Url = (value: string): Buffer | undefined => {
  const bytes = Buffer.from(value, "base64url");
  return bytes.toString("base64url") === value ? bytes : undefined;
};

const decrypt = (
  key: Buffer,
  ivText: string,
  payloadText: string,
  context: string,
) => {
  const iv = decodeBase64Url(ivText);
  const payload = decodeBase64Url(payloadText);
  if (
    iv === undefined ||
    payload === undefined ||
    iv.length !== ivLength ||
    payload.length < authTagLength
  ) {
    return undefined;
  }
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, iv, {
      authTagLength,
    });
    decipher.setAAD(Buffer.from(context, "utf8"));
    decipher.setAuthTag(payload.subarray(payload.length - authTagLength));
    return Buffer.concat([
      decipher.update(payload.subarray(0, payload.length - authTagLength)),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return undefined;
  }
};

export const createSecretBox = (env: Record<string, string | undefined>) => {
  const jwtSecret = env.JWT_SECRET;
  if (jwtSecret === undefined || jwtSecret === "") {
    throw new Error("JWT_SECRET must be set");
  }
  // v1 values were sealed with a key derived from JWT_SECRET. They stay
  // readable so existing rows survive the upgrade until they are resealed.
  const legacyKey = derive(
    jwtSecret,
    "httpworkbench stored credentials v1",
    32,
  );

  const configured = env[credentialsKeyEnv]?.trim() ?? "";
  if (configured !== "" && configured === jwtSecret.trim()) {
    throw new Error(`${credentialsKeyEnv} must differ from JWT_SECRET`);
  }
  const current =
    configured === "" ? undefined : parseKey(configured, credentialsKeyEnv);
  const previous = (env[previousKeysEnv] ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value !== "")
    .map((value) => parseKey(value, previousKeysEnv));
  if (current === undefined && previous.length > 0) {
    throw new Error(`Set ${credentialsKeyEnv} when ${previousKeysEnv} is set`);
  }
  const keys = new Map(
    [...previous, ...(current === undefined ? [] : [current])].map((entry) => [
      entry.id,
      entry.key,
    ]),
  );

  const open = (sealed: string, context: string): OpenedSecret | undefined => {
    const parts = sealed.split(".");
    if (parts.length === 3 && parts[0] === "v1") {
      const plaintext = decrypt(
        legacyKey,
        parts[1] ?? "",
        parts[2] ?? "",
        context,
      );
      return plaintext === undefined
        ? undefined
        : { plaintext, current: false };
    }
    const key = parts[0] === "v2" ? keys.get(parts[1] ?? "") : undefined;
    if (parts.length !== 4 || key === undefined) {
      return undefined;
    }
    const plaintext = decrypt(key, parts[2] ?? "", parts[3] ?? "", context);
    return plaintext === undefined
      ? undefined
      : { plaintext, current: parts[1] === current?.id };
  };

  return {
    canSeal: current !== undefined,
    seal: (plaintext: string, context: string) => {
      if (current === undefined) {
        throw new Error(`${credentialsKeyEnv} is not set`);
      }
      return `v2.${current.id}.${encrypt(current.key, plaintext, context)}`;
    },
    open,
  };
};

export const secretBox = createSecretBox(Bun.env);
