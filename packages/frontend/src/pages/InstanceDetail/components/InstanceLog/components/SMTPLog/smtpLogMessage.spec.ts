import { describe, expect, test } from "vitest";
import {
  inlineCidImages,
  isByteStringLog,
  parseSmtpLogPreview,
  splitSmtpLog,
} from "./smtpLogMessage";

const envelope = [
  "CLIENT: 198.51.100.10",
  "EHLO: mailer.test",
  "MAIL FROM: <a@example.test>",
  "RCPT TO: <b@abc.instances.example.test>",
  "SIZE: 100 bytes",
  "ZONE: instances.example.test",
].join("\n");

describe("splitSmtpLog", () => {
  test("splits the envelope from the message", () => {
    expect(splitSmtpLog(`${envelope}\n\nSubject: hi\r\n\r\nbody`)).toEqual({
      envelope: `${envelope}\n\n`,
      message: "Subject: hi\r\n\r\nbody",
    });
  });

  test("treats the whole value as the message without an envelope", () => {
    expect(splitSmtpLog("body")).toEqual({ envelope: "", message: "body" });
  });
});

describe("parseSmtpLogPreview", () => {
  test("extracts the HTML part of a multipart message", async () => {
    const message = [
      "Subject: hi",
      'Content-Type: multipart/alternative; boundary="b"',
      "",
      "--b",
      "Content-Type: text/plain",
      "",
      "plain body",
      "--b",
      "Content-Type: text/html",
      "Content-Transfer-Encoding: quoted-printable",
      "",
      '<p class=3D"x">html body</p>',
      "--b--",
      "",
    ].join("\r\n");

    const preview = await parseSmtpLogPreview(`${envelope}\n\n${message}`);

    expect(preview.html).toContain('<p class="x">html body</p>');
    expect(preview.text).toContain("plain body");
  });

  test("leaves html undefined for plain text messages", async () => {
    const preview = await parseSmtpLogPreview(
      `${envelope}\n\nSubject: hi\r\n\r\njust text\r\n`,
    );

    expect(preview.html).toBeUndefined();
    expect(preview.text).toContain("just text");
  });

  test("extracts the sender, recipients, subject and attachments", async () => {
    const message = [
      'From: "Alice Example" <alice@example.test>',
      "To: b@abc.instances.example.test, c@abc.instances.example.test",
      "Subject: =?UTF-8?Q?Invoice_=C3=A9t=C3=A9?=",
      'Content-Type: multipart/mixed; boundary="b"',
      "",
      "--b",
      "Content-Type: text/plain",
      "",
      "see attached",
      "--b",
      "Content-Type: application/pdf",
      'Content-Disposition: attachment; filename="invoice.pdf"',
      "Content-Transfer-Encoding: base64",
      "",
      "aGVsbG8gd29ybGQ=",
      "--b--",
      "",
    ].join("\r\n");

    const preview = await parseSmtpLogPreview(`${envelope}\n\n${message}`);

    expect(preview).toMatchObject({
      from: { name: "Alice Example", address: "alice@example.test" },
      to: ["b@abc.instances.example.test", "c@abc.instances.example.test"],
      subject: "Invoice été",
      attachments: [
        { filename: "invoice.pdf", mimeType: "application/pdf", sizeBytes: 11 },
      ],
    });
  });

  test("falls back to the envelope without From and To headers", async () => {
    const preview = await parseSmtpLogPreview(`${envelope}\n\nprobe\r\n`);

    expect(preview).toMatchObject({
      from: { name: "", address: "a@example.test" },
      to: ["b@abc.instances.example.test"],
      subject: undefined,
      attachments: [],
    });
  });

  test("falls back to every envelope recipient", async () => {
    const preview = await parseSmtpLogPreview(
      `${envelope.replace(
        "RCPT TO: <b@abc.instances.example.test>",
        "RCPT TO: <b@abc.instances.example.test>\nRCPT TO: <c@x.abc.instances.example.test>",
      )}\n\nprobe\r\n`,
    );

    expect(preview.to).toEqual([
      "b@abc.instances.example.test",
      "c@x.abc.instances.example.test",
    ]);
  });

  test("reconstructs original bytes for latin1-encoded 8BITMIME logs", async () => {
    const latin1Envelope = `${envelope}\nENCODING: latin1`;
    const latin1Message = [
      "Subject: caf\u00e9",
      'Content-Type: text/plain; charset="iso-8859-1"',
      "Content-Transfer-Encoding: 8bit",
      "",
      "Enjoy caf\u00e9\r\n",
    ].join("\r\n");

    const preview = await parseSmtpLogPreview(
      `${latin1Envelope}\n\n${latin1Message}`,
    );

    expect(preview.text).toContain("Enjoy café");
    expect(preview.text).not.toContain("Ã©");
  });
});

