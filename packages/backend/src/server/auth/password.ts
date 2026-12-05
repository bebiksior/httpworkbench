import type { User } from "shared";
import {
  getLocalCredentialsByUsername,
  getUserById,
  toPublicUser,
} from "../../storage";

// Unknown usernames incur the same Argon2 cost as a wrong password.
const dummyPasswordHash =
  "$argon2id$v=19$m=65536,t=2,p=1$kaj3odLhjeByBXoM21iaVCDy/OgvrasnH7KYjXABrsA$Qg5SQ8Su6Wm3sW+/P7gpf8mv0l9VtCaYyQOVICzE8yw";

// Each check uses 64 MiB of Argon2 memory.
const maxConcurrentChecks = 4;
let activeChecks = 0;

type PasswordAuthResult =
  | { kind: "busy" }
  | { kind: "invalid" }
  | { kind: "authenticated"; user: User; passwordRevision: number };

export const authenticatePassword = async (
  username: string,
  password: string,
): Promise<PasswordAuthResult> => {
  if (activeChecks >= maxConcurrentChecks) return { kind: "busy" };

  activeChecks += 1;
  try {
    const credentials = getLocalCredentialsByUsername(username);
    const valid = await Bun.password.verify(
      password,
      credentials?.passwordHash ?? dummyPasswordHash,
    );
    if (!valid || credentials === undefined) return { kind: "invalid" };

    const user = getUserById(credentials.userId);
    if (user === undefined) return { kind: "invalid" };
    return {
      kind: "authenticated",
      user: toPublicUser(user),
      passwordRevision: credentials.revision,
    };
  } finally {
    activeChecks -= 1;
  }
};
