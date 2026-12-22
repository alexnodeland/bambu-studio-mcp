import { resolve } from "node:path";
import { describe, expect, test, vi } from "vitest";
import { ALLOW_UNCONFIRMED_ENV, type CliDeps, CONFIRM_ENV, defaultDeps, HELP, main } from "../src/cli.js";
import { BsmError } from "../src/errors.js";
import { Studio } from "../src/studio.js";
import { VERSION } from "../src/version.js";
import { FakeStudio } from "./fake-studio.js";

function deps(envAllowsUnconfirmed = false) {
  const out: string[] = [];
  const err: string[] = [];
  const served: unknown[] = [];
  const studio = new FakeStudio();
  const d: CliDeps = {
    studio,
    out: (t) => out.push(t),
    err: (t) => err.push(t),
    serve: async (o) => {
      served.push(o);
    },
    envAllowsUnconfirmed,
  };
  return { d, out, err, served, studio };
}

describe("main", () => {
  test.each([[[]], [["help"]], [["--help"]], [["-h"]]])("%j prints help", async (argv) => {
    const { d, out } = deps();
    expect(await main(argv, d)).toBe(0);
    expect(out).toEqual([HELP]);
  });

  test.each([[["version"]], [["--version"]], [["-v"]]])("%j prints the version", async (argv) => {
    const { d, out } = deps();
    expect(await main(argv, d)).toBe(0);
    expect(out).toEqual([VERSION]);
  });

  test("serve asks before sending unless a person turned that off", async () => {
    const a = deps();
    await main(["serve"], a.d);
    expect(a.served).toEqual([{ confirm: true }]);
    const b = deps(true);
    await main(["serve"], b.d);
    expect(b.served).toEqual([{ confirm: false }]);
  });

  test.each([
    [["doctor"], "doctor", undefined],
    [["instances"], "instances", undefined],
    [["open", "/p/a.3mf"], "open", "/p/a.3mf"],
    [["slice", "--pid", "11"], "slice", { pid: 11, project: undefined }],
    [["status", "--project", "plate"], "status", { pid: undefined, project: "plate" }],
    [["snapshot"], "snapshot", { pid: undefined, project: undefined }],
    [
      ["preview"],
      "preview",
      { target: { pid: undefined, project: undefined }, options: { slots: undefined } },
    ],
    [
      ["preview", "--slot", "A3", "--pid", "11"],
      "preview",
      { target: { pid: 11, project: undefined }, options: { slots: ["A3"] } },
    ],
    [["slot-colour", "A3"], "slotColour", { slot: "A3", target: { pid: undefined, project: undefined } }],
    [["cancel"], "cancel", { pid: undefined, project: undefined }],
    [["camera"], "camera", { frames: undefined, seconds: undefined }],
    [["camera", "--frames", "3", "--seconds", "60"], "camera", { frames: 3, seconds: 60 }],
    [["close", "--pid", "11"], "close", { pid: 11, project: undefined }],
    [
      ["history", "--query", "bin", "--limit", "3"],
      "history",
      { target: { pid: undefined, project: undefined }, query: { query: "bin", limit: 3 } },
    ],
    [
      ["history", "--pid", "11"],
      "history",
      { target: { pid: 11, project: undefined }, query: { query: undefined, limit: undefined } },
    ],
    [["find-project", "storage-bin-x2"], "findProject", { job: "storage-bin-x2" }],
    [["makerworld", "--pid", "11"], "makerWorld", { pid: 11, project: undefined }],
    [
      ["download", "--title", "Reel", "--designer", "ann", "--profile", "2.1", "--licence", "CC0"],
      "download",
      {
        pid: undefined,
        project: undefined,
        expect: { title: "Reel", designer: "ann", profile: "2.1", licence: "CC0" },
        confirm: true,
      },
    ],
    [
      ["download", "--title", "Reel", "--designer", "ann", "--profile", "2.1", "--licence", "CC0", "--yes"],
      "download",
      {
        pid: undefined,
        project: undefined,
        expect: { title: "Reel", designer: "ann", profile: "2.1", licence: "CC0" },
        confirm: false,
      },
    ],
    [
      [
        "find-project",
        "Desk",
        "Cable",
        "Clip",
        "--plate",
        "Plate 2 - Small",
        "--folder",
        "~/p",
        "--folder",
        "rel",
      ],
      "findProject",
      { job: "Desk Cable Clip", plate: "Plate 2 - Small", folders: ["~/p", resolve("rel")] },
    ],
  ])("%j calls %s and prints JSON", async (argv, method, arg) => {
    const { d, out, studio } = deps();
    expect(await main(argv, d)).toBe(0);
    expect(studio.calls).toEqual([{ method, arg }]);
    expect(() => JSON.parse(out[0] ?? "")).not.toThrow();
  });

  test("send passes what the dialog must show, and --yes", async () => {
    const { d, studio } = deps();
    const argv = [
      "send",
      "--token",
      "t",
      "--printer",
      "X2D",
      "--plate",
      "PEI",
      "--job",
      "plate",
      "--slot",
      "A2",
      "--slot",
      "A3",
      "--material",
      "PLA",
      "--duration",
      "3h37m",
      "--grams",
      "176.1",
      "--yes",
    ];
    expect(await main(argv, d)).toBe(0);
    expect(studio.calls[0]?.arg).toEqual({
      token: "t",
      expect: {
        job: "plate",
        printer: "X2D",
        plate: "PEI",
        duration: "3h37m",
        grams: 176.1,
        slots: ["A2", "A3"],
        materials: ["PLA"],
      },
      confirm: false,
    });
    const plain = deps();
    await main(["send", "--token", "t"], plain.d);
    expect(plain.studio.calls[0]?.arg).toMatchObject({ confirm: true, expect: { grams: undefined } });
  });

  test.each([
    [["open"], "open needs the path"],
    [["send"], "send needs --token"],
    [["slice", "--pid", "abc"], "--pid must be a number"],
    [["send", "--token", "t", "--grams", "abc"], '--grams must be a number, not "abc"'],
    [["send", "--token", "t", "--grams", " "], "--grams must be a number"],
    [["status", "--nope"], "Unknown option"],
    [["frobnicate"], 'unknown command "frobnicate"'],
    [["history", "--limit", "0"], "history --limit needs a whole number above 0"],
    [
      ["download", "--title", "Reel", "--designer", "ann", "--profile", "2.1"],
      "download needs --title, --designer, --profile and --licence, as makerworld read them",
    ],
    [["history", "--limit", "two"], "history --limit needs a whole number above 0"],
    [["find-project"], "find-project needs the print's job name"],
    [["find-project", " "], "find-project needs the print's job name"],
    [["slot-colour"], "slot-colour needs a slot"],
    [["camera", "--frames", "two"], '--frames must be a number, not "two"'],
    [["camera", "--seconds", " "], "--seconds must be a number"],
  ])("%j is a usage error", async (argv, message) => {
    const { d, err } = deps();
    expect(await main(argv, d)).toBe(2);
    expect(JSON.parse(err[0] ?? "")).toMatchObject({
      code: "USAGE",
      message: expect.stringContaining(message),
    });
  });

  test("other errors exit 1, and unexpected ones are thrown", async () => {
    const a = deps();
    a.studio.failWith = new BsmError("TIMEOUT", "slow");
    expect(await main(["doctor"], a.d)).toBe(1);
    expect(JSON.parse(a.err[0] ?? "")).toEqual({ code: "TIMEOUT", message: "slow" });
    const b = deps();
    b.studio.failWith = new Error("boom");
    await expect(main(["doctor"], b.d)).rejects.toThrow("boom");
  });
});

