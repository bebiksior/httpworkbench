import { describe, expect, test } from "bun:test";
import { createFixedWindowRateLimiter } from "./fixedWindow";

describe("createFixedWindowRateLimiter", () => {
  test("allows up to maxRequests then blocks within the window", () => {
    const limiter = createFixedWindowRateLimiter({
      maxRequests: 3,
      windowMs: 1000,
    });
    expect(limiter.check("k", 0)).toBe(true);
    expect(limiter.check("k", 100)).toBe(true);
    expect(limiter.check("k", 200)).toBe(true);
    expect(limiter.check("k", 300)).toBe(false);
  });

  test("resets once the window has elapsed", () => {
    const limiter = createFixedWindowRateLimiter({
      maxRequests: 1,
      windowMs: 1000,
    });
    expect(limiter.check("k", 0)).toBe(true);
    expect(limiter.check("k", 500)).toBe(false);
    expect(limiter.check("k", 1000)).toBe(true);
  });

  test("reports the time left until the window resets", () => {
    const limiter = createFixedWindowRateLimiter({
      maxRequests: 1,
      windowMs: 1000,
    });
    expect(limiter.retryAfterMs("k", 0)).toBe(0);
    limiter.check("k", 100);
    expect(limiter.retryAfterMs("k", 400)).toBe(700);
    expect(limiter.retryAfterMs("k", 2000)).toBe(0);
  });

  test("tracks each key independently", () => {
    const limiter = createFixedWindowRateLimiter({
      maxRequests: 1,
      windowMs: 1000,
    });
    expect(limiter.check("a", 0)).toBe(true);
    expect(limiter.check("b", 0)).toBe(true);
    expect(limiter.check("a", 0)).toBe(false);
    expect(limiter.check("b", 0)).toBe(false);
  });
});
