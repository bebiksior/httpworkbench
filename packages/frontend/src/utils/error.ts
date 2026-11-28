import { ZodError } from "zod";

export const getErrorMessage = (error: unknown): string => {
  if (error instanceof ZodError) {
    return error.issues
      .map((issue) =>
        issue.path.length === 0
          ? issue.message
          : `${issue.path.join(".")}: ${issue.message}`,
      )
      .join("; ");
  }
  if (error instanceof Error) return error.message;
  return String(error);
};
