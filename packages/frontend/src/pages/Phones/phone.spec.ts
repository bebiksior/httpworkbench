import { describe, expect, it } from "vitest";
import { formatPhoneNumber, formatWakeWindow, smsCode } from "./phone";

describe("formatPhoneNumber", () => {
  it("formats US numbers and leaves others alone", () => {
    expect(formatPhoneNumber("+13305550100")).toBe("+1 (330) 555-0100");
    expect(formatPhoneNumber("+447700900123")).toBe("+447700900123");
  });
});

describe("formatWakeWindow", () => {
  it("shows a scheduled window before and during its active time", () => {
    const start = new Date(2026, 10, 27, 10, 0).getTime();
    const end = new Date(2026, 10, 27, 10, 30).getTime();
    const wake = {
      scheduled: true,
      usageWindowStart: start,
      usageWindowEnd: end,
    };
    expect(formatWakeWindow(wake, start - 1)).toBe("Awake 10:00–10:30");
    expect(formatWakeWindow(wake, start)).toBe("Awake until 10:30");
    expect(formatWakeWindow(wake, end)).toBeUndefined();
    expect(
      formatWakeWindow({ ...wake, scheduled: false }, start),
    ).toBeUndefined();
  });
});

describe("smsCode", () => {
  const sms = (text: string, parsedCode?: string) => ({
    id: "s",
    to: "+13305550100",
    timestamp: 0,
    text,
    parsedCode,
  });

  it("offers codes from verification texts", () => {
    expect(
      smsCode(
        sms("Your ACME verification code is 482913. Valid 10 min", "482913"),
      ),
    ).toBe("482913");
    expect(smsCode(sms("123456 is your one-time PIN.", "123456"))).toBe(
      "123456",
    );
    expect(
      smsCode(sms("Tu código de Uber es 4821. Expira en 5 min", "4821")),
    ).toBe("4821");
    expect(
      smsCode(sms("G-551203 is your Google verification code.", "551203")),
    ).toBe("551203");
    expect(smsCode(sms("Use 7781 to log in to Foo. 10 min", "7781"))).toBe(
      "7781",
    );
    expect(smsCode(sms("Foo: 902114", "902114"))).toBe("902114");
    expect(smsCode(sms("482913", "482913"))).toBe("482913");
    expect(smsCode(sms("[Acme] 482913", "482913"))).toBe("482913");
    expect(smsCode(sms("Acme Bank: 4821.", "4821"))).toBe("4821");
    expect(smsCode(sms("G-551203", "551203"))).toBe("551203");
    expect(
      smsCode(sms("<#> Your WhatsApp code: 123-456 Don't share it", "123456")),
    ).toBe("123456");
    expect(
      smsCode(sms("Telegram code: 51234. Do not give this code", "51234")),
    ).toBe("51234");
  });

  it("drops numbers picked out of other texts", () => {
    expect(
      smsCode(
        sms(
          "Your booking for Dec 12 2026 at Hotel Lux is confirmed. Ref BK-77812.",
          "2026",
        ),
      ),
    ).toBeUndefined();
    expect(
      smsCode(sms("Your booking for 2026 is confirmed.", "2026")),
    ).toBeUndefined();
    expect(
      smsCode(sms("Your order 4821 has shipped and arrives Monday", "4821")),
    ).toBeUndefined();
    expect(smsCode(sms("Meet me at gate 12 at noon", "12"))).toBeUndefined();
    expect(smsCode(sms("Hi", undefined))).toBeUndefined();
  });
});
