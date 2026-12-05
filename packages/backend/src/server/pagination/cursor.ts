import type { z } from "zod";

export const createCursorCodec = <T>(schema: z.ZodType<T>) => ({
  encode: (cursor: T): string =>
    Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url"),
  decode: (cursor: string): T | undefined => {
    const bytes = Buffer.from(cursor, "base64url");
    if (bytes.toString("base64url") !== cursor) {
      return undefined;
    }
    let decoded: unknown;
    try {
      decoded = JSON.parse(bytes.toString("utf8"));
    } catch {
      return undefined;
    }
    const parsed = schema.safeParse(decoded);
    return parsed.success ? parsed.data : undefined;
  },
});
