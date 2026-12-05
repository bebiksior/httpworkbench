import { describe, expect, test } from "vitest";
import { buildPort53CheckResult } from "./preflight";

describe("setup preflight", () => {
  test("builds a clear port 53 conflict result", () => {
    expect(buildPort53CheckResult(undefined)).toEqual({
      label: "Host port 53 is available",
      ok: true,
      details: "Nothing is listening on port 53.",
    });

    expect(
      buildPort53CheckResult(
        "udp   UNCONN 0      0      127.0.0.53:53      0.0.0.0:*",
      ).details,
    ).toContain("Port 53 is already in use.");
  });
});
