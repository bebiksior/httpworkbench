const encoder = new TextEncoder();
const maxEncodedWordBytes = 45;
const maxHeaderLineBytes = 998;
const maxParameterSectionLength = 60;
const maxQuotedFilenameLength = 200;

const byteLength = (value: string) => encoder.encode(value).length;

const isAscii = (value: string) => /^[\x20-\x7e]*$/.test(value);

const singleLine = (value: string) =>
  value
    .toWellFormed()
    .replace(/\0/g, "")
    .replace(/[\r\n]+/g, " ");

const encodedWords = (line: string) => {
  const words: string[] = [];
  let chunk = "";
  for (const character of line) {
    if (encoder.encode(chunk + character).length > maxEncodedWordBytes) {
      words.push(chunk);
      chunk = "";
    }
    chunk += character;
  }
  if (chunk !== "") {
    words.push(chunk);
  }
  return words
    .map((word) => `=?UTF-8?B?${Buffer.from(word).toString("base64")}?=`)
    .join("\r\n ");
};

const foldHeader = (name: string, value: string): string => {
  const lines: string[] = [];
  let line = `${name}:`;
  for (const word of value.split(" ")) {
    if (
      line !== "" &&
      line !== `${name}:` &&
      byteLength(`${line} ${word}`) > maxHeaderLineBytes
    ) {
      lines.push(line);
      line = "";
    }
    line += ` ${word}`;
  }
  lines.push(line);
  return lines.join("\r\n");
};

const header = (name: string, value: string) =>
  foldHeader(name, singleLine(value));

const fitsUnfolded = (name: string, value: string) =>
  value
    .split(" ")
    .every((word) => byteLength(`${name}: ${word}`) <= maxHeaderLineBytes);

const subjectHeader = (subject: string) => {
  const line = singleLine(subject);
  return isAscii(line) && fitsUnfolded("Subject", line)
    ? foldHeader("Subject", line)
    : `Subject: ${encodedWords(line)}`;
};

const fittingTokens = (name: string, value: string) => {
  const prefixBytes = byteLength(`${name}: `);
  const tokens = singleLine(value)
    .split(/\s+/)
    .filter(
      (token, index) =>
        token !== "" &&
        byteLength(token) + (index === 0 ? prefixBytes : 1) <=
          maxHeaderLineBytes,
    );
  return tokens.length === 0 ? undefined : tokens.join(" ");
};

const wrapBase64 = (value: string) =>
  (value.match(/.{1,76}/g) ?? []).join("\r\n");

const encodeBody = (value: string) =>
  wrapBase64(
    Buffer.from(value.replace(/\r\n|\r|\n/g, "\r\n")).toString("base64"),
  );

const textPart = (contentType: string, body: string) =>
  [
    `Content-Type: ${contentType}; charset=utf-8`,
    "Content-Transfer-Encoding: base64",
    "",
    encodeBody(body),
  ].join("\r\n");

const quoted = (value: string) =>
  `"${singleLine(value).replace(/[\\"]/g, "\\$&")}"`;

const extendedValue = (value: string) =>
  `UTF-8''${encodeURIComponent(singleLine(value)).replace(
    /['()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  )}`;

// RFC 2231 continuations keep a long parameter under the line limit; a split
// never lands inside a %XX escape.
const extendedParameter = (key: string, value: string) => {
  const encoded = extendedValue(value);
  if (encoded.length <= maxParameterSectionLength) {
    return `${key}*=${encoded}`;
  }
  const sections =
    encoded.match(
      new RegExp(
        `(?:%[0-9A-F]{2}|[^%]){1,${maxParameterSectionLength / 3}}`,
        "g",
      ),
    ) ?? [];
  return sections
    .map((section, index) => `${key}*${index}*=${section}`)
    .join("; ");
};

const filenameParameters = (filename: string) => {
  const line = singleLine(filename);
  return isAscii(line) && line.length <= maxQuotedFilenameLength
    ? {
        name: `name=${quoted(line)}`,
        filename: `filename=${quoted(line)}`,
      }
    : {
        name: `name="${encodedWords(line).replace(/\r\n /g, " ")}"`,
        filename: extendedParameter("filename", line),
      };
};

type ComposeAttachment = {
  filename: string;
  contentType?: string;
  content: string;
};

const attachmentPart = (attachment: ComposeAttachment) => {
  const { name, filename } = filenameParameters(attachment.filename);
  return [
    header(
      "Content-Type",
      `${attachment.contentType ?? "application/octet-stream"}; ${name}`,
    ),
    header("Content-Disposition", `attachment; ${filename}`),
    "Content-Transfer-Encoding: base64",
    "",
    wrapBase64(attachment.content),
  ].join("\r\n");
};

const multipart = (subtype: string, parts: string[]) => {
  const boundary = `hwb-${crypto.randomUUID()}`;
  return [
    `Content-Type: multipart/${subtype}; boundary="${boundary}"`,
    "",
    ...parts.flatMap((part) => [`--${boundary}`, part]),
    `--${boundary}--`,
    "",
  ].join("\r\n");
};

export type ComposeInput = {
  from: string;
  to: string[];
  subject: string;
  text: string;
  html?: string;
  attachments?: ComposeAttachment[];
  messageId: string;
  date: Date;
  inReplyTo?: string;
  references?: string;
};

export const composeMessage = (input: ComposeInput): string => {
  const inReplyTo =
    input.inReplyTo === undefined
      ? undefined
      : fittingTokens("In-Reply-To", input.inReplyTo);
  const references =
    input.references === undefined
      ? undefined
      : fittingTokens("References", input.references);
  const headers = [
    header("From", input.from),
    `To: ${input.to.map(singleLine).join(",\r\n ")}`,
    subjectHeader(input.subject),
    `Date: ${input.date.toUTCString().replace("GMT", "+0000")}`,
    header("Message-ID", input.messageId),
    ...(inReplyTo === undefined ? [] : [header("In-Reply-To", inReplyTo)]),
    ...(references === undefined ? [] : [header("References", references)]),
    "MIME-Version: 1.0",
  ];

  const body =
    input.html === undefined
      ? textPart("text/plain", input.text)
      : multipart("alternative", [
          textPart("text/plain", input.text),
          textPart("text/html", input.html),
        ]);
  const attachments = input.attachments ?? [];
  const content =
    attachments.length === 0
      ? body
      : multipart("mixed", [body, ...attachments.map(attachmentPart)]);
  return [...headers, content].join("\r\n");
};
