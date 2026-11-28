import { describe, expect, test } from "vitest";
import { emailDocument, hasRemoteContent } from "./emailDocument";

describe("hasRemoteContent", () => {
  test.each([
    '<img src="https://t.example/p.png">',
    "<img src=//t.example/p.png>",
    '<img srcset="https://t.example/p.png 2x">',
    '<table background="http://t.example/bg.png">',
    "<div style=\"background:url('//t.example/a')\">",
    '<div style="background:url(&quot;https://t.example/a&quot;)">',
    '<style>@import "https://t.example/a.css";</style>',
    '<style>p{background:image-set("https://t.example/a.png" 1x)}</style>',
  ])("detects %s", (html) => {
    expect(hasRemoteContent(html)).toBe(true);
  });

  test.each([
    '<img src="data:image/png;base64,AA">',
    '<img data-src="https://t.example/p.png">',
    '<a href="https://t.example/">link</a>',
    "<p>see https://t.example/</p>",
  ])("ignores %s", (html) => {
    expect(hasRemoteContent(html)).toBe(false);
  });
});

describe("emailDocument", () => {
  test("blocks remote content unless allowed", () => {
    const document = emailDocument(
      { head: "<style></style>", body: "x" },
      false,
    );
    expect(document).toContain("img-src data:;");
    expect(document).toContain("style-src 'unsafe-inline';");
    expect(document).toContain("font-src data:;");
    expect(document).toContain("default-src 'none'");
    expect(document).toContain("form-action 'none'");
    expect(document).toContain('content="no-referrer"');
    expect(document).toContain(
      '<meta http-equiv="x-dns-prefetch-control" content="off">',
    );
    expect(document).toContain("<style></style></head><body>x</body>");
    expect(emailDocument({ head: "", body: "" }, true)).toContain(
      "img-src data: https: http:",
    );
  });

  test("puts the policy before any email content", () => {
    const document = emailDocument(
      { head: '<style>@import "https://t.example/a.css";</style>', body: "" },
      false,
    );
    expect(document.indexOf("Content-Security-Policy")).toBeLessThan(
      document.indexOf("@import"),
    );
  });
});
