import { describe, expect, test } from "vitest";
import {
  cssHasRemote,
  elementHasRemoteContent,
  isRemoteUrl,
  srcsetUrls,
} from "./remoteContent";

const element = (
  localName: string,
  attributes: Record<string, string> = {},
  textContent: string | null = null,
) => ({
  localName,
  attributes: Object.entries(attributes).map(([name, value]) => ({
    name,
    value,
  })),
  textContent,
});

describe("isRemoteUrl", () => {
  test.each([
    "https://t.example/p.png",
    "//t.example/p.png",
    "  HTTP://t.example/p.png",
    "ht\ttps://t.example/",
    "\u0001https://t.example/",
    "/api/session",
    "pixel.png",
  ])("treats %s as remote", (url) => {
    expect(isRemoteUrl(url)).toBe(true);
  });

  test.each([
    "data:image/png;base64,AA",
    "\u0000 data:image/png;base64,AA",
    "CID:logo",
    "#frag",
    "",
    "  ",
  ])("treats %s as inert", (url) => {
    expect(isRemoteUrl(url)).toBe(false);
  });
});

describe("srcsetUrls", () => {
  test("lists every candidate, not only the first", () => {
    expect(
      srcsetUrls("data:image/png;base64,AA 1x, https://t.example/2x.png 2x"),
    ).toEqual(["data:image/png;base64,AA", "https://t.example/2x.png"]);
  });

  test("splits candidates without descriptors on trailing commas", () => {
    expect(srcsetUrls("a.png, b.png 2x")).toEqual(["a.png", "b.png"]);
  });
});

describe("cssHasRemote", () => {
  test.each([
    "background:url('//t.example/a')",
    'background:url("https://t.example/a")',
    "background:url(https://t.example/a)",
    '@import "https://t.example/a.css";',
    "@import url(https://t.example/a.css);",
    'p{background:image-set("https://t.example/a.png" 1x)}',
    'p{background:-webkit-image-set("data:," 1x, "https://t.example/b.png" 2x)}',
    "p{background:url(\\68 ttps://t.example/a)}",
    "p{background:url(/api/session)}",
  ])("detects %s", (css) => {
    expect(cssHasRemote(css)).toBe(true);
  });

  test.each([
    "background:url(data:image/png;base64,AA)",
    'background:image-set("data:image/png;base64,AA" type("image/png") 1x)',
    "/* url(https://t.example/a) */ color:red",
    "color:red",
    "@import url(data:text/css,p{});",
  ])("ignores %s", (css) => {
    expect(cssHasRemote(css)).toBe(false);
  });

  test("handles deeply nested unclosed image-set() in linear time", () => {
    const nested = "image-set(".repeat(5000);
    expect(cssHasRemote(nested)).toBe(false);
    expect(cssHasRemote(`${nested}"https://t.example/x.png"`)).toBe(true);
  });
});

describe("elementHasRemoteContent", () => {
  test.each([
    element("img", { src: "https://t.example/p.png" }),
    element("img", { srcset: "data:,x 1x, https://t.example/p.png 2x" }),
    element("table", { background: "http://t.example/bg.png" }),
    element("video", { poster: "//t.example/p.png" }),
    element("image", { href: "https://t.example/p.png" }),
    element("image", { "xlink:href": "https://t.example/p.png" }),
    element("feImage", { href: "https://t.example/p.png" }),
    element("use", { "xlink:href": "https://t.example/s.svg#a" }),
    element("div", { style: "background:url(https://t.example/a)" }),
    element("style", {}, "p{background:url(https://t.example/a)}"),
    element("img", { src: "/api/instances" }),
  ])("detects remote content in %o", (candidate) => {
    expect(elementHasRemoteContent(candidate)).toBe(true);
  });

  test.each([
    element("img", { src: "data:image/png;base64,AA" }),
    element("img", { "data-src": "https://t.example/p.png" }),
    element("a", { href: "https://t.example/" }, "https://t.example/"),
    element("p", {}, "see https://t.example/ and url(https://t.example/)"),
    element("use", { href: "#icon" }),
    element("img", { src: "cid:logo@mail" }),
  ])("ignores %o", (candidate) => {
    expect(elementHasRemoteContent(candidate)).toBe(false);
  });
});
