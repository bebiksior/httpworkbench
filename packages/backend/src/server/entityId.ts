import { instanceIdExists, mailboxIdExists } from "../storage";

const instanceIdAlphabet = "0123456789abcdefghijklmnopqrstuvwxyz";
const instanceIdLength = 8;

const generateInstanceID = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(instanceIdLength));
  let id = "";
  for (const byte of bytes) {
    id += instanceIdAlphabet[byte % instanceIdAlphabet.length];
  }
  return id;
};

const maxUniqueIdAttempts = 8;

export const generateUniqueEntityId = (): string => {
  for (let attempt = 0; attempt < maxUniqueIdAttempts; attempt += 1) {
    const id = generateInstanceID();
    if (!instanceIdExists(id) && !mailboxIdExists(id)) {
      return id;
    }
  }
  throw new Error("Could not generate an unused instance ID");
};
