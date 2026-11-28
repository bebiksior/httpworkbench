import { describe, expect, test } from "vitest";
import { hardenLink } from "./hardenLink";

describe("hardenLink", () => {
  const element = (localName: string, attributes: Record<string, string>) => {
    const values = new Map(Object.entries(attributes));
    return {
      localName,
      values,
      hasAttribute: (name: string) => values.has(name),
      setAttribute: (name: string, value: string) => {
        values.set(name, value);
      },
    };
  };

  test("opens links in a new tab without opener or referrer", () => {
    const link = element("a", { href: "https://t.example/", rel: "opener" });
    hardenLink(link);
    expect(Object.fromEntries(link.values)).toEqual({
      href: "https://t.example/",
      target: "_blank",
      rel: "noopener noreferrer",
    });

    const svgLink = element("a", { "xlink:href": "https://t.example/" });
    hardenLink(svgLink);
    expect(svgLink.values.get("target")).toBe("_blank");

    const area = element("area", { href: "https://t.example/" });
    hardenLink(area);
    expect(area.values.get("rel")).toBe("noopener noreferrer");
  });

  test("leaves other elements alone", () => {
    const anchor = element("a", { name: "top" });
    hardenLink(anchor);
    expect(anchor.values.has("target")).toBe(false);

    const image = element("img", { src: "data:image/png;base64,AA" });
    hardenLink(image);
    expect(image.values.has("target")).toBe(false);
  });
});
