import { describe, expect, test } from "bun:test";
import { extractVerificationCode } from "./verificationCode";

describe("extractVerificationCode", () => {
  test.each([
    [
      "USAA Account Info: USAA verify code: 012130. We will NOT call you for this code. If you did not request this code, contact USAA.",
      "012130",
    ],
    ["Your ACME verification code is 482913. Valid 10 min", "482913"],
    ["123456 is your one-time PIN.", "123456"],
    ["Tu código de Uber es 4821. Expira en 5 min", "4821"],
    ["G-551203 is your Google verification code.", "551203"],
    ["Use 7781 to log in to Foo. 10 min", "7781"],
    ["<#> Your WhatsApp code: 123-456 Don't share it", "123456"],
    ["Telegram code: 51234. Do not give this code", "51234"],
    ["Use 4829 as Microsoft account security code", "4829"],
    ["Your Amazon OTP is 723811. Do not share it with anyone.", "723811"],
    ["Your Discord verification code is: 482 913", "482913"],
    ["123456 is your Instagram code. Don't share it.", "123456"],
    ["Your Apple ID Code is: 551203. Don't share it with anyone.", "551203"],
    [
      "PayPal: Your security code is: 381940. It expires in 10 minutes. Don't share this code with anyone.",
      "381940",
    ],
    ["Coinbase: 7421903 is your verification code. Don't share it.", "7421903"],
    [
      "Bank of America: Your one-time authorization code is 82615903. Call 800-432-1000 if you didn't request it.",
      "82615903",
    ],
    ["Netflix: Your sign-in code is 7781. It expires in 15 minutes.", "7781"],
    [
      "Your Uber code: 1234. Never share this code. Reply STOP ALL to 89203 to unsubscribe.",
      "1234",
    ],
    ["Your code is 123456.\n\n@example.com #123456", "123456"],
    ["Your verification code is:\n\n004417", "004417"],
    ["Your Steam login code: F4K2P", "F4K2P"],
    ["Dein Bestätigungscode für TikTok lautet 384112.", "384112"],
    ["Votre code de vérification est 482913", "482913"],
    ["Ваш код подтверждения: 5521", "5521"],
    ["【Alipay】您的验证码是739201，请勿泄露", "739201"],
    ["認証コード：482913", "482913"],
    ["Your verification code is 1987", "1987"],
    ["Your code is 482913. Login attempt from 94103", "482913"],
    [
      "Your card ending in 4821 was used. Not you? Your security code to lock it is 552901",
      "552901",
    ],
  ])("finds the code in %j", (text, code) => {
    expect(extractVerificationCode(text)).toBe(code);
  });

  test.each([
    ["482913", "482913"],
    ["Foo: 902114", "902114"],
    ["[Acme] 482913", "482913"],
    ["Acme Bank: 4821.", "4821"],
    ["G-551203", "551203"],
  ])(
    "takes a code sent on its own or after a sender label: %j",
    (text, code) => {
      expect(extractVerificationCode(text)).toBe(code);
    },
  );

  test.each([
    "Your booking for Dec 12 2026 at Hotel Lux is confirmed. Ref BK-77812.",
    "Your booking for 2026 is confirmed.",
    "Your order 4821 has shipped and arrives Monday",
    "Meet me at gate 12 at noon",
    "Hi",
    "",
    "Your Marriott reservation is confirmed for Dec 12 2026. Confirmation number 83920471.",
    "Your Delta flight DL 1234 to ATL departs at 6:15 PM from gate B12. Confirmation: HXK7QP.",
    "Your Uber is arriving now. Look for a white Toyota Camry, plate 7ABC123.",
    "Amazon: Your package with 3 items was delivered. Track at https://amzn.to/3xYz12",
    "Your Amazon order #112-4455667-8899001 has shipped.",
    "USPS: Your item was delivered in or at the mailbox at 2:45 pm on November 28, 2026 in BROOKLYN, NY 11201.",
    "Chase: A $1,250.00 debit card purchase at AMAZON on 11/28 exceeded your alert limit.",
    "Your Verizon bill of $85.20 is due 12/05. Pay at vz.to/paybill",
    "Your 2026 Netflix subscription renews on 12/01 for $15.49",
    "Reminder: your dentist appointment is on Tue 12/02 at 1430. Reply C to confirm or call 555-0134",
    "Hi, it's Dana. Can you call me back at 415-555-0199?",
    "Your PIN was changed successfully. If this wasn't you, call 1-800-555-0100.",
    "Login alert: new sign-in to your account from 203.0.113.42 on 11/29 at 14:02",
    "Google: Someone signed in to your account from a new device in 94103 San Francisco",
    "Use code SAVE20 for 20% off your next order",
    "Your promo code 4821 gives you a free ride",
    "Confirm your account at https://x.example/confirm?code=123456",
  ])("finds no code in %j", (text) => {
    expect(extractVerificationCode(text)).toBeUndefined();
  });

  test("returns nothing when two codes are equally plausible", () => {
    expect(extractVerificationCode("Your code is 123456 or 654321")).toBe(
      undefined,
    );
    expect(extractVerificationCode("Verify\nUse 123456 or 654321")).toBe(
      undefined,
    );
  });

  test("breaks a tie with the provider's code only when the text has it", () => {
    expect(
      extractVerificationCode("Your code is 123456 or 654321", "654321"),
    ).toBe("654321");
    expect(
      extractVerificationCode("Your code is 123456 or 654321", "999999"),
    ).toBeUndefined();
    expect(
      extractVerificationCode(
        "USAA verify code: 012130. contact USAA",
        "ontact",
      ),
    ).toBe("012130");
    expect(
      extractVerificationCode("Your booking for 2026 is confirmed.", "2026"),
    ).toBeUndefined();
  });

  test("reads only the start of a very long text", () => {
    expect(
      extractVerificationCode(`Your code is 482913 ${"a-".repeat(500_000)}`),
    ).toBe("482913");
    expect(
      extractVerificationCode(`${"a-".repeat(500_000)} Your code is 482913`),
    ).toBeUndefined();
  });
});
