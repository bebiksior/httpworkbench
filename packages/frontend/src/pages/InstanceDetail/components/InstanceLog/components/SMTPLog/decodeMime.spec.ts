import { describe, expect, test } from "vitest";
import { base64Bytes, decodeBytes, decodeSmtpLog } from "./decodeMime";

const envelope = "CLIENT: 198.51.100.10\nMAIL FROM: <qp=40example.test>\n\n";

describe("decodeSmtpLog", () => {
  test("decodes quoted-printable bodies and keeps the envelope raw", () => {
    const message = [
      "Subject: hi",
      "Content-Transfer-Encoding: quoted-printable",
      "",
      "hello=20world=0D=0Aagain",
    ].join("\r\n");

    expect(decodeSmtpLog(`${envelope}${message}`)).toBe(
      `${envelope}Subject: hi\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\nhello world\r\nagain`,
    );
  });

  test("leaves bodies without a transfer encoding untouched", () => {
    const message = "Subject: hi\r\n\r\nhttps://a.test/?x=3D1\r\n";

    expect(decodeSmtpLog(`${envelope}${message}`)).toBe(
      `${envelope}${message}`,
    );
  });

  test("keeps multipart boundaries that end in = intact", () => {
    const boundary = "===============123==";
    const message = [
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
      "",
      `--${boundary}`,
      "Content-Type: text/plain",
      "Content-Transfer-Encoding: quoted-printable",
      "",
      "caf=C3=A9",
      `--${boundary}`,
      "Content-Type: text/html; charset=utf-8",
      "Content-Transfer-Encoding: base64",
      "",
      "PHA+aGk8L3A+",
      `--${boundary}--`,
      "",
    ].join("\r\n");

    expect(decodeSmtpLog(`${envelope}${message}`)).toBe(
      envelope +
        [
          `Content-Type: multipart/alternative; boundary="${boundary}"`,
          "",
          `--${boundary}`,
          "Content-Type: text/plain",
          "Content-Transfer-Encoding: quoted-printable",
          "",
          "café",
          `--${boundary}`,
          "Content-Type: text/html; charset=utf-8",
          "Content-Transfer-Encoding: base64",
          "",
          "<p>hi</p>",
          `--${boundary}--`,
          "",
        ].join("\r\n"),
    );
  });

  test("leaves binary base64 attachments encoded", () => {
    const message = [
      'Content-Type: multipart/mixed; boundary="b"',
      "",
      "--b",
      "Content-Type: image/png",
      "Content-Transfer-Encoding: base64",
      "",
      "iVBORw0KGgo=",
      "--b--",
    ].join("\r\n");

    expect(decodeSmtpLog(`${envelope}${message}`)).toBe(
      `${envelope}${message}`,
    );
  });

  test("decodes encoded-word headers", () => {
    const message =
      "Subject: =?utf-8?B?Q2Fmw6k=?= =?ISO-8859-1?Q?_na=EFve?=\r\n\r\nbody";

    expect(decodeSmtpLog(`${envelope}${message}`)).toBe(
      `${envelope}Subject: Café naïve\r\n\r\nbody`,
    );
  });

  test("decodes bodies in their declared charset", () => {
    const message = [
      'Content-Type: text/plain; charset="iso-8859-1"',
      "Content-Transfer-Encoding: quoted-printable",
      "",
      "na=EFve",
    ].join("\r\n");

    expect(decodeSmtpLog(`${envelope}${message}`)).toContain("\r\n\r\nnaïve");
  });

  test("decodes latin1-stored logs from their original bytes", () => {
    const latin1Envelope = `CLIENT: 198.51.100.10\nENCODING: latin1\n\n`;
    const message = [
      "Subject: caf\u00c3\u00a9",
      'Content-Type: multipart/alternative; boundary="b"',
      "",
      "--b",
      'Content-Type: text/plain; charset="iso-8859-1"',
      "Content-Transfer-Encoding: 8bit",
      "",
      "caf\u00e9",
      "--b",
      'Content-Type: text/plain; charset="iso-8859-1"',
      "Content-Transfer-Encoding: quoted-printable",
      "",
      "na\u00efve=21",
      "--b",
      'Content-Type: text/plain; charset="utf-8"',
      "Content-Transfer-Encoding: 8bit",
      "",
      "\u00e2\u0098\u0083",
      "--b--",
    ].join("\r\n");

    expect(decodeSmtpLog(`${latin1Envelope}${message}`)).toBe(
      latin1Envelope +
        [
          "Subject: café",
          'Content-Type: multipart/alternative; boundary="b"',
          "",
          "--b",
          'Content-Type: text/plain; charset="iso-8859-1"',
          "Content-Transfer-Encoding: 8bit",
          "",
          "café",
          "--b",
          'Content-Type: text/plain; charset="iso-8859-1"',
          "Content-Transfer-Encoding: quoted-printable",
          "",
          "naïve!",
          "--b",
          'Content-Type: text/plain; charset="utf-8"',
          "Content-Transfer-Encoding: 8bit",
          "",
          "\u2603",
          "--b--",
        ].join("\r\n"),
    );
  });

  test("decodes truncated base64 text as far as it goes", () => {
    const message = [
      "Content-Type: text/plain",
      "Content-Transfer-Encoding: base64",
      "",
      "aGVsbG8gd29ybGQ",
    ].join("\r\n");

    expect(decodeSmtpLog(`${envelope}${message}`)).toContain(
      "\r\n\r\nhello world",
    );
  });
});

describe("base64Bytes", () => {
  test("ignores whitespace, stray characters and missing padding", () => {
    const decode = (value: string) =>
      new TextDecoder().decode(base64Bytes(value));
    expect(decode("aGVs\r\nbG8=")).toBe("hello");
    expect(decode("aGVsbG8")).toBe("hello");
    expect(decode("aGV*sbG8h")).toBe("hello!");
    expect(decode("aGVsbG8hX")).toBe("hello!");
  });

  test("returns nothing for empty input", () => {
    expect(base64Bytes("==")).toBeUndefined();
  });
});

describe("decodeBytes", () => {
  test("uses the declared charset", () => {
    expect(decodeBytes(new Uint8Array([0xe9]), "iso-8859-1")).toBe("é");
  });

  test("detects UTF-8 and falls back to windows-1252 without a charset", () => {
    expect(decodeBytes(new Uint8Array([0xc3, 0xa9]))).toBe("é");
    expect(decodeBytes(new Uint8Array([0xe9, 0x80]))).toBe("é€");
    expect(decodeBytes(new Uint8Array([0xe9]), "not-a-charset")).toBe("é");
  });
});
