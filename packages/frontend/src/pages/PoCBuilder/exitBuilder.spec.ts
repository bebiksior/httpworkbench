import { describe, expect, test } from "vitest";
import { buildExitRoute } from "./exitBuilder";

describe("buildExitRoute", () => {
  test("returns the instance detail route", () => {
    expect(buildExitRoute("abc123")).toEqual({
      name: "instanceDetail",
      params: { id: "abc123" },
    });
  });

  test("falls back to home without an instance id", () => {
    expect(buildExitRoute(undefined)).toBe("/");
    expect(buildExitRoute("")).toBe("/");
  });
});
