import { describe, expect, test } from "vitest";
import {
  getResponseBodySyntaxSource,
  detectContentTypeFromFileName,
  extractHttpBody,
  formatStaticHttpResponse,
  normalizeLineEndings,
  splitHttpResponse,
} from "./httpResponse";

describe("detectContentTypeFromFileName", () => {
  test.each([
    ["index.html", "text/html"],
    ["index.htm", "text/html"],
    ["data.json", "application/json"],
    ["feed.xml", "application/xml"],
    ["notes.txt", "text/plain"],
    ["styles.css", "text/css"],
    ["app.js", "application/javascript"],
    ["logo.svg", "image/svg+xml"],
    ["UPPER.HTML", "text/html"],
  ])("maps %s to %s", (fileName, contentType) => {
    expect(detectContentTypeFromFileName(fileName)).toBe(contentType);
  });

  test("falls back to text/plain for unknown extensions", () => {
    expect(detectContentTypeFromFileName("archive.bin")).toBe("text/plain");
  });

  test("falls back to text/plain when the file has no extension", () => {
    expect(detectContentTypeFromFileName("README")).toBe("text/plain");
  });
});

describe("formatStaticHttpResponse", () => {
  test("formats a static HTTP response with the expected headers", () => {
    expect(
      formatStaticHttpResponse({
        body: "<h1>Hello</h1>",
        contentType: "text/html",
      }),
    ).toBe(
      [
        "HTTP/1.1 200 OK",
        "Content-Type: text/html",
        "Access-Control-Allow-Origin: *",
        "Access-Control-Allow-Headers: *",
        "",
        "<h1>Hello</h1>",
      ].join("\r\n"),
    );
  });
});

describe("splitting raw HTTP responses", () => {
  test.each([
    ["LF", "\n"],
    ["CRLF", "\r\n"],
  ])("separates headers and body with %s line endings", (_name, lineEnding) => {
    const headerBlock = ["HTTP/1.1 200 OK", "Content-Type: text/plain"].join(
      lineEnding,
    );
    const raw = [headerBlock, "", "hello"].join(lineEnding);

    expect(splitHttpResponse(raw)).toEqual({
      headerBlock,
      body: "hello",
      bodyStart: raw.indexOf("hello"),
    });
    expect(extractHttpBody(raw)).toBe("hello");
  });

  test("extracts an empty body when no raw response is provided", () => {
    expect(extractHttpBody(undefined)).toBe("");
    expect(extractHttpBody("")).toBe("");
  });
});

describe("getResponseBodySyntaxSource", () => {
  test("finds the body offset and honors mixed-case headers before sniffing", () => {
    const header = "HTTP/1.1 200 OK\r\ncOntent-TYpe: application/json\r\n\r\n";
    const body = "<div>Hello</div>";
    expect(getResponseBodySyntaxSource(header + body)).toEqual({
      syntax: "json",
      body,
      bodyStart: header.length,
    });
  });
  test.each([
    ["application/json", "json"],
    ["application/problem+json", "json"],
    ["text/html", "html"],
    ["text/html; charset=utf-8", "html"],
    ["application/xhtml+xml", "html"],
  ])("uses %s even when the body cannot be sniffed", (contentType, syntax) => {
    const raw = [
      "HTTP/1.1 200 OK",
      `Content-Type: ${contentType}`,
      "",
      "hello",
    ].join("\r\n");

    expect(getResponseBodySyntaxSource(raw)?.syntax).toBe(syntax);
  });

  test.each([
    ['{"ok":true}', "json"],
    ["<div>Hello</div>", "html"],
  ])("sniffs %s when Content-Type is missing", (body, syntax) => {
    const raw = ["HTTP/1.1 200 OK", "X-Test: true", "", body].join("\r\n");

    expect(getResponseBodySyntaxSource(raw)?.syntax).toBe(syntax);
  });

  test("returns undefined for unrecognized content types and bodies", () => {
    const raw = [
      "HTTP/1.1 200 OK",
      "Content-Type: text/plain",
      "",
      "hello world",
    ].join("\r\n");

    expect(getResponseBodySyntaxSource(raw)?.syntax).toBeUndefined();
  });
});

describe("normalizeLineEndings", () => {
  test("turns CRLF into LF and leaves other line endings alone", () => {
    expect(normalizeLineEndings("a\r\nb\nc\rd")).toBe("a\nb\nc\rd");
  });
});
