import { describe, expect, test } from "vitest";
import { z } from "zod";
import { MailRecipientSchema, SendMailSchema } from "..";

describe("MailRecipientSchema", () => {
  test("accepts non-ASCII local parts", () => {
    expect(MailRecipientSchema.parse("Zoë@Example.com")).toBe(
      "Zoë@example.com",
    );
  });

  test("keeps the local part case and lowercases the domain", () => {
    expect(MailRecipientSchema.parse(" Reports@Example.COM ")).toBe(
      "Reports@example.com",
    );
  });

  test.each([
    "user\u0000@example.com",
    "us\u001fer@example.com",
    "user\u007f@example.com",
    "user\r\nBcc: x@example.com",
    "user@example",
    "user name@example.com",
  ])("rejects %j", (address) => {
    expect(MailRecipientSchema.safeParse(address).success).toBe(false);
  });

  test("normalizes every recipient of a send request", () => {
    const parsed = SendMailSchema.parse({
      to: ["Alice.Smith@Mail.Example.org"],
      subject: "hi",
      text: "hello",
    });
    expect(parsed.to).toEqual(["Alice.Smith@mail.example.org"]);
  });

  test("exports a JSON Schema pattern that accepts uppercase domains without flags", () => {
    const jsonSchema = z.toJSONSchema(MailRecipientSchema);
    const pattern =
      typeof jsonSchema.pattern === "string"
        ? new RegExp(jsonSchema.pattern)
        : undefined;
    expect(pattern).toBeDefined();
    expect(pattern?.test("ABC@Example.COM")).toBe(true);
    expect(pattern?.test("user\u0000@Example.COM")).toBe(false);
  });
});
