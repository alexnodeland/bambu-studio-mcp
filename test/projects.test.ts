import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { findProjects, matchKind, PROJECT_DIRS_ENV, parseConf } from "../src/projects.js";
import { ExecError } from "../src/runner.js";
import { Studio } from "../src/studio.js";
import { FakeOsa, FakeRunner, FakeScreen } from "./helpers.js";

// A made-up BambuStudio.conf in the real file's format (JSON, four-space indents, "001" the newest recent project),
// with invented paths: never a copy of a real one, which holds a person's paths and printer access codes.
const CONF_TEXT = readFileSync(new URL("./fixtures/BambuStudio.conf", import.meta.url), "utf8");
const HOME = "/Users/someone";
const CONF = `${HOME}/Library/Application Support/BambuStudio/BambuStudio.conf`;
const STORAGE = `${HOME}/prints/storage`;
const DESK = `${HOME}/prints/desk`;
const TRAY = `${HOME}/prints/tray`;

/** Seconds since 1970 for each file stat is asked about; a file not listed has gone away. */
type Times = Record<string, number | string>;

function machine(
  opts: { conf?: string | null; find?: string | Error; times?: Times; existing?: string[] } = {},
) {
  const times = opts.times ?? {};
  const runner = new FakeRunner({
    find: opts.find ?? "",
    stat: (_cmd, args) => {
      const t = times[args[2] as string];
      return t === undefined
        ? new ExecError("stat", { code: 1, stdout: "", stderr: "No such file" })
        : `${t}\n`;
    },
  });
  runner.envs["HOME"] = HOME;
  if (opts.conf !== null) runner.files.set(CONF, opts.conf ?? CONF_TEXT);
  for (const path of opts.existing ?? []) runner.existing.add(path);
  return runner;
}

const finds = (runner: FakeRunner) => runner.calls.filter((c) => c.cmd === "find").map((c) => c.args);

describe("parseConf", () => {
  test("reads the recent projects, newest first, and the last-opened folder", () => {
    expect(parseConf(CONF_TEXT)).toEqual({
      recent: [
        `${STORAGE}/storage-bin-x2.3mf`,
        `${DESK}/Desk+Cable+Clip.3mf`,
        `${HOME}/old/storage-bin-x2.3mf`,
        `${STORAGE}/storage-bin-x2.gcode.3mf`,
        `${TRAY}/tray.3mf`,
      ],
      lastFolder: STORAGE,
    });
  });

  test("orders by number, and skips what isn't a path", () => {
    const text = JSON.stringify({
      recent_projects: { "10": "/b.3mf", "9": "/a.3mf", name: "/c.3mf", "11": 5, "12": "" },
      recent: { last_opened_folder: "" },
    });
    expect(parseConf(text)).toEqual({ recent: ["/a.3mf", "/b.3mf"], lastFolder: null });
    expect(parseConf(JSON.stringify({ recent: { last_opened_folder: 7 } }))).toEqual({
      recent: [],
      lastFolder: null,
    });
  });

  test("reads a file that ends in a checksum line, and nothing from one that isn't JSON", () => {
    expect(parseConf(`${CONF_TEXT}# MD5 checksum 0123456789ABCDEF\n`)?.lastFolder).toBe(STORAGE);
    expect(parseConf("[app]\nlanguage = en")).toBeNull();
    expect(parseConf("null")).toEqual({ recent: [], lastFolder: null });
    expect(parseConf('{"recent_projects": "none"}')).toEqual({ recent: [], lastFolder: null });
  });
});

