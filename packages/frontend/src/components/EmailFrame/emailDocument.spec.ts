import { describe, expect, test } from "vitest";
import { emailDocument } from "./emailDocument";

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

  test("leaves link targets to the sanitizer instead of a blocked base", () => {
    expect(emailDocument({ head: "", body: "" }, false)).not.toContain("<base");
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
