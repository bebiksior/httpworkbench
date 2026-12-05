import { describe, expect, test } from "vitest";
import {
  FIT_MAX_HEIGHT_PX,
  frameSandbox,
  measureContentHeight,
} from "./frameLayout";

describe("frameSandbox", () => {
  test("grants same-origin access only to measure blocked content", () => {
    expect(frameSandbox({ fitContent: true, allowRemote: false })).toContain(
      "allow-same-origin",
    );
  });

  test.each([
    { fitContent: true, allowRemote: true },
    { fitContent: false, allowRemote: true },
    { fitContent: false, allowRemote: false },
  ])("keeps the frame cross-origin for %o", (options) => {
    const sandbox = frameSandbox(options);
    expect(sandbox).not.toContain("allow-same-origin");
    expect(sandbox).not.toContain("allow-scripts");
    expect(sandbox).toContain("allow-popups-to-escape-sandbox");
  });
});

const frame = (contentHeight: number, height = "") => {
  const style = { height };
  return {
    style,
    contentDocument: {
      documentElement: {
        get scrollHeight() {
          const viewport = Number.parseInt(style.height, 10);
          return Math.max(contentHeight, Number.isNaN(viewport) ? 0 : viewport);
        },
      },
    },
  };
};

describe("measureContentHeight", () => {
  test("shrinks to a shorter email instead of keeping the frame height", () => {
    const target = frame(80, "400px");
    expect(measureContentHeight(target)).toBe(80);
    expect(target.style.height).toBe("400px");
  });

  test("caps tall emails", () => {
    expect(measureContentHeight(frame(5_000))).toBe(FIT_MAX_HEIGHT_PX);
  });

  test("returns nothing without access to the document", () => {
    expect(
      measureContentHeight({ style: { height: "" }, contentDocument: null }),
    ).toBeUndefined();
  });
});
