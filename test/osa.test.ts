import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { BsmError } from "../src/errors.js";
import { JXA_DIR, Osa } from "../src/osa.js";
import { ExecError } from "../src/runner.js";
import { FakeRunner } from "./helpers.js";

function runnerWith(answer: string | Error): FakeRunner {
  const r = new FakeRunner({ osascript: answer });
  r.files.set("/jxa/prelude.js", "// prelude");
  r.files.set("/jxa/instances.js", "function run() {}");
  return r;
}

describe("Osa", () => {
  test("runs the prelude and the script, with the arguments apart from the source", async () => {
    const r = runnerWith('{"ok":true}');
    const osa = new Osa(r, "/jxa");
    expect(await osa.call("instances", ["a b", 7], 5_000)).toEqual({ ok: true });
    expect(r.calls[0]).toEqual({
      cmd: "osascript",
      args: ["-l", "JavaScript", "-e", "// prelude\nfunction run() {}", "a b", "7"],
      timeoutMs: 5_000,
    });
  });

  test("reads each script once", async () => {
    const r = runnerWith("[]");
    const osa = new Osa(r, "/jxa");
    await osa.call("instances");
    r.files.delete("/jxa/instances.js");
    expect(await osa.call("instances")).toEqual([]);
    expect(r.calls).toHaveLength(2);
  });

  test("turns a failed osascript into a BsmError", async () => {
    const failed = new ExecError("osascript", {
      code: 1,
      stdout: "",
      stderr: "Error: BSM_FOCUS: no front (-2700)",
    });
    const osa = new Osa(runnerWith(failed), "/jxa");
    await expect(osa.call("instances")).rejects.toMatchObject({ code: "FOCUS" });
    await expect(osa.call("instances")).rejects.toBeInstanceOf(BsmError);
  });

  test("passes other failures through", async () => {
    const osa = new Osa(runnerWith(new Error("boom")), "/jxa");
    await expect(osa.call("instances")).rejects.toThrow("boom");
  });

  test("finds jxa/ beside src/", () => {
    expect(existsSync(join(JXA_DIR, "prelude.js"))).toBe(true);
  });
});
