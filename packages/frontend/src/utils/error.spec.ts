import { describe, expect, test } from "vitest";
import { z } from "zod";
import { getErrorMessage } from "./error";

describe("getErrorMessage", () => {
  test("lists validation issues instead of their JSON", () => {
    const result = z
      .object({ url: z.url(), name: z.string().min(1, "Name is required") })
      .safeParse({ url: "not a url", name: "" });

    expect(getErrorMessage(result.error)).toBe(
      "url: Invalid URL; name: Name is required",
    );
  });

  test("uses the message of other errors", () => {
    expect(getErrorMessage(new Error("boom"))).toBe("boom");
    expect(getErrorMessage("plain")).toBe("plain");
  });
});