describe("isByteStringLog", () => {
  test("detects the latin1 envelope marker", () => {
    expect(isByteStringLog("CLIENT: x\nENCODING: latin1\n\n")).toBe(true);
    expect(isByteStringLog("CLIENT: x\n\n")).toBe(false);
  });
});

describe("inlineCidImages", () => {
  const image = (
    contentId: string | undefined,
    mimeType: string,
    bytes: number[],
  ) => ({ contentId, mimeType, content: new Uint8Array(bytes).buffer });

  test("replaces cid references with data URLs of matching images", () => {
    expect(
      inlineCidImages(
        "<img src=\"cid:Logo%40Mail\"><img src='cid:logo@mail'>",
        [image("<logo@mail>", "image/PNG", [1, 2, 3])],
      ),
    ).toBe(
      "<img src=\"data:image/png;base64,AQID\"><img src='data:image/png;base64,AQID'>",
    );
  });

  test("leaves unknown ids, SVG images, prose text, and non-image parts untouched", () => {
    const html = '<img src="cid:doc"><img src="cid:missing">';
    expect(inlineCidImages(html, [image("doc", "text/html", [60])])).toBe(html);
    expect(
      inlineCidImages('<img src="cid:svg">', [
        image("svg", "image/svg+xml", [60, 115, 118, 103, 62]),
      ]),
    ).toBe('<img src="cid:svg">');
    expect(
      inlineCidImages('<p>See cid:logo@mail</p><img src="cid:logo@mail">', [
        image("<logo@mail>", "image/png", [1, 2, 3]),
      ]),
    ).toBe('<p>See cid:logo@mail</p><img src="data:image/png;base64,AQID">');
    expect(
      inlineCidImages(
        '<div style="background:url(cid:logo@mail)"></div><img srcset="cid:logo@mail 1x">',
        [image("<logo@mail>", "image/png", [1, 2, 3])],
      ),
    ).toBe(
      '<div style="background:url(data:image/png;base64,AQID)"></div><img srcset="data:image/png;base64,AQID 1x">',
    );
    expect(
      inlineCidImages('<img src="cid:x">', [
        image("x", 'image/png" onerror="alert(1)', [1]),
      ]),
    ).toBe('<img src="cid:x">');
  });

  test("stops inlining once the size cap is reached", () => {
    const large = new Array(3 * 1024 * 1024).fill(0);
    const result = inlineCidImages('<img src="cid:a"><img src="cid:b">', [
      image("a", "image/png", large),
      image("b", "image/png", large),
    ]);
    expect(result.startsWith('<img src="data:image/png;base64,')).toBe(true);
    expect(result.endsWith('<img src="cid:b">')).toBe(true);
  });

  test("inlines cid images when parsing a message", async () => {
    const message = [
      'Content-Type: multipart/related; boundary="r"',
      "",
      "--r",
      "Content-Type: text/html",
      "",
      '<img src="cid:pixel@test">',
      "--r",
      "Content-Type: image/gif",
      "Content-ID: <pixel@test>",
      "Content-Transfer-Encoding: base64",
      "",
      "R0lG",
      "--r--",
      "",
    ].join("\r\n");

    const preview = await parseSmtpLogPreview(`${envelope}\n\n${message}`);

    expect(preview.html).toContain('src="data:image/gif;base64,R0lG"');
  });
});
