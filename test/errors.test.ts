import { describe, expect, test } from "vitest";
import { BsmError, fromOsascript } from "../src/errors.js";

describe("BsmError", () => {
  test("serializes with and without a hint", () => {
    expect(new BsmError("TIMEOUT", "slow").toJSON()).toEqual({ code: "TIMEOUT", message: "slow" });
    expect(new BsmError("USAGE", "bad", "try help").toJSON()).toEqual({
      code: "USAGE",
      message: "bad",
      hint: "try help",
    });
    expect(new BsmError("USAGE", "bad").name).toBe("BsmError");
  });
});

describe("fromOsascript", () => {
  test("keeps the scripts' own codes", () => {
    const e = fromOsascript("execution error: Error: BSM_MOVED: the window moved since it was read (-2700)");
    expect(e.code).toBe("MOVED");
    expect(e.message).toBe("the window moved since it was read");
  });
  test("a code the scripts don't raise is just osascript failing", () => {
    expect(fromOsascript("Error: BSM_NOPE: what (-2700)").code).toBe("OSASCRIPT");
  });
  test.each([
    "execution error: System Events got an error: osascript is not allowed assistive access. (-1719)",
    "System Events got an error: osascript is not allowed to send keystrokes. (-1002)",
    "Not authorized to send Apple events to System Events. (-1743)",
  ])("recognizes a missing Accessibility permission: %s", (stderr) => {
    const e = fromOsascript(stderr);
    expect(e.code).toBe("PERMISSION_ACCESSIBILITY");
    expect(e.hint).toMatch(/Accessibility/);
  });
  test("otherwise reports the first line", () => {
    expect(fromOsascript("first\nsecond").message).toBe("first");
    expect(fromOsascript("   ").message).toBe("osascript failed");
  });
});
