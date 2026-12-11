import type { z } from "zod";

export const parseResponse = <Schema extends z.ZodType>(
  schema: Schema,
  data: unknown,
  description: string,
): z.infer<Schema> => {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new Error(`Invalid ${description} response: ${result.error.message}`);
  }
  return result.data;
};
