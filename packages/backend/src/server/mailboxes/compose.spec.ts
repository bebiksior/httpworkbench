import { describe, expect, test } from "bun:test";
import { composeMessage } from "./compose";
import {
  buildPreview,
  extractCode,
  extractEmailCode,
  htmlToText,
  extractLinks,
  inlineImages,
  parseEmail,
  summarizeEmail,
} from "./parse";

describe("composeMessage", () => {
  test("keeps ASCII subjects plain while stripping line breaks, and encodes non-ASCII as UTF-8 encoded words", () => {
    const asciiRaw = composeMessage({
      from: "inbox@abc.instances.example.com",
      to: ["a@example.org"],
      subject: "Hello\r\nBcc: x@y.z",
      text: "body",
      messageId: "<ascii@abc.instances.example.com>",
      date: new Date("2026-01-01T00:00:00Z"),
    });
    expect(asciiRaw).toContain("\r\nSubject: Hello Bcc: x@y.z\r\n");

    const unicodeRaw = composeMessage({
      from: "inbox@abc.instances.example.com",
      to: ["a@example.org"],
      subject: "Zażółć",
      text: "body",
      messageId: "<unicode@abc.instances.example.com>",
      date: new Date("2026-01-01T00:00:00Z"),
    });
    expect(unicodeRaw).toMatch(/\r\nSubject: =\?UTF-8\?B\?/);
  });

  test("round-trips through the parser", async () => {
    const raw = composeMessage({
      from: "inbox@abc.instances.example.com",
      to: ["a@example.org", "b@example.org"],
      subject: "Password reset — ✓",
      text: "Visit https://example.org/reset?token=1\n.line",
      html: '<p>Visit <a href="https://example.org/reset?token=1&amp;x=2">here</a></p>',
      messageId: "<id@abc.instances.example.com>",
      date: new Date("2026-01-01T00:00:00Z"),
      inReplyTo: "<orig@example.org>\r\nBcc: evil@x.y",
    });

    const email = await parseEmail(raw);
    expect(email.subject).toBe("Password reset — ✓");
    expect(email.text).toBe("Visit https://example.org/reset?token=1\n.line");
    expect(email.html).toContain("<a href=");
    expect(email.inReplyTo).toBe("<orig@example.org> Bcc: evil@x.y");
    expect(email.headers.some(({ key }) => key === "bcc")).toBe(false);
    expect(summarizeEmail(email)).toMatchObject({
      from: { address: "inbox@abc.instances.example.com" },
      to: ["a@example.org", "b@example.org"],
      attachmentCount: 0,
    });
    expect(extractLinks(email)).toEqual([
      "https://example.org/reset?token=1",
      "https://example.org/reset?token=1&x=2",
    ]);
  });
});

describe("composeMessage recipients", () => {
  test("folds many long recipients under the header line limit", async () => {
    const to = Array.from(
      { length: 10 },
      (_, index) => `${"a".repeat(60)}${index}@${"b".repeat(60)}.example.org`,
    );
    const raw = composeMessage({
      from: "inbox@abc.instances.example.com",
      to,
      subject: "x",
      text: "x",
      messageId: "<id@abc.instances.example.com>",
      date: new Date(0),
    });

    expect(raw.split("\r\n").every((line) => line.length <= 998)).toBe(true);
    expect(summarizeEmail(await parseEmail(raw)).to).toEqual(to);
  });
});

describe("composeMessage attachments", () => {
  test("round-trips filenames and content", async () => {
    const raw = composeMessage({
      from: "inbox@abc.instances.example.com",
      to: ["a@example.org"],
      subject: "Files",
      text: "See attached",
      html: "<p>See attached</p>",
      attachments: [
        {
          filename: 'a "b"\\c.txt',
          contentType: "text/plain",
          content: Buffer.from("hello").toString("base64"),
        },
        {
          filename: "zażółć (1)'.bin\r\nX-Injected: 1",
          content: Buffer.alloc(200, 1).toString("base64"),
        },
      ],
      messageId: "<id@abc.instances.example.com>",
      date: new Date("2026-01-01T00:00:00Z"),
    });

    const email = await parseEmail(raw);
    expect(email.text).toBe("See attached");
    expect(email.html).toBe("<p>See attached</p>");
    expect(email.headers.some(({ key }) => key === "x-injected")).toBe(false);
    expect(
      email.attachments.map(({ filename, mimeType, content }) => ({
        filename,
        mimeType,
        size: (content as ArrayBuffer).byteLength,
      })),
    ).toEqual([
      { filename: 'a "b"\\c.txt', mimeType: "text/plain", size: 5 },
      {
        filename: "zażółć (1)'.bin X-Injected: 1",
        mimeType: "application/octet-stream",
        size: 200,
      },
    ]);
  });
});

