import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { defaultStateDir, ExecError, nodeRunner } from "../src/runner.js";

// The real Runner, against real processes and files: the one place the tests touch the machine.
const node = process.execPath;

describe("nodeRunner", () => {
  test("runs a program and returns its stdout", async () => {
    expect(await nodeRunner().exec(node, ["-e", "process.stdout.write('hi')"])).toBe("hi");
    expect(await nodeRunner().exec(node, ["-e", "process.stdout.write('t')"], 10_000)).toBe("t");
  });

  test("reports a failure with its exit code and stderr", async () => {
    const run = nodeRunner().exec(node, ["-e", "process.stderr.write('bad'); process.exit(3)"]);
    await expect(run).rejects.toMatchObject({ name: "ExecError", failure: { code: 3, stderr: "bad" } });
    await expect(nodeRunner().exec(node, ["-e", "process.exit(4)"])).rejects.toThrow(`${node} failed: 4`);
  });

  test("kills a program that runs past its timeout, which then has no exit code", async () => {
    const run = nodeRunner().exec(node, ["-e", "setTimeout(() => {}, 10000)"], 200);
    await expect(run).rejects.toMatchObject({ name: "ExecError", failure: { code: null } });
  });

  test("reports a program that doesn't exist", async () => {
    await expect(nodeRunner().exec("/no/such/program", [])).rejects.toMatchObject({
      failure: { code: "ENOENT" },
    });
  });

  test("a failure without a code says null", () => {
    expect(new ExecError("x", { code: null, stdout: "", stderr: "" }).message).toBe("x failed: null");
  });

  test("reads, writes and removes files, and makes temporary paths", async () => {
    const dir = mkdtempSync(join(tmpdir(), "bsm-test-"));
    const r = nodeRunner(join(dir, "state"));
    const path = join(dir, "deep", "a.txt");
    await r.writeText(path, "hello");
    expect(r.exists(path)).toBe(true);
    expect(await r.readText(path)).toBe("hello");
    expect([...(await r.readBytes(path))]).toEqual([104, 101, 108, 108, 111]);
    await r.remove(path);
    expect(r.exists(path)).toBe(false);
    const temp = r.tempFile(".png");
    expect(temp.startsWith(join(dir, "state"))).toBe(true);
    expect(temp.endsWith(".png")).toBe(true);
    expect(r.exists(join(dir, "state"))).toBe(true);
  });

  test("sleeps, tells the time and reads the environment", async () => {
    const r = nodeRunner();
    const before = r.now();
    await r.sleep(5);
    expect(r.now()).toBeGreaterThanOrEqual(before);
    process.env["BSM_TEST_VAR"] = "1";
    expect(r.env("BSM_TEST_VAR")).toBe("1");
    expect(defaultStateDir()).toContain("bambu-studio-mcp");
  });
});