describe("defaultDeps", () => {
  test("a real Studio, allowed to skip the question only by --yes or the environment", async () => {
    const quiet = defaultDeps(["send", "--yes"], {});
    expect(quiet.studio).toBeInstanceOf(Studio);
    expect(quiet.envAllowsUnconfirmed).toBe(false);
    expect(defaultDeps([], { [ALLOW_UNCONFIRMED_ENV]: "1" }).envAllowsUnconfirmed).toBe(true);
    // The client's own prompt confirms (Claude Code, for bambu_send): set in the server's config.
    expect(defaultDeps([], { [CONFIRM_ENV]: "client" }).envAllowsUnconfirmed).toBe(true);
    expect(defaultDeps([], { [CONFIRM_ENV]: "dialog" }).envAllowsUnconfirmed).toBe(false);
    expect(defaultDeps([]).envAllowsUnconfirmed).toBe(process.env[ALLOW_UNCONFIRMED_ENV] === "1");
  });

  test("writes to stdout and stderr, and serves over stdio", async () => {
    const d = defaultDeps([], {});
    const out = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    const err = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    d.out("a");
    d.err("b");
    expect(out).toHaveBeenCalledWith("a\n");
    expect(err).toHaveBeenCalledWith("b\n");
    out.mockRestore();
    err.mockRestore();
    const server = (await d.serve({ confirm: true })) as { close(): Promise<void>; isConnected(): boolean };
    expect(server.isConnected()).toBe(true);
    await server.close();
  });
});
