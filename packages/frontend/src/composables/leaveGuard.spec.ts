import { describe, expect, test, vi } from "vitest";
import { createLeaveGuard } from "./leaveGuard";

describe("createLeaveGuard", () => {
  const setup = (dirty: boolean) => {
    const markClean = vi.fn();
    const navigate = vi.fn();
    const confirmLeave = vi.fn();
    const guard = createLeaveGuard({
      isDirty: () => dirty,
      markClean,
      confirmLeave,
      navigate,
    });
    return { guard, markClean, navigate, confirmLeave };
  };

  test("allows leaving without unsaved changes", () => {
    const { guard, confirmLeave } = setup(false);

    expect(guard({ fullPath: "/instances/abc123" })).toBe(true);
    expect(confirmLeave).not.toHaveBeenCalled();
  });

  test("blocks and asks for confirmation with unsaved changes", () => {
    const { guard, navigate, confirmLeave } = setup(true);

    expect(guard({ fullPath: "/instances/abc123" })).toBe(false);
    expect(confirmLeave).toHaveBeenCalledTimes(1);
    expect(navigate).not.toHaveBeenCalled();
  });

  test("navigates to the blocked target once confirmed", () => {
    const { guard, markClean, navigate, confirmLeave } = setup(true);

    guard({ fullPath: "/instances/abc123" });
    confirmLeave.mock.calls[0]?.[0]();

    expect(markClean).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith("/instances/abc123");
    expect(markClean.mock.invocationCallOrder[0]).toBeLessThan(
      navigate.mock.invocationCallOrder[0] ?? 0,
    );
  });

  test("stays on the page when confirmation is dismissed", () => {
    const { guard, markClean, navigate } = setup(true);

    guard({ fullPath: "/instances/abc123" });

    expect(markClean).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });
});
