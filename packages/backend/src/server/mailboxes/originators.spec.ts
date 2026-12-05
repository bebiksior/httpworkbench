import { describe, expect, test } from "bun:test";
import { sendsOnlyFrom } from "./originators";
import { parseEmail } from "./parse";

const host = "abc.instances.example.com";

const check = async (headers: string[]) => {
  const raw = [...headers, "Subject: x", "", "x"].join("\r\n");
  return sendsOnlyFrom(await parseEmail(raw), raw, host);
};

describe("sendsOnlyFrom", () => {
  test("accepts one From at the mailbox host", async () => {
    expect(await check([`From: Me <me@${host}>`])).toBe(true);
    expect(await check([`From: me@${host.toUpperCase()}`])).toBe(true);
  });

  test("accepts a folded line that merely mentions From", async () => {
    expect(
      await check([
        `From: me@${host}`,
        "X-Note: forwarded,",
        " from: the original thread",
        "Comments: see",
        "\tSender: nobody",
      ]),
    ).toBe(true);
  });

  test.each([
    ["no address", [`From: ${host}`]],
    [
      "an empty From paired with a valid Sender",
      ["From:", `Sender: me@${host}`],
    ],
    [
      "an empty Sender paired with a valid From",
      [`From: me@${host}`, "Sender:"],
    ],
    ["an at sign only at the start", [`From: @${host}`]],
    ["two at signs", [`From: "a@b"@x@${host}`]],
    ["another domain", ["From: ceo@example.org"]],
    ["two From headers", [`From: me@${host}`, "From: ceo@example.org"]],
    ["a Sender elsewhere", [`From: me@${host}`, "Sender: ceo@example.org"]],
    [
      "a hidden From after a bad line",
      [`From: me@${host}`, "Bad", "From: x@y"],
    ],
    ["a folded foreign From", [`From: me@${host}`, "\tFrom: ceo@example.org"]],
  ])("rejects %s", async (_, headers) => {
    expect(await check(headers)).toBe(false);
  });
});