describe("composeMessage header limits", () => {
  const compose = (overrides: Partial<Parameters<typeof composeMessage>[0]>) =>
    composeMessage({
      from: "inbox@abc.instances.example.com",
      to: ["a@example.org"],
      subject: "x",
      text: "x",
      messageId: "<id@abc.instances.example.com>",
      date: new Date(0),
      ...overrides,
    });
  const linesFit = (raw: string) =>
    raw.split("\r\n").every((line) => Buffer.byteLength(line, "utf8") <= 998);

  test("folds a long ASCII subject at whitespace", async () => {
    const subject = Array.from({ length: 140 }, (_, index) => `word${index}`)
      .join(" ")
      .slice(0, 998);
    const raw = compose({ subject });

    expect(linesFit(raw)).toBe(true);
    expect((await parseEmail(raw)).subject).toBe(subject);
  });

  test("encodes a long ASCII subject without whitespace", async () => {
    const subject = "s".repeat(998);
    const raw = compose({ subject });

    expect(linesFit(raw)).toBe(true);
    expect((await parseEmail(raw)).subject).toBe(subject);
  });

  test("folds a long ASCII subject with trailing spaces under 998 bytes", () => {
    const subject = `${"a".repeat(980)}${" ".repeat(18)}`;
    const raw = compose({ subject });

    expect(linesFit(raw)).toBe(true);
  });

  test("omits overlong In-Reply-To and References tokens instead of exceeding 998 bytes", async () => {
    const tooLong = `<${"x".repeat(1000)}@example.org>`;
    const raw = compose({
      inReplyTo: tooLong,
      references: `${tooLong} <ok@example.org>`,
    });
    const email = await parseEmail(raw);

    expect(linesFit(raw)).toBe(true);
    expect(email.inReplyTo).toBeUndefined();
    expect(email.references).toBe("<ok@example.org>");
  });

  test("folds long References", async () => {
    const references = Array.from(
      { length: 60 },
      (_, index) => `<${"r".repeat(30)}${index}@example.org>`,
    ).join(" ");
    const raw = compose({ inReplyTo: "<orig@example.org>", references });

    expect(linesFit(raw)).toBe(true);
    expect((await parseEmail(raw)).references).toBe(references);
  });

  test.each([
    ["ASCII", `${"f".repeat(251)}.txt`],
    ["non-ASCII", `${"ż".repeat(251)}.txt`],
  ])("keeps a long %s filename under the line limit", async (_, filename) => {
    const raw = compose({
      attachments: [
        { filename, content: Buffer.from("hi").toString("base64") },
      ],
    });

    expect(linesFit(raw)).toBe(true);
    expect((await parseEmail(raw)).attachments[0]?.filename).toBe(filename);
  });

  test("turns lone carriage returns in the body into line breaks", async () => {
    const raw = compose({ text: "one\rtwo\r\nthree\nfour" });

    expect((await parseEmail(raw)).text).toBe("one\ntwo\nthree\nfour");
  });

  test("replaces unpaired surrogates instead of throwing", async () => {
    const filename = "bad\uD800name\uDC00.txt";
    const raw = compose({
      subject: "s\uD800",
      attachments: [{ filename, content: "" }],
    });
    const email = await parseEmail(raw);

    expect(email.subject).toBe("s\uFFFD");
    expect(email.attachments[0]?.filename).toBe("bad\uFFFDname\uFFFD.txt");
  });

  test("keeps every header value on its own line without NUL bytes", async () => {
    const raw = compose({
      from: "inbox@abc.instances.example.com\r\nBcc: a@evil.test",
      to: ["a@example.org\r\nX-To: 1"],
      subject: "a\0b",
      messageId: "<id@x>\nX-Id: 1",
      attachments: [
        {
          filename: "f.txt",
          contentType: "text/plain\r\nX-Type: 1",
          content: "",
        },
      ],
    });
    const email = await parseEmail(raw);

    expect(raw).not.toContain("\0");
    expect(email.subject).toBe("ab");
    expect(
      email.headers.filter(({ key }) =>
        ["bcc", "x-to", "x-id", "x-type"].includes(key),
      ),
    ).toEqual([]);
  });
});

describe("inlineImages", () => {
  test("replaces cid references with data URLs", async () => {
    const email = await parseEmail(
      [
        'Content-Type: multipart/related; boundary="b"',
        "",
        "--b",
        "Content-Type: text/html",
        "",
        '<img src="cid:logo@x"><img src="cid:missing%zz">',
        "--b",
        "Content-Type: image/png",
        "Content-ID: <logo@x>",
        "Content-Transfer-Encoding: base64",
        "",
        "iVBORw0K",
        "--b--",
        "",
      ].join("\r\n"),
    );

    expect(inlineImages(email)).toBe(
      '<img src="data:image/png;base64,iVBORw0K"><img src="cid:missing%zz">',
    );
  });
});

