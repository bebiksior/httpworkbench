import { expect, test } from "vitest";
import { formatSize } from "./format";

test("formats sizes in bytes, kilobytes and megabytes", () => {
  expect(formatSize(0)).toBe("0 B");
  expect(formatSize(1023)).toBe("1023 B");
  expect(formatSize(1024)).toBe("1 KB");
  expect(formatSize(1536)).toBe("2 KB");
  expect(formatSize(1024 * 1024)).toBe("1.0 MB");
  expect(formatSize(2.25 * 1024 * 1024)).toBe("2.3 MB");
});