describe("matchKind", () => {
  test.each([
    ["storage-bin-x2", "/p/storage-bin-x2.3mf", undefined, "exact"],
    ["storage-bin-x2", "/p/storage-bin-x2.3MF", undefined, "exact"],
    // A MakerWorld title, and the name its download was saved under.
    ["Desk Cable Clip", "/p/Desk+Cable+Clip.3mf", undefined, "name"],
    ["STORAGE-bin-x2", "/p/storage_bin_x2.3mf", undefined, "name"],
    // A count or a plate on either side.
    ["storage-bin", "/p/storage-bin-x2.3mf", undefined, "suffix"],
    ["storage-bin-x2", "/p/storage-bin.3mf", undefined, "suffix"],
    ["tray_plate_2", "/p/tray.3mf", undefined, "suffix"],
    ["tray-plate3", "/p/tray.3mf", undefined, "suffix"],
    ["bins-x4_plate_2", "/p/bins.3mf", undefined, "suffix"],
    ["tray-plate-3", "/p/tray-plate-2.3mf", undefined, "suffix"],
    // A plate's own name, from the history's plate.
    ["bins_1x2", "/p/bins.3mf", "Plate 2 - 1x2", "suffix"],
    ["clips_Small clips", "/p/clips.3mf", "Small clips", "suffix"],
  ] as const)("%s and %s match: %s", (job, file, plate, kind) => {
    expect(matchKind(job, file, plate)).toBe(kind);
  });

  test.each([
    // "3x1x3u" is a size, not a count.
    ["bin-3x1x3u", "/p/bin.3mf", undefined],
    ["bins_1x2", "/p/bins.3mf", undefined],
    ["bins_1x2", "/p/bins.3mf", "Plate 1"],
    ["clips-big", "/p/clips.3mf", "Plate 2 - small"],
    // Never every word.
    ["x2", "/p/x3.3mf", undefined],
    ["plate-2", "/p/plate-3.3mf", undefined],
    ["???", "/p/storage.3mf", undefined],
    ["storage", "/p/---.3mf", undefined],
    ["storage-bin", "/p/storage-box.3mf", undefined],
  ] as const)("%s and %s don't match", (job, file, plate) => {
    expect(matchKind(job, file, plate)).toBeNull();
  });
});

