import { describe, expect, test } from "vitest";
import { getSuggestedServerIp } from "./prompts";
import type { SetupState } from "./types";

describe("setup prompts", () => {
  test("uses the detected server IP as the suggested default", () => {
    const state: SetupState = {
      version: 1,
      currentStep: "collect-config",
      detectedServerIp: "203.0.113.10",
    };

    expect(getSuggestedServerIp({}, state)).toBe("203.0.113.10");
    expect(getSuggestedServerIp({ serverIp: "198.51.100.12" }, undefined)).toBe(
      "198.51.100.12",
    );
  });
});
