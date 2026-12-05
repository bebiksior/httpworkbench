import { describe, expect, test } from "vitest";
import { verticalWheelScroll } from "./wheelScroll";

const wheel = (
  overrides: Partial<Parameters<typeof verticalWheelScroll>[0]> = {},
) => ({ ctrlKey: false, deltaMode: 0, deltaX: 0, deltaY: 0, ...overrides });

describe("verticalWheelScroll", () => {
  test("scrolls pixel deltas as they are", () => {
    expect(verticalWheelScroll(wheel({ deltaY: 42 }), 600)).toBe(42);
  });

  test("converts line deltas to pixels", () => {
    expect(verticalWheelScroll(wheel({ deltaMode: 1, deltaY: 3 }), 600)).toBe(
      48,
    );
  });

  test("converts page deltas using the scroller height", () => {
    expect(verticalWheelScroll(wheel({ deltaMode: 2, deltaY: -1 }), 600)).toBe(
      -600,
    );
  });

  test("leaves pinch zoom to the browser", () => {
    expect(
      verticalWheelScroll(wheel({ ctrlKey: true, deltaY: 10 }), 600),
    ).toBeUndefined();
  });

  test("leaves horizontal scrolling to the editor", () => {
    expect(
      verticalWheelScroll(wheel({ deltaX: 30, deltaY: 4 }), 600),
    ).toBeUndefined();
    expect(verticalWheelScroll(wheel({ deltaX: 4, deltaY: 30 }), 600)).toBe(30);
  });
});