describe("inlineImages limits", () => {
  test("encodes repeated references once and caps the total size", async () => {
    const image = Buffer.alloc(1024 * 1024).toString("base64");
    const email = await parseEmail(
      [
        'Content-Type: multipart/related; boundary="b"',
        "",
        "--b",
        "Content-Type: text/html",
        "",
        '<img src="cid:a">'.repeat(20),
        "--b",
        "Content-Type: image/png",
        "Content-ID: <a>",
        "Content-Transfer-Encoding: base64",
        "",
        image,
        "--b--",
        "",
      ].join("\r\n"),
    );

    const html = inlineImages(email) ?? "";
    expect(html.length).toBeLessThan(6 * 1024 * 1024);
    expect(html).toContain('src="cid:a"');
  });
});

describe("htmlToText", () => {
  test("keeps paragraph breaks", () => {
    expect(htmlToText("<p>One</p><p>Two<br>Three &amp; four</p>")).toBe(
      "One\nTwo\nThree & four",
    );
  });
});

describe("buildPreview", () => {
  test("falls back to stripped HTML", () => {
    expect(
      buildPreview({ html: "<style>p{}</style><p>Hi&nbsp;<b>there</b></p>" }),
    ).toBe("Hi there");
  });

  test("drops invisible pre-header padding", () => {
    expect(
      buildPreview({
        text: "Your code\u00AD is ready \u200C\u00A0\u034F \u200B\u2060 \uFEFF\u200D \u200C Open the app",
      }),
    ).toBe("Your code is ready Open the app");
  });
});

describe("extractCode", () => {
  test.each([
    ["123456 is your verification code", "", "123456"],
    ["Your Acme login code is 4821", "", "4821"],
    ["Your OTP: 12345678.", "", "12345678"],
    ["Confirmation code: 123-456", "", "123456"],
    ["Verify your email", "Enter 482 913 to finish signing up.", "482913"],
    [
      "Sign in to Acme",
      "Your one-time passcode is 904512. It expires in 15 minutes. © 2026 Acme",
      "904512",
    ],
    ["Welcome", "Hi, (774411) is your security code", "774411"],
  ])("finds the code in %j / %j", (subject, preview, code) => {
    expect(extractCode(subject, preview)).toBe(code);
  });

  test.each([
    ["Your 2026 security report", ""],
    ["Order #48213377 confirmed", ""],
    ["Your order number: 48213377 is confirmed", ""],
    ["Confirm your payment of $1299.00", ""],
    ["Confirm your payment of 1299 USD", ""],
    ["Security alert: new login", "Call +1 555 123 4567 or 800-555-0199"],
    ["Security alert", "Call +48 123 456 now"],
    ["Verify your phone 5551234567", ""],
    ["Login on 28-11-2026 at 12:34 from 192.168.1.1", ""],
    ["Confirm your account", "Open https://x.example/confirm?code=123456"],
    ["Verify", "Use 123456 or 654321"],
    ["Welcome to Acme", "Invoice total 123456"],
    ["Security code", "abc123456, v1234 or 12345678901"],
    [
      "Your reservation is confirmed",
      "Confirmation number: 83920471. Check-in Dec 12.",
    ],
    ["Booking confirmed", "Hotel Lux, 2 nights. Confirmation #: 83920471"],
    [
      "Please confirm your email",
      "Click the link below. Acme Inc, 1600 Amphitheatre Parkway",
    ],
    ["Security alert", "A new sign-in on Windows from 94103 San Francisco"],
  ])("finds no code in %j / %j", (subject, preview) => {
    expect(extractCode(subject, preview)).toBeUndefined();
  });

  test("ignores a number cut off by the preview limit", () => {
    const preview = `Your code is ${"x".repeat(183)}1234`;
    expect(preview).toHaveLength(200);
    expect(extractCode("Verify your email", preview)).toBeUndefined();
  });

  test("scans past 2000 characters in email bodies while preferring OTP headers", () => {
    const padding = "Welcome to Acme. ".repeat(140);
    expect(padding.length).toBeGreaterThan(2200);
    expect(
      extractEmailCode({
        subject: "Sign in",
        text: `${padding}Your verification code is 654321.`,
      }),
    ).toBe("654321");
    expect(
      extractEmailCode({
        otp: { code: "998877", origin: "https://acme.example" },
        subject: "Sign in",
        text: `${padding}Your verification code is 654321.`,
      }),
    ).toBe("998877");
  });
});
