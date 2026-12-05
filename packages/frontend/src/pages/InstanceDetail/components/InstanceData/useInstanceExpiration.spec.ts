import type { Instance } from "shared";
import { effectScope, ref } from "vue";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { useInstanceExpiration } from "./useInstanceExpiration";

const makeInstance = (expiresAt?: number): Instance => ({
  id: "instance-1",
  ownerId: "owner-1",
  createdAt: 1,
  expiresAt,
  webhookIds: [],
  public: false,
  locked: false,
  routes: [],
  raw: "HTTP/1.1 200 OK\r\n\r\n",
});

const HOUR = 60 * 60 * 1000;

describe("useInstanceExpiration", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 1, 12));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const setup = (expiresAt?: number) => {
    const scope = effectScope();
    const expiration = scope.run(() =>
      useInstanceExpiration(ref(makeInstance(expiresAt))),
    );
    if (expiration === undefined) throw new Error("not created");
    return { expiration, scope };
  };

  test("describes an upcoming expiration", () => {
    const { expiration, scope } = setup(Date.now() + 2 * HOUR);
    expect(expiration.showExpirationNotice.value).toBe(true);
    expect(expiration.expirationText.value).toBe("Expires in 2 hours");
    expect(expiration.expirationExact.value).toBe("Jan 1, 2026 2:00 PM");
    scope.stop();
  });

  test("describes a past expiration", () => {
    const { expiration, scope } = setup(Date.now() - 2 * HOUR);
    expect(expiration.expirationText.value).toBe("Expired 2 hours ago");
    scope.stop();
  });

  test("shows nothing for instances that never expire", () => {
    const { expiration, scope } = setup();
    expect(expiration.showExpirationNotice.value).toBe(false);
    expect(expiration.expirationText.value).toBeUndefined();
    expect(expiration.expirationExact.value).toBeUndefined();
    scope.stop();
  });
});