describe("findProjects", () => {
  const found = [
    `${STORAGE}/storage-bin-x2.3mf`,
    `${STORAGE}/storage-bin.3mf`,
    `${STORAGE}/storage-bin-x2.gcode.3mf`,
    `${STORAGE}/other.3mf`,
    `${DESK}/sub/storage-bin-x2.3mf`,
  ].join("\n");

  test("returns every candidate from the recent projects and their folders, best match first", async () => {
    const runner = machine({
      find: `${found}\n`,
      existing: [STORAGE, DESK, TRAY, `${STORAGE}/storage-bin-x2.3mf`],
      times: {
        [`${STORAGE}/storage-bin-x2.3mf`]: 1_800_000_000,
        [`${STORAGE}/storage-bin.3mf`]: 1_800_000_100,
        [`${DESK}/sub/storage-bin-x2.3mf`]: 1_700_000_000,
      },
    });
    const r = await findProjects(runner, { job: "storage-bin-x2" });
    expect(r).toEqual({
      job: "storage-bin-x2",
      candidates: [
        {
          file: `${STORAGE}/storage-bin-x2.3mf`,
          match: "exact",
          modified: "2027-01-15T08:00:00.000Z",
          recent: true,
        },
        {
          file: `${DESK}/sub/storage-bin-x2.3mf`,
          match: "exact",
          modified: "2023-11-14T22:13:20.000Z",
          recent: false,
        },
        {
          file: `${STORAGE}/storage-bin.3mf`,
          match: "suffix",
          modified: "2027-01-15T08:01:40.000Z",
          recent: false,
        },
      ],
      missing: [`${HOME}/old/storage-bin-x2.3mf`],
      searched: { recent: CONF, folders: [STORAGE, DESK, TRAY] },
    });
    // The folders of the recent projects that are there, and the last-opened one, each searched once; every .3mf
    // listed, the job's name never part of the command.
    expect(finds(runner)).toEqual([
      [
        STORAGE,
        DESK,
        TRAY,
        "-mindepth",
        "1",
        "-maxdepth",
        "4",
        "(",
        "-name",
        ".*",
        "-o",
        "-name",
        "node_modules",
        ")",
        "-prune",
        "-o",
        "-type",
        "f",
        "-iname",
        "*.3mf",
        "-print",
      ],
    ]);
    // Only files: no script ran, nothing was written.
    expect(runner.calls.map((c) => c.cmd).every((cmd) => cmd === "find" || cmd === "stat")).toBe(true);
    expect([...runner.files.keys()]).toEqual([CONF]);
  });

  test("orders equal matches by time, then by name, and drops a file that went away", async () => {
    const runner = machine({
      find: [
        `${TRAY}/b/tray.3mf`,
        `${TRAY}/a/tray.3mf`,
        `${TRAY}/new/tray.3mf`,
        `${TRAY}/gone/tray.3mf`,
        `${TRAY}/vanished/tray.3mf`,
      ].join("\n"),
      existing: [TRAY],
      times: {
        [`${TRAY}/b/tray.3mf`]: 100,
        [`${TRAY}/a/tray.3mf`]: 100,
        [`${TRAY}/new/tray.3mf`]: 200,
        [`${TRAY}/gone/tray.3mf`]: "not a time",
      },
    });
    const r = await findProjects(runner, { job: "tray.3mf" });
    expect(r.job).toBe("tray");
    expect(r.candidates.map((c) => c.file)).toEqual([
      `${TRAY}/new/tray.3mf`,
      `${TRAY}/a/tray.3mf`,
      `${TRAY}/b/tray.3mf`,
    ]);
  });

  test("keeps what find listed when it fails on a folder it can't read", async () => {
    const denied = new ExecError("find", {
      code: 1,
      stdout: `${STORAGE}/storage-bin.3mf\n`,
      stderr: "find: /x: Permission denied",
    });
    const runner = machine({
      find: denied,
      existing: [STORAGE],
      times: { [`${STORAGE}/storage-bin.3mf`]: 1 },
    });
    const r = await findProjects(runner, { job: "storage-bin" });
    expect(r.candidates.map((c) => c.file)).toEqual([`${STORAGE}/storage-bin.3mf`]);
  });

  test("lets any other failure through", async () => {
    const runner = machine({ find: new Error("spawn failed"), existing: [STORAGE] });
    await expect(findProjects(runner, { job: "storage-bin" })).rejects.toThrow("spawn failed");
  });

  test("searches the folders given instead, with ~ expanded, each once", async () => {
    const runner = machine({
      find: `${HOME}/projects/clips/Desk Cable Clip.3mf\n`,
      existing: [`${HOME}/projects`, `${HOME}/projects/clips`, "/Volumes/prints"],
      times: { [`${HOME}/projects/clips/Desk Cable Clip.3mf`]: 1 },
    });
    runner.envs[PROJECT_DIRS_ENV] = "/elsewhere";
    const r = await findProjects(runner, {
      job: "Desk Cable Clip",
      folders: ["~/projects", " /Volumes/prints/ ", `${HOME}/projects/clips`, ""],
    });
    expect(r.searched.folders).toEqual([`${HOME}/projects`, "/Volumes/prints"]);
    expect(r.candidates.map((c) => [c.file, c.match, c.recent])).toEqual([
      [`${HOME}/projects/clips/Desk Cable Clip.3mf`, "exact", false],
    ]);
    // The recent project that matches by its words isn't on disk.
    expect(r.missing).toEqual([`${DESK}/Desk+Cable+Clip.3mf`]);
    expect(finds(runner)[0]?.slice(0, 2)).toEqual([`${HOME}/projects`, "/Volumes/prints"]);
  });

  test("the recent projects count even when the folders given don't hold them", async () => {
    const runner = machine({
      existing: [`${DESK}/Desk+Cable+Clip.3mf`, "/Volumes/prints"],
      times: { [`${DESK}/Desk+Cable+Clip.3mf`]: 1 },
    });
    const r = await findProjects(runner, { job: "Desk Cable Clip", folders: ["/Volumes/prints"] });
    expect(r.candidates).toEqual([
      {
        file: `${DESK}/Desk+Cable+Clip.3mf`,
        match: "name",
        modified: "1970-01-01T00:00:01.000Z",
        recent: true,
      },
    ]);
  });

  test(`without folders given, searches ${PROJECT_DIRS_ENV}; an empty list counts as none`, async () => {
    const runner = machine({ existing: [HOME], times: {} });
    runner.envs[PROJECT_DIRS_ENV] = "~::~/";
    await expect(findProjects(runner, { job: "lamp", folders: [] })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(finds(runner)[0]?.[0]).toBe(HOME);
    expect(finds(runner)[0]?.[1]).toBe("-mindepth");
  });

  test("refuses a folder that isn't absolute or isn't there", async () => {
    await expect(findProjects(machine(), { job: "lamp", folders: ["prints"] })).rejects.toMatchObject({
      code: "USAGE",
      message: 'folders must be absolute paths, not "prints"',
    });
    await expect(findProjects(machine(), { job: "lamp", folders: ["/nowhere"] })).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "no such folder: /nowhere",
    });
  });

  test("never searches the home folder, the root or a folder that isn't there by default", async () => {
    for (const last of [HOME, `${HOME}/`, "/", "relative/folder", `${HOME}/gone`]) {
      const conf = JSON.stringify({
        recent_projects: { "001": "loose.3mf" },
        recent: { last_opened_folder: last },
      });
      const runner = machine({ conf, existing: ["/", HOME, `${HOME}/`, "relative/folder"] });
      await expect(findProjects(runner, { job: "lamp" })).rejects.toMatchObject({ code: "NOT_FOUND" });
      expect(finds(runner)).toEqual([]);
    }
  });

  test("says where it looked when nothing matches", async () => {
    const runner = machine({ existing: [STORAGE, DESK, TRAY] });
    await expect(findProjects(runner, { job: "storage-bin-x2" })).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: `no project file matches "storage-bin-x2": looked in Bambu Studio's 5 recent projects (${CONF}) and in ${STORAGE}, ${DESK}, ${TRAY}, 4 levels down. The recent projects list ${STORAGE}/storage-bin-x2.3mf, ${HOME}/old/storage-bin-x2.3mf, no longer on disk`,
      hint: expect.stringContaining(PROJECT_DIRS_ENV),
    });
  });

  test("goes on without Bambu Studio's settings file, and says so", async () => {
    const runner = machine({ conf: null });
    await expect(findProjects(runner, { job: "lamp" })).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: `no project file matches "lamp": looked in Bambu Studio's recent projects (${CONF} couldn't be read) and in no folders`,
    });
    const garbled = machine({
      conf: "{ not json",
      find: "/Volumes/prints/lamp.3mf\n",
      existing: ["/Volumes/prints"],
      times: { "/Volumes/prints/lamp.3mf": 1 },
    });
    const r = await findProjects(garbled, { job: "lamp", folders: ["/Volumes/prints"] });
    expect(r.searched).toEqual({ recent: null, folders: ["/Volumes/prints"] });
    expect(r.candidates.map((c) => c.file)).toEqual(["/Volumes/prints/lamp.3mf"]);
  });

  test("reads the settings file from the home folder", async () => {
    const runner = machine({ conf: null });
    delete runner.envs["HOME"];
    const conf = join(homedir(), "Library", "Application Support", "BambuStudio", "BambuStudio.conf");
    await expect(findProjects(runner, { job: "lamp" })).rejects.toMatchObject({
      message: expect.stringContaining(conf),
    });
  });

  test("needs a job name", async () => {
    for (const job of ["", "  ", ".3mf"]) {
      await expect(findProjects(machine(), { job })).rejects.toMatchObject({ code: "USAGE" });
    }
  });

  test("Studio finds projects from files alone: no script, no screenshot, no instance", async () => {
    const runner = machine({ existing: [`${TRAY}/tray.3mf`], times: { [`${TRAY}/tray.3mf`]: 1 } });
    const osa = new FakeOsa({});
    const screen = new FakeScreen();
    const r = await new Studio(runner, osa, screen).findProject({ job: "tray_plate_2" });
    expect(r.candidates).toEqual([
      { file: `${TRAY}/tray.3mf`, match: "suffix", modified: "1970-01-01T00:00:01.000Z", recent: true },
    ]);
    expect(osa.calls).toEqual([]);
    expect(screen.captures).toEqual([]);
  });
});
