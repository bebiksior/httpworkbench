import { describe, expect, test } from "vitest";
import {
  API_KEY_SCOPES,
  availableApiKeyScopes,
  hasEveryAvailableApiKeyScope,
} from "./apiKeyScopes";

const mailOff = { smtpEnabled: false, smtpSendingEnabled: false };
const receiveOnly = { smtpEnabled: true, smtpSendingEnabled: false };
const sending = { smtpEnabled: true, smtpSendingEnabled: true };
const withoutSend = API_KEY_SCOPES.filter(
  (scope) => scope !== "mailboxes:send",
);

describe("availableApiKeyScopes", () => {
  test("offers mail scopes only for the mail features that are on", () => {
    expect(availableApiKeyScopes(mailOff)).toEqual(
      API_KEY_SCOPES.filter((scope) => !scope.startsWith("mailboxes:")),
    );
    expect(availableApiKeyScopes(receiveOnly)).toEqual(withoutSend);
    expect(availableApiKeyScopes(sending)).toEqual([...API_KEY_SCOPES]);
  });
});

describe("hasEveryAvailableApiKeyScope", () => {
  test("treats a key with every offered scope as full access", () => {
    expect(
      hasEveryAvailableApiKeyScope(availableApiKeyScopes(mailOff), mailOff),
    ).toBe(true);
    expect(hasEveryAvailableApiKeyScope(withoutSend, receiveOnly)).toBe(true);
    expect(hasEveryAvailableApiKeyScope(API_KEY_SCOPES, sending)).toBe(true);
  });

  test("stops treating a key as full access once sending is turned on", () => {
    expect(hasEveryAvailableApiKeyScope(withoutSend, sending)).toBe(false);
  });

  test("requires every offered scope", () => {
    expect(
      hasEveryAvailableApiKeyScope(
        withoutSend.filter((scope) => scope !== "phones:write"),
        receiveOnly,
      ),
    ).toBe(false);
  });
});
