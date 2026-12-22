import { describe, expect, test } from "vitest";
import { askTo, askToSend } from "../src/confirm.js";
import { ExecError } from "../src/runner.js";
import { FakeRunner } from "./helpers.js";

describe("askToSend", () => {
  test("asks in a native dialog whose default is Cancel, with the message as an argument", async () => {
    const r = new FakeRunner({ osascript: "button returned:Send, gave up:false" });
    expect(await askToSend(r, 'Send "x"?', 30)).toBe(true);
    const { args, timeoutMs } = r.calls[0] as { args: readonly string[]; timeoutMs: number };
    expect(args.at(-1)).toBe('Send "x"?');
    expect(args.join(" ")).toContain('default button "Cancel"');
    expect(args.join(" ")).toContain("giving up after 30");
    expect(timeoutMs).toBe(40_000);
  });

  test("is a no when nobody answers in time", async () => {
    const r = new FakeRunner({ osascript: "button returned:, gave up:true" });
    expect(await askToSend(r, "?")).toBe(false);
  });

  test("is a no on Cancel", async () => {
    const cancel = new ExecError("osascript", { code: 1, stdout: "", stderr: "User canceled. (-128)" });
    expect(await askToSend(new FakeRunner({ osascript: cancel }), "?")).toBe(false);
  });

  test("is a no for any other button", async () => {
    const r = new FakeRunner({ osascript: "button returned:Download, gave up:false" });
    expect(await askToSend(r, "?")).toBe(false);
  });

  test("passes other failures through", async () => {
    const other = new ExecError("osascript", { code: 1, stdout: "", stderr: "boom (-1)" });
    await expect(askToSend(new FakeRunner({ osascript: other }), "?")).rejects.toBe(other);
    await expect(askToSend(new FakeRunner({ osascript: new Error("x") }), "?")).rejects.toThrow("x");
  });
});

describe("askTo", () => {
  test("asks with its own button, and tells a no from no answer", async () => {
    const yes = new FakeRunner({ osascript: "button returned:Download, gave up:false" });
    expect(await askTo(yes, "Download?", "Download")).toBe("yes");
    expect(yes.calls[0]?.args.join(" ")).toContain('buttons {"Cancel", "Download"}');
    const timeout = new FakeRunner({ osascript: "button returned:, gave up:true" });
    expect(await askTo(timeout, "?", "Download")).toBe("unanswered");
    const cancel = new ExecError("osascript", { code: 1, stdout: "", stderr: "User canceled. (-128)" });
    expect(await askTo(new FakeRunner({ osascript: cancel }), "?", "Download")).toBe("no");
    expect(await askTo(new FakeRunner({ osascript: "button returned:Send" }), "?", "Download")).toBe("no");
  });
});
