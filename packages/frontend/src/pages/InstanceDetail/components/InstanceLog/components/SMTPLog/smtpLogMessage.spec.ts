import { describe, expect, test } from "vitest";
import { parseSmtpLogPreview, splitSmtpLog } from "./smtpLogMessage";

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
});
