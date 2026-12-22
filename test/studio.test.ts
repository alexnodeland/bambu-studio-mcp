import { describe, expect, test } from "vitest";
import type { AxItem } from "../src/ax.js";
import type { Rgb } from "../src/screen.js";
import { cameraView, Studio, type StudioOptions, TESTED } from "../src/studio.js";
import type { DeviceStatus, Instance, OcrItem, WebArea, WebItem } from "../src/types.js";
import {
  AMS_COLOURS,
  axFixture,
  CAMERA_BUTTON,
  DIALOG,
  FakeOsa,
  FakeRunner,
  FakeScreen,
  fixture,
  GREEN,
  GREY,
  instance,
  item,
  PROJECT,
  STRIP,
} from "./helpers.js";

interface Setup {
  instances?: Instance[] | (() => Instance[]);
  osa?: Record<string, unknown>;
  runner?: FakeRunner;
  options?: Partial<StudioOptions>;
}

function setup(s: Setup = {}) {
  const runner = s.runner ?? new FakeRunner();
  const osa = new FakeOsa({
    instances: s.instances ?? [instance(11, PROJECT)],
    reveal: { raised: false, shown: true },
    ...s.osa,
  });
  const screen = new FakeScreen();
  const studio = new Studio(runner, osa, screen, {
    stateDir: "/state",
    pollMs: 1_000,
    sliceTimeoutMs: 5_000,
    previewTtlMs: 60_000,
    ...s.options,
  });
  return { runner, osa, screen, studio };
}

const strip = (...extra: OcrItem[]): OcrItem[] => [
  item("Prepare", 0.04, 0.4),
  item("På Device", 0.18, 0.4, 0.04, 0.2),
  ...extra,
];
const printButton = item("Print plate", 0.95, 0.45, 0.04, 0.2);
const slicePlate = item("Slice plate", 0.87, 0.4, 0.04, 0.37);
const previewTab = item("Preview", 0.11, 0.4, 0.04, 0.2);

describe("locate", () => {
  test("needs Bambu Studio running", async () => {
    await expect(setup({ instances: [] }).studio.locate()).rejects.toMatchObject({
      code: "NO_INSTANCE",
      message: "Bambu Studio is not running",
    });
  });

  test("needs an instance that matches", async () => {
    await expect(setup().studio.locate({ pid: 99 })).rejects.toMatchObject({
      code: "NO_INSTANCE",
      message: "no Bambu Studio instance matches",
    });
  });

  test("refuses to guess between instances", async () => {
    const { studio } = setup({
      instances: [instance(11, PROJECT), instance(12, { ...PROJECT, name: "other" })],
    });
    await expect(studio.locate()).rejects.toMatchObject({ code: "AMBIGUOUS" });
  });

  test("picks by pid or by project, and its project window", async () => {
    const two = [instance(11, DIALOG, PROJECT), instance(12, { ...PROJECT, name: "other" })];
    expect(await setup({ instances: two }).studio.locate({ pid: 11 })).toEqual({ pid: 11, window: PROJECT });
    expect(await setup({ instances: two }).studio.locate({ project: "other" })).toMatchObject({ pid: 12 });
  });

  test("needs a project window, not only dialogs", async () => {
    await expect(setup({ instances: [instance(11, DIALOG)] }).studio.locate()).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});

describe("open", () => {
  test("refuses a file that isn't there", async () => {
    await expect(setup().studio.open("/p/none.3mf")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  test("opens it in Bambu Studio and waits for its window", async () => {
    let calls = 0;
    const runner = new FakeRunner({ open: "" });
    runner.existing.add("/p/my-plate.3mf");
    const { studio } = setup({
      runner,
      instances: () => (++calls < 3 ? [] : [instance(21, { ...PROJECT, name: "my-plate" })]),
    });
    expect(await studio.open("/p/my-plate.3mf")).toMatchObject({ pid: 21, window: { name: "my-plate" } });
    expect(runner.calls[0]?.args).toEqual(["-a", "/Applications/BambuStudio.app", "/p/my-plate.3mf"]);
  });

  test("uses an instance that already shows the project, when it opened the file as it is now", async () => {
    const runner = new FakeRunner({ stat: "900\n", ps: "   00:10\n" }); // the clock is at 1000 s
    runner.existing.add("/p/plate.3mf");
    const { studio, osa } = setup({ runner });
    expect(await studio.open("/p/plate.3mf")).toMatchObject({
      pid: 11,
      reused: true,
      window: { name: "plate" },
    });
    expect(runner.calls.map((c) => [c.cmd, ...c.args])).toEqual([
      ["stat", "-f", "%m", "/p/plate.3mf"],
      ["ps", "-o", "etime=", "-p", "11"],
    ]);
    expect(osa.named("close-window")).toEqual([]);
  });

  test.each([
    ["the file changed after the instance started", "995", "00:10"],
    ["the instance is older than a day's clock", "900", "1-02:03:04"],
    ["its age doesn't read", "900", "?"],
  ])("closes an instance showing the project and opens the file again when %s", async (_, stat, ps) => {
    let calls = 0;
    const runner = new FakeRunner({ stat, ps, open: "" });
    runner.existing.add("/p/plate.3mf");
    const { studio, osa } = setup({
      runner,
      osa: { "close-window": { closed: true } },
      instances: () => {
        calls += 1;
        if (calls <= 3) return [instance(11, PROJECT)];
        return calls === 4 ? [] : [instance(21, PROJECT)];
      },
    });
    expect(await studio.open("/p/plate.3mf")).toMatchObject({ pid: 21, reused: false });
    expect(osa.named("close-window")).toEqual([[11, "plate"]]);
    expect(runner.calls.map((c) => c.cmd)).toEqual(["stat", "ps", "open"]);
  });

  test("gives up when no window appears", async () => {
    const runner = new FakeRunner({ open: "" });
    runner.existing.add("/p/x.3mf");
    await expect(setup({ runner, instances: [] }).studio.open("/p/x.3mf", 2_000)).rejects.toMatchObject({
      code: "TIMEOUT",
    });
  });
});

describe("slice", () => {
  test("presses ⌘R and waits until Print plate turns green", async () => {
    const { studio, osa, screen } = setup({ osa: { keystroke: { ok: true } } });
    screen.ocrQueue.push(strip(slicePlate), strip(), strip(printButton), strip(printButton));
    screen.colourQueue.push(GREY, GREEN);
    expect(await studio.slice()).toEqual({ pid: 11, window: "plate", image: "/shot/5.png" });
    expect(osa.named("click")).toEqual([]); // Slice plate showed: already on Prepare or Preview
    expect(osa.named("keystroke")).toEqual([[11, "plate", "r", "command"]]);
    expect(screen.captures[0]).toEqual({ x: PROJECT.x, y: PROJECT.y, w: PROJECT.w, h: 80 });
    expect(screen.coloured[0]?.x).toBeCloseTo(printButton.x + printButton.w + 0.002);
    expect(screen.captures[4]).toEqual(PROJECT);
  });

  test("shows the Prepare tab first when the window is on the Device tab", async () => {
    const { studio, osa, screen, runner } = setup({
      osa: { keystroke: { ok: true }, click: { clicked: true } },
    });
    screen.ocrQueue.push(strip(), strip(printButton));
    screen.colourQueue.push(GREEN);
    expect(await studio.slice()).toMatchObject({ pid: 11, window: "plate" });
    const acts = osa.calls.filter((c) => c.name === "click" || c.name === "keystroke");
    expect(acts.map((c) => c.name)).toEqual(["click", "keystroke"]);
    const prepare = strip()[0] as OcrItem;
    expect(acts[0]?.args.slice(0, 6)).toEqual([11, "plate", PROJECT.x, PROJECT.y, PROJECT.w, PROJECT.h]);
    expect(acts[0]?.args[6]).toBeCloseTo(PROJECT.x + (prepare.x + prepare.w / 2) * PROJECT.w);
    expect(runner.slept).toContain(1_500);
    expect(screen.captures).toHaveLength(3); // the strip is read once for the tab, not again to click it
  });

  test("refuses an open dialog before clicking or pressing anything", async () => {
    const { studio, osa, screen } = setup({ instances: [instance(11, PROJECT, DIALOG)] });
    await expect(studio.slice({ pid: 11 })).rejects.toMatchObject({
      code: "WINDOWS",
      message: `expected only the window 'plate', found ["plate","Send print job"]`,
    });
    expect(osa.named("click")).toEqual([]);
    expect(osa.named("keystroke")).toEqual([]);
    expect(screen.captures).toEqual([]);
  });

  test("gives up when slicing doesn't finish", async () => {
    const { studio, screen } = setup({
      osa: { keystroke: { ok: true } },
      options: { sliceTimeoutMs: 1_500 },
    });
    screen.ocrQueue.push(strip(slicePlate), strip(), strip());
    await expect(studio.slice()).rejects.toMatchObject({ code: "TIMEOUT" });
  });
});

/** The AMS panel read on its own as nothing, and every colour sampled as the panel's grey. */
function quiet(screen: FakeScreen) {
  screen.ocrQueue.push([]);
  screen.coloursQueue.push((boxes) => boxes.map(() => GREY));
}

describe("status", () => {
  test("reads the Device tab when it is showing", async () => {
    const { studio, screen, osa } = setup();
    screen.ocrQueue.push(fixture("device-printing"));
    quiet(screen);
    const r = await studio.status();
    expect(r).toMatchObject({
      pid: 11,
      image: "/shot/1.png",
      status: { state: "preparing", job: "pcie-box-test-plate" },
    });
    expect(osa.named("click")).toEqual([]);
  });

  test("says plainly when the camera shows an old still, and how old", async () => {
    // The real Device tab during a print on 2026-12-02: its camera showed a still taken before the print.
    const runner = new FakeRunner();
    runner.clock = new Date(2026, 11, 2, 18, 38, 24).getTime();
    const { studio, screen } = setup({ runner });
    screen.ocrQueue.push(fixture("device-printing-a3"));
    quiet(screen);
    expect((await studio.status()).camera).toEqual({
      live: false,
      capturedAt: "2026-12-02 17:36:22",
      ageSeconds: 3722,
      note: "Not live: a still the camera took at 2026-12-02 17:36:22, 1 h 2 min ago. The bed may look different now.",
    });
  });

  test("reads the AMS and the print controls of a real Device tab in one colour sampling", async () => {
    const { studio, screen } = setup();
    screen.ocrQueue.push(fixture("device-printing-a3"), fixture("device-ams-a3"));
    screen.coloursQueue.push([...AMS_COLOURS, ...STRIP.pause]);
    const r = await studio.status();
    expect(r.ams).toEqual({
      slots: [
        { slot: "A1", material: "PLA", colour: "#000000" },
        { slot: "A2", material: "PLA", colour: "#FFFFFF" },
        { slot: "A3", material: "PLA", colour: "#F8F5F3" },
        { slot: "A4", material: "PETG", colour: "#EFF0EF" },
        { slot: "Ext", material: "?", colour: "#F9F9F9" },
      ],
      humidity: 29,
      feeding: ["A3"],
    });
    expect(r.status).toMatchObject({ state: "printing", pauseReason: null });
    // The AMS panel is read again on its own, cropped from the window's screenshot.
    expect(screen.crops).toEqual([
      { path: "/shot/1.png", box: expect.objectContaining({ h: expect.any(Number) }) },
    ]);
    expect(screen.crops[0]?.box.x).toBeCloseTo(0.6758, 3);
    expect(screen.colouredMany.map((b) => b.length)).toEqual([15 + 22]);
  });

  test("names the slots right with one empty and an AMS HT beside Ext, from the screen alone", async () => {
    // The capture whose reading once said A1 PLA, A2 PLA, A3 PETG, A4 ABS: the tree held nothing yet.
    const { studio, screen } = setup();
    screen.ocrQueue.push(fixture("device-finished-empty"), fixture("device-ams-empty"));
    screen.coloursQueue.push((boxes) => boxes.map(() => GREY));
    const r = await studio.status();
    expect(r.status).toMatchObject({ printer: "Workshop X2D", state: "finished", job: "bracket_plate_3" });
    expect(r.ams?.slots.map((s) => [s.slot, s.material])).toEqual([
      ["A1", "PLA"],
      ["A2", "EMPTY"],
      ["A3", "PLA"],
      ["A4", "PETG"],
      ["Ext", "PLA"],
    ]);
    expect(r.ams?.humidity).toBe(21);
    expect(r.sources.ams.slots).toBe("ocr");
  });

  test("calls a print paused when the resume control shows where pause usually is", async () => {
    // Unproven live: the printing capture, with the strip's colours from a green triangle painted over its pause.
    const { studio, screen } = setup();
    screen.ocrQueue.push(fixture("device-printing-a3"), fixture("device-ams-a3"));
    screen.coloursQueue.push([...AMS_COLOURS, ...STRIP.resume]);
    expect((await studio.status()).status).toMatchObject({
      state: "paused",
      stage: "Printing",
      pauseReason: null,
    });
  });

  test("reads the words of a pause with the control", async () => {
    const words = fixture("device-printing-a3").map((i) =>
      i.t === "Printing" ? { ...i, t: "Paused (filament ran out)" } : i,
    );
    const { studio, screen } = setup();
    screen.ocrQueue.push(words, fixture("device-ams-a3"));
    screen.coloursQueue.push([...AMS_COLOURS, ...STRIP.resume]);
    expect((await studio.status()).status).toMatchObject({
      state: "paused",
      pauseReason: "Paused (filament ran out)",
    });
  });

  test("doesn't call a finished print, or a panel with no job, paused", async () => {
    const finished = fixture("device-printing-a3").map((i) =>
      i.t === "Printing" ? { ...i, t: "Finished" } : i,
    );
    const a = setup();
    a.screen.ocrQueue.push(finished, []);
    a.screen.coloursQueue.push((boxes) => boxes.map((_, k) => STRIP.resume[k] ?? GREY));
    expect((await a.studio.status()).status.state).toBe("finished");
    const noJob = fixture("device-printing-a3").filter(
      (i) => !/gridfinity|^2 %$|^Printing$/.test(i.t) || i.y < 0.5,
    );
    const b = setup();
    b.screen.ocrQueue.push(noJob, []);
    b.screen.coloursQueue.push((boxes) => boxes.map((_, k) => STRIP.resume[k] ?? GREY));
    expect((await b.studio.status()).status).toMatchObject({ state: "unknown", job: null });
  });

  test("samples nothing without an AMS panel or the progress panel's lines", async () => {
    const { studio, screen } = setup();
    screen.ocrQueue.push([item("Camera", 0.13, 0.07), item("Printing Progress", 0.13, 0.58)]);
    const r = await studio.status();
    expect(r.ams).toBeNull();
    expect(screen.colouredMany).toEqual([]);
  });

  test("clicks the Device tab's label when it isn't", async () => {
    const { studio, screen, osa, runner } = setup({ osa: { click: { clicked: true } } });
    screen.ocrQueue.push([item("Prepare", 0.04, 0.03)], strip(), fixture("device-printing"));
    quiet(screen);
    expect((await studio.status({ pid: 11 })).status.state).toBe("preparing");
    const [args] = osa.named("click");
    expect(args?.slice(0, 6)).toEqual([11, "plate", PROJECT.x, PROJECT.y, PROJECT.w, PROJECT.h]);
    expect(args?.[6]).toBeCloseTo(PROJECT.x + 0.2 * PROJECT.w);
    expect(args?.[7]).toBeCloseTo(PROJECT.y + 0.5 * 80);
    expect(runner.slept).toContain(1_500);
  });

  test("finds the Device tab inside tabs that text recognition read as one item", async () => {
    const { studio, screen, osa } = setup({ osa: { click: { clicked: true } } });
    // Read from a real strip on 2026-12-02; the Device label itself sat at 0.185 to 0.229 of the width.
    const merged = item("• Preview Pà Device E Profect Calibratio", 0.108, 0.36, 0.27, 0.2);
    screen.ocrQueue.push(
      [item("Prepare", 0.04, 0.03)],
      [item("• Prepare", 0.04, 0.4), merged],
      fixture("device-printing"),
    );
    quiet(screen);
    expect((await studio.status()).status.state).toBe("preparing");
    const x = ((osa.named("click")[0]?.[6] as number) - PROJECT.x) / PROJECT.w;
    expect(x).toBeGreaterThan(0.185);
    expect(x).toBeLessThan(0.229);
  });

  test("reads the whole window for the tab when the strip alone reads as noise", async () => {
    const { studio, screen, osa } = setup({ osa: { click: { clicked: true } } });
    // From a real strip over the Home tab, 2026-12-02. A "Device" further down the window doesn't count.
    const noise = [item("• Prepare", 0.036, 0.52), item("Sà ovia E moget ® Canben", 0.153, 0.5, 0.185, 0.3)];
    const whole = [item("Device", 0.5, 0.5), item("Få Device", 0.17, 0.03, 0.04, 0.019)];
    screen.ocrQueue.push([item("Prepare", 0.04, 0.03)], noise, whole, fixture("device-printing"));
    quiet(screen);
    expect((await studio.status()).status.state).toBe("preparing");
    const [args] = osa.named("click");
    expect(args?.[6]).toBeCloseTo(PROJECT.x + 0.19 * PROJECT.w);
    expect(args?.[7]).toBeCloseTo(PROJECT.y + (0.03 + 0.0095) * PROJECT.h);
  });

  test("opens the Status page from the Device tab's menu when the tab shows another page", async () => {
    const { studio, screen, osa } = setup({ osa: { click: { clicked: true } } });
    const storage = [
      item("Status", 0.02, 0.104, 0.022, 0.012),
      item("Storage", 0.02, 0.141),
      item("Model", 0.19, 0.08),
    ];
    screen.ocrQueue.push([item("Prepare", 0.04, 0.03)], strip(), storage, fixture("device-printing"));
    quiet(screen);
    expect((await studio.status()).status.state).toBe("preparing");
    const clicks = osa.named("click");
    expect(clicks).toHaveLength(2);
    expect(clicks[1]?.[6]).toBeCloseTo(PROJECT.x + 0.031 * PROJECT.w);
    expect(clicks[1]?.[7]).toBeCloseTo(PROJECT.y + 0.11 * PROJECT.h);
  });

  test("gives back what it read when the Device tab shows neither", async () => {
    const { studio, screen, osa } = setup({ osa: { click: { clicked: true } } });
    screen.ocrQueue.push([item("Prepare", 0.04, 0.03)], strip(), [item("Update", 0.02, 0.176)]);
    quiet(screen);
    expect((await studio.status()).status.state).toBe("unknown");
    expect(osa.named("click")).toHaveLength(1);
  });

  test("needs to find that tab", async () => {
    const { studio, screen } = setup();
    screen.ocrQueue.push(
      [item("Prepare", 0.04, 0.03)],
      [item("Prepare", 0.04, 0.4)],
      [item("Prepare", 0.04, 0.01)],
    );
    quiet(screen);
    await expect(studio.status()).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  test("shows the window before every screenshot", async () => {
    const { studio, screen, osa } = setup({ osa: { reveal: { raised: true, shown: true } } });
    screen.ocrQueue.push(fixture("device-printing"));
    quiet(screen);
    await studio.status();
    expect(osa.named("reveal")).toEqual([[11, "plate"]]);
    expect(osa.calls.map((c) => c.name)).toEqual(["instances", "reveal", "ax-text"]);
  });

  test("refuses to read a window it can't bring on screen", async () => {
    const { studio, screen } = setup({ osa: { reveal: { raised: true, shown: false } } });
    await expect(studio.status()).rejects.toMatchObject({
      code: "HIDDEN",
      message: 'Bambu Studio\'s window "plate" is not on screen',
    });
    expect(screen.captures).toEqual([]);
  });
});

describe("status from accessibility", () => {
  const ax = (items = axFixture().items, complete = true) => ({ "ax-text": { items, complete } });
  const live = () => fixture("device-printing-58");

  test("reads an idle printer with no job as idle, from the tree (issue #29)", async () => {
    const { studio, screen } = setup({ osa: ax(axFixture("device-idle").items) });
    screen.ocrQueue.push(fixture("device-idle"));
    quiet(screen);
    const r = await studio.status();
    expect(r.status).toMatchObject({ printer: "Workshop X2D", state: "idle", job: null, percent: null });
    expect(r.sources.status.state).toBe("ax");
  });

  test("reads the progress panel, the AMS's slots and the temperatures from the tree, the rest from the screen", async () => {
    const { studio, screen, osa } = setup({ osa: ax() });
    screen.ocrQueue.push(live(), fixture("device-ams-a3"));
    screen.coloursQueue.push([...AMS_COLOURS, ...STRIP.pause]);
    const r = await studio.status();
    expect(osa.named("ax-text")).toEqual([[11, "plate"]]);
    expect(r.status).toEqual({
      printer: "Workshop X2D",
      state: "printing",
      job: "gridfinity-tray-6x5-x1",
      stage: "Printing",
      percent: 58,
      layer: { current: 33, total: 185 },
      remaining: "2h54min",
      finish: "00:37 +1",
      pauseReason: null,
      cameraLive: false,
      cameraCapturedAt: "2026-12-02 17:36:22",
    });
    expect(r.temperatures.map((t) => t.name)).toEqual(["nozzle L", "nozzle R", "bed", "chamber"]);
    expect(r.ams).toEqual({
      slots: [
        { slot: "A1", material: "PLA", colour: "#000000" },
        { slot: "A2", material: "PLA", colour: "#FFFFFF" },
        { slot: "A3", material: "PLA", colour: "#F8F5F3" },
        { slot: "A4", material: "PETG", colour: "#EFF0EF" },
        { slot: "Ext", material: "?", colour: "#F9F9F9" },
      ],
      humidity: 29,
      feeding: ["A3"],
    });
    expect(r.sources).toEqual({
      status: {
        printer: "ocr",
        state: "ax",
        job: "ax",
        stage: "ax",
        percent: "ax",
        layer: "ax",
        remaining: "ax",
        finish: "ax+ocr",
        pauseReason: "ax",
        cameraLive: "ocr",
        cameraCapturedAt: "ocr",
      },
      ams: { slots: "ax", colours: "pixels", humidity: "ocr", feeding: "pixels" },
      temperatures: "ax",
    });
    expect(screen.colouredMany.map((b) => b.length)).toEqual([15 + 22]);
  });

  test("samples each slot where text recognition's word on it would have put the sample, within a few points", async () => {
    const a = setup({ osa: ax() });
    a.screen.ocrQueue.push(live(), fixture("device-ams-a3"));
    a.screen.coloursQueue.push((boxes) => boxes.map(() => GREY));
    await a.studio.status();
    const b = setup();
    b.screen.ocrQueue.push(live(), fixture("device-ams-a3"));
    b.screen.coloursQueue.push((boxes) => boxes.map(() => GREY));
    await b.studio.status();
    const [byAx, byOcr] = [a.screen.colouredMany[0] ?? [], b.screen.colouredMany[0] ?? []];
    expect(byAx).toHaveLength(byOcr.length);
    byAx.forEach((box, k) => {
      const other = byOcr[k] as (typeof byOcr)[number];
      // The words were read in the 17:52 capture of the same window; PETG's sat 3.5 points left of its swatch's middle.
      expect(Math.abs(box.x - other.x) * PROJECT.w).toBeLessThan(4);
      expect(Math.abs(box.y - other.y) * PROJECT.h).toBeLessThan(1);
    });
  });

  test("reads everything from the screen when the tree can't be read, or was read only in part", async () => {
    for (const osa of [{ "ax-text": new Error("BSM_WINDOWS: no window") }, ax(undefined, false)]) {
      const { studio, screen } = setup({ osa });
      screen.ocrQueue.push(live(), fixture("device-ams-a3"));
      screen.coloursQueue.push([...AMS_COLOURS, ...STRIP.pause]);
      const r = await studio.status();
      expect(r.status).toMatchObject({ state: "printing", finish: "00:38 +1" });
      expect(r.temperatures).toEqual([]);
      expect(r.sources).toMatchObject({
        status: { job: "ocr", finish: "ocr", state: "ocr" },
        ams: { slots: "ocr", colours: "pixels", humidity: "ocr", feeding: "pixels" },
        temperatures: "none",
      });
    }
  });

  test("calls a print paused by the resume control's tooltip or its colours, and says which", async () => {
    const resumeTip = axFixture().items.map((i) => (i.help === "Pause" ? { ...i, help: "Resume" } : i));
    const run = async (osa: Record<string, unknown>, strip: Rgb[]) => {
      const { studio, screen } = setup({ osa });
      screen.ocrQueue.push(live(), fixture("device-ams-a3"));
      screen.coloursQueue.push([...AMS_COLOURS, ...strip]);
      const r = await studio.status();
      return [r.status.state, r.sources.status.state];
    };
    expect(await run(ax(resumeTip), STRIP.pause)).toEqual(["paused", "ax"]);
    expect(await run(ax(resumeTip), STRIP.resume)).toEqual(["paused", "ax+pixels"]);
    expect(await run({}, STRIP.resume)).toEqual(["paused", "pixels"]);
    expect(await run(ax(), STRIP.pause)).toEqual(["printing", "ax"]);
  });

  test("places the AMS panel by the tree's Auto-refill button when text recognition missed it", async () => {
    const { studio, screen } = setup({ osa: ax() });
    screen.ocrQueue.push(
      live().filter((i) => i.t !== "Auto-refill"),
      fixture("device-ams-a3"),
    );
    screen.coloursQueue.push((boxes) => boxes.map(() => GREY));
    const r = await studio.status();
    // The tree's frame is the whole button, 9 points left of its label: the crop starts that much further left.
    expect(screen.crops[0]?.box.x).toBeCloseTo((-584 - 30 - PROJECT.x) / PROJECT.w, 6);
    expect(r.ams?.humidity).toBe(29);
  });

  test("has no AMS, and says so, when neither reading shows one", async () => {
    const { studio, screen } = setup({ osa: ax(axFixture().items.filter((i) => !i.web)) });
    screen.ocrQueue.push(live().filter((i) => i.t !== "Auto-refill"));
    screen.coloursQueue.push((boxes) => boxes.map(() => GREY));
    const r = await studio.status();
    expect(r.ams).toBeNull();
    expect(r.sources.ams).toEqual({ slots: "none", colours: "none", humidity: "none", feeding: "none" });
    expect(r.sources.temperatures).toBe("none");
    expect(r.status.job).toBe("gridfinity-tray-6x5-x1");
  });
});

describe("snapshot", () => {
  test("presses play on an old still, at the button it found, waits for the stream, and crops the camera view", async () => {
    // The real 2026-12-01 reading says "Non-live image"; the colours are jxa/colour.js's of the real button.
    const { studio, screen, osa, runner } = setup({ osa: { click: { clicked: true } } });
    runner.clock = new Date(2026, 11, 1, 14, 22, 26).getTime();
    screen.ocrQueue.push(fixture("device-printing"), fixture("device-printing"));
    screen.coloursQueue.push(CAMERA_BUTTON.cross, CAMERA_BUTTON.button);
    const r = await studio.snapshot();
    expect(r).toEqual({
      pid: 11,
      capturedAt: "2026-12-01 14:21:41",
      camera: {
        live: false,
        capturedAt: "2026-12-01 14:21:41",
        ageSeconds: 51, // the clock moved six seconds while it waited
        note: "Not live: a still the camera took at 2026-12-01 14:21:41, 51 s ago. The bed may look different now.",
      },
      play: {
        pressed: true,
        why: "Bambu Studio said the view is closed or a still, and its play button was found",
      },
      image: "/crop/1.png",
    });
    const clicks = osa.named("click");
    expect(clicks).toHaveLength(1);
    expect(clicks[0]?.slice(0, 6)).toEqual([11, "plate", PROJECT.x, PROJECT.y, PROJECT.w, PROJECT.h]);
    // At the disc's middle, measured on the capture at 0.3950, 0.3089 of the window.
    expect(clicks[0]?.[6]).toBeCloseTo(PROJECT.x + 0.395 * PROJECT.w, -1);
    expect(clicks[0]?.[7]).toBeCloseTo(PROJECT.y + 0.309 * PROJECT.h, -1);
    expect(runner.slept).toContain(6_000);
    const box = screen.crops[0]?.box;
    expect(box?.x).toBeCloseTo(0.134, 2);
    expect(box?.w).toBeGreaterThan(0.5);
    expect(box?.h).toBeGreaterThan(0.4);
  });

  test("presses play when the live view closed itself", async () => {
    const closed = [
      ...fixture("device-printing").filter((i) => !/Non-live|Captured/.test(i.t)),
      item("Temporarily closed because there is no activity", 0.15, 0.5),
    ];
    const { studio, screen, osa } = setup({ osa: { click: { clicked: true } } });
    screen.ocrQueue.push(closed, [item("Camera", 0.13, 0.07, 0.03, 0.01), item("• Live", 0.14, 0.1)]);
    screen.coloursQueue.push(CAMERA_BUTTON.cross, CAMERA_BUTTON.button);
    expect((await studio.snapshot()).play.pressed).toBe(true);
    expect(osa.named("click")).toHaveLength(1);
  });

  test("points to the printer's own camera when a person set it up", async () => {
    const runner = new FakeRunner();
    runner.envs["BAMBU_STUDIO_MCP_CAMERA_HOST"] = "192.0.2.10";
    const { studio, screen } = setup({ runner });
    screen.ocrQueue.push(fixture("device-printing-a3"));
    expect((await studio.snapshot()).camera.note).toContain("use bambu_camera (CLI: camera)");
    const plain = setup();
    plain.screen.ocrQueue.push(fixture("device-printing-a3"));
    expect((await plain.studio.snapshot()).camera.note).not.toContain("bambu_camera");
  });

  test("reports a still whose words text recognition lost without pressing anything", async () => {
    // The real Device tab of 2026-12-02 read "tured at 2026-12-02 17:36:22", not "Non-live image": the time is
    // read, and the image reported as a still, but the play button is only ever pressed on Bambu Studio's words.
    const { studio, screen, osa } = setup();
    screen.ocrQueue.push(fixture("device-printing-a3"));
    const r = await studio.snapshot();
    expect(osa.named("click")).toEqual([]);
    expect(screen.colouredMany).toEqual([]);
    expect(r.capturedAt).toBe("2026-12-02 17:36:22");
    expect(r.camera.live).toBe(false);
    expect(r.play).toEqual({ pressed: false, why: "Bambu Studio doesn't say the view is closed or a still" });
  });

  describe("never presses play", () => {
    async function refused(items: OcrItem[], colours: Rgb[][] = []) {
      const { studio, screen, osa, runner } = setup({ osa: { click: { clicked: true } } });
      runner.clock = new Date(2026, 11, 1, 15, 21, 41).getTime();
      screen.ocrQueue.push(items);
      screen.coloursQueue.push(...colours);
      const r = await studio.snapshot();
      expect(osa.named("click")).toEqual([]);
      // The still is still reported, with its age.
      expect(r.camera.note).toBe(
        "Not live: a still the camera took at 2026-12-01 14:21:41, 1 h 0 min ago. The bed may look different now.",
      );
      expect(r.play.pressed).toBe(false);
      return r.play.why;
    }

    test("when the pixels at the picture's middle aren't a disc", async () => {
      const grey = Array<Rgb>(94).fill([100, 101, 101]);
      expect(await refused(fixture("device-printing"), [grey])).toBe(
        "no play button at the camera picture's middle",
      );
    });

    test("when a disc is there but isn't the button: no triangle, or no edge", async () => {
      const [, ...rings] = CAMERA_BUTTON.button;
      expect(await refused(fixture("device-printing"), [CAMERA_BUTTON.cross, [[56, 56, 56], ...rings]])).toBe(
        "what is at the camera picture's middle doesn't look like the play button",
      );
    });

    test("when the button found falls in the no-go zone over the print controls", async () => {
      // Edited from the real reading: the Printing Progress header moved up to 0.205 of the window, so the zone
      // 80 points above it reaches the button, which still fits inside the picture.
      const shifted = fixture("device-printing").map((i) =>
        i.t === "Printing Progress" ? { ...i, y: 0.205 } : i,
      );
      expect(await refused(shifted, [CAMERA_BUTTON.cross, CAMERA_BUTTON.button])).toBe(
        "the button found is too close to the print controls",
      );
    });

    test("when the button found isn't inside the camera picture", async () => {
      // Edited: the Control label read far left, so the picture is too narrow for the button found.
      const narrow = fixture("device-printing").map((i) => (i.t === "Control" ? { ...i, x: 0.17 } : i));
      expect(await refused(narrow, [CAMERA_BUTTON.cross, CAMERA_BUTTON.button])).toBe(
        "the button found isn't inside the camera picture",
      );
    });

    test("when the camera panel's edges aren't read", async () => {
      const noControl = fixture("device-printing").filter((i) => i.t !== "Control");
      expect(await refused(noControl)).toContain("camera panel's edges aren't read");
    });

    test("when the Printing Progress header isn't read while a job shows", async () => {
      const noHeader = fixture("device-printing").filter((i) => i.t !== "Printing Progress");
      expect(noHeader.some((i) => i.t === "pcie-box-test-plate")).toBe(true);
      expect(await refused(noHeader)).toContain("Printing Progress header isn't read");
    });
  });

  test("falls back to the usual layout without those panels", async () => {
    const { studio, screen } = setup();
    screen.ocrQueue.push([item("Camera", 0.13, 0.07, 0.03, 0.01)]);
    await studio.snapshot();
    expect(screen.crops[0]?.box).toEqual({
      x: 0.13,
      y: 0.085,
      w: 0.66 - 0.13 - 0.01,
      h: 0.56 - 0.085 - 0.02,
    });
  });

  test("needs the camera view", async () => {
    const { studio, screen } = setup();
    screen.ocrQueue.push([item("Printing Progress", 0.13, 0.58)]);
    await expect(studio.snapshot()).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

const sendOsa = {
  keystroke: { ok: true },
  "wait-window": (args: ReadonlyArray<string | number>) =>
    args[2] === "appear" ? { done: true, window: DIALOG } : { done: true, window: null },
  click: { clicked: true },
};

/** The screens a preview reads when the printer is free: the Device tab, the strip there (no Print plate),
 * the strip with the Preview tab, the strip with an enabled Print plate, then the dialog. */
function freePreview(screen: FakeScreen, dialogItems: OcrItem[] = fixture("send-dialog")) {
  screen.ocrQueue.push(
    fixture("device-canceled"),
    strip(),
    strip(previewTab),
    strip(printButton),
    dialogItems,
  );
  screen.colourQueue.push(GREEN);
}

async function previewed(s: Setup = {}, dialogItems: OcrItem[] = fixture("send-dialog")) {
  const t = setup({
    ...s,
    osa: { ...sendOsa, "close-window": { closed: true }, ...s.osa },
    instances: s.instances ?? [instance(11, PROJECT, DIALOG)],
  });
  freePreview(t.screen, dialogItems);
  const preview = await t.studio.preview();
  return { ...t, preview };
}

describe("preview with slots", () => {
  test("goes on when the dialog maps the slots asked", async () => {
    const t = setup({
      osa: { ...sendOsa, "close-window": { closed: true } },
      instances: [instance(11, PROJECT, DIALOG)],
    });
    freePreview(t.screen, fixture("send-dialog-a3"));
    const p = await t.studio.preview({}, { slots: ["a3"] });
    expect(p.dialog.filaments).toEqual([{ nozzle: "main", material: "PLA", slot: "A3" }]);
    expect(t.runner.files.has(`/state/preview-${p.token}.json`)).toBe(true);
  });

  test("refuses, closes the dialog and keeps no token when it maps another spool", async () => {
    // The real dialog of 2026-12-02 maps PLA to A3; asked for A2.
    const t = setup({ osa: { ...sendOsa, "close-window": { closed: true } } });
    freePreview(t.screen, fixture("send-dialog-a3"));
    await expect(t.studio.preview({}, { slots: ["A2"] })).rejects.toMatchObject({
      code: "MISMATCH",
      message: "slots: asked for A2, but the dialog maps PLA (main nozzle) to A3",
      hint: expect.stringContaining("slot-colour"),
    });
    expect(t.osa.named("close-window")).toEqual([[11, "Send print job"]]);
    expect([...t.runner.files.keys()].filter((k) => k.includes("preview-"))).toEqual([]);
  });

  test.each([[[]], [["Z9"]], [["A3", "A5"]]])("refuses slots %j before touching anything", async (slots) => {
    const { studio, osa } = setup({ osa: sendOsa });
    await expect(studio.preview({}, { slots })).rejects.toMatchObject({ code: "USAGE" });
    expect(osa.calls).toEqual([]);
  });
});

describe("slotColour", () => {
  function amsSetup(colours = AMS_COLOURS, ams: OcrItem[] = fixture("device-ams-a3")) {
    const t = setup();
    t.screen.ocrQueue.push(fixture("device-printing-a3"), ams);
    t.screen.coloursQueue.push([...colours, ...STRIP.pause]);
    return t;
  }

  test("gives a slot's swatch colour, and names the slots close to it", async () => {
    const r = await amsSetup().studio.slotColour("a3");
    expect(r).toEqual({
      pid: 11,
      slot: "A3",
      material: "PLA",
      colour: "#F8F5F3",
      near: [{ slot: "A2", material: "PLA", colour: "#FFFFFF" }],
      note: 'Give the project filament the colour #F8F5F3 and the material PLA so Bambu Studio maps it to A3, slice again, and check with preview\'s slots ["A3"]. A2 (#FFFFFF) is close in colour: the exact colour matters.',
    });
  });

  test("says nothing of close slots when there are none, and names several", async () => {
    expect((await amsSetup().studio.slotColour("A1")).note).not.toContain("close in colour");
    const pale = AMS_COLOURS.map((c, k) => (k === 0 ? ([250, 250, 250] as const) : c));
    expect((await amsSetup(pale).studio.slotColour("A3")).note).toContain(
      "A1 (#FAFAFA), A2 (#FFFFFF) are close",
    );
  });

  test("refuses a name that isn't a slot, before reading anything", async () => {
    const t = setup();
    await expect(t.studio.slotColour("Z9")).rejects.toMatchObject({ code: "USAGE" });
    expect(t.osa.calls).toEqual([]);
  });

  test("takes a one-slot AMS HT's slot by its letter, as status names it", async () => {
    const t = setup({ osa: { "ax-text": { items: axFixture("device-printing-ht").items, complete: true } } });
    t.screen.ocrQueue.push(fixture("device-printing-58"), fixture("device-ams-a3"));
    t.screen.coloursQueue.push((boxes) => boxes.map(() => GREY));
    expect(await t.studio.slotColour("a")).toMatchObject({ slot: "A", material: "ABS", near: [] });
  });

  test("refuses an empty slot: there is no filament in it to match", async () => {
    await expect(
      amsSetup(AMS_COLOURS, fixture("device-ams-empty")).studio.slotColour("A2"),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "slot A2 is empty: there is no filament in it to match",
    });
  });

  test("refuses a slot the panel doesn't show, or no panel", async () => {
    await expect(amsSetup().studio.slotColour("B1")).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "the Device tab shows no slot B1: it reads the slots A1, A2, A3, A4, Ext",
    });
    await expect(amsSetup([], []).studio.slotColour("A1")).rejects.toMatchObject({
      message: "the Device tab shows no slot A1: it reads the slots none",
    });
    const t = setup();
    t.screen.ocrQueue.push([item("Camera", 0.13, 0.07)]);
    await expect(t.studio.slotColour("A1")).rejects.toMatchObject({
      message: "the Device tab shows no slot A1: it reads no AMS panel",
    });
  });
});

describe("preview", () => {
  test("checks the printer is free, opens the dialog by clicking Print plate, and keeps it for send", async () => {
    const { studio, osa, screen, runner } = setup({ osa: sendOsa });
    freePreview(screen);
    const p = await studio.preview();
    expect(osa.named("keystroke")).toEqual([]);
    const clicks = osa.named("click");
    expect(clicks).toHaveLength(2);
    expect(clicks[0]?.[6]).toBeCloseTo(PROJECT.x + (previewTab.x + previewTab.w / 2) * PROJECT.w);
    expect(clicks[1]?.slice(0, 6)).toEqual([11, "plate", PROJECT.x, PROJECT.y, PROJECT.w, PROJECT.h]);
    expect(clicks[1]?.[6]).toBeCloseTo(PROJECT.x + (printButton.x + printButton.w / 2) * PROJECT.w);
    expect(screen.captures[0]).toEqual(PROJECT); // the Device tab, read before anything else
    expect(p).toMatchObject({ pid: 11, image: "/shot/5.png", dialog: { job: "pcie-box-test-plate" } });
    expect(screen.captures[4]).toEqual({ x: DIALOG.x, y: DIALOG.y, w: DIALOG.w, h: DIALOG.h });
    expect(runner.slept).toContain(1_500);
    expect(JSON.parse(runner.files.get(`/state/preview-${p.token}.json`) ?? "{}")).toMatchObject({
      pid: 11,
      printer: "canceled",
    });
  });

  test("refuses while a print runs, before opening anything", async () => {
    const { studio, osa, screen } = setup({ osa: sendOsa });
    screen.ocrQueue.push(fixture("device-printing"));
    await expect(studio.preview()).rejects.toMatchObject({
      code: "PRINTER_BUSY",
      message: expect.stringContaining("the printer is preparing (pcie-box-test-plate,"),
    });
    expect(osa.named("click")).toEqual([]);
    expect(osa.named("wait-window")).toEqual([]);
  });

  test("refuses while the printer downloads a job, which shows no percentage", async () => {
    const { studio, osa, screen } = setup({ osa: sendOsa });
    screen.ocrQueue.push(fixture("device-downloading"));
    await expect(studio.preview()).rejects.toMatchObject({
      code: "PRINTER_BUSY",
      message: "the printer is preparing (gridfinity-tray-6x5-x1, Downloading... (100%))",
    });
    expect(osa.named("click")).toEqual([]);
  });

  test("refuses a paused print too, even when its job's name didn't read", async () => {
    const { studio, osa, screen } = setup({ osa: sendOsa });
    screen.ocrQueue.push([
      item("Camera", 0.2, 0.07),
      item("Printing Progress", 0.13, 0.58),
      item("42 %", 0.205, 0.634),
      item("Paused", 0.205, 0.67),
    ]);
    await expect(studio.preview()).rejects.toMatchObject({
      code: "PRINTER_BUSY",
      message: "the printer is paused (a job, 42 %)",
    });
    expect(osa.named("click")).toEqual([]);
  });

  test("refuses when it can't read the printer's state: fail closed", async () => {
    const { studio, osa, screen } = setup({ osa: sendOsa });
    screen.ocrQueue.push([item("Camera", 0.2, 0.07)]);
    await expect(studio.preview()).rejects.toMatchObject({
      code: "PRINTER_BUSY",
      message: "can't confirm the printer is free: its Device tab shows no state",
    });
    expect(osa.named("click")).toEqual([]);
  });

  test("goes ahead for an idle printer with no job, which only the accessibility tree tells apart (issue #29)", async () => {
    const { studio, osa, screen, runner } = setup({
      osa: { ...sendOsa, "ax-text": axFixture("device-idle") },
    });
    screen.ocrQueue.push(
      fixture("device-idle"),
      strip(),
      strip(previewTab),
      strip(printButton),
      fixture("send-dialog"),
    );
    screen.colourQueue.push(GREEN);
    const p = await studio.preview();
    expect(osa.named("ax-text")).toEqual([[11, "plate"]]);
    expect(osa.named("click")).toHaveLength(2);
    expect(JSON.parse(runner.files.get(`/state/preview-${p.token}.json`) ?? "{}")).toMatchObject({
      printer: "idle",
    });
  });

  test.each([
    { label: "can't be read in full", answer: { ...axFixture("device-idle"), complete: false } },
    {
      label: "shows the stop control enabled",
      answer: {
        complete: true,
        items: axFixture("device-idle").items.map((i) => (i.help === "Stop" ? { ...i, enabled: true } : i)),
      },
    },
  ])("still refuses that screen when the tree $label", async ({ answer }) => {
    const { studio, osa, screen } = setup({ osa: { ...sendOsa, "ax-text": answer } });
    screen.ocrQueue.push(fixture("device-idle"));
    await expect(studio.preview()).rejects.toMatchObject({
      code: "PRINTER_BUSY",
      message: "can't confirm the printer is free: its Device tab shows no state",
    });
    expect(osa.named("click")).toEqual([]);
  });

  test("takes nothing but idle from the tree: a cancel it shows, where the words say nothing, still refuses", async () => {
    const items = axFixture("device-idle").items;
    const canceled: AxItem = { ...(items[0] as AxItem), t: "The task was canceled.", x: 456, y: 960, w: 150 };
    const { studio, osa, screen } = setup({
      osa: { ...sendOsa, "ax-text": { complete: true, items: [...items, canceled] } },
    });
    screen.ocrQueue.push(fixture("device-idle"));
    await expect(studio.preview()).rejects.toMatchObject({
      code: "PRINTER_BUSY",
      message: "can't confirm the printer is free: its Device tab shows no state",
    });
    expect(osa.named("ax-text")).toEqual([[11, "plate"]]);
  });

  test("reads the tree only when the words say nothing", async () => {
    const { studio, osa, screen } = setup({ osa: { ...sendOsa, "ax-text": axFixture("device-idle") } });
    screen.ocrQueue.push(fixture("device-printing"));
    await expect(studio.preview()).rejects.toMatchObject({ code: "PRINTER_BUSY" });
    expect(osa.named("ax-text")).toEqual([]);
  });

  test("closes a send dialog that is already open, so the Device tab can be read first", async () => {
    const { osa } = await previewed();
    expect(osa.named("close-window")).toEqual([[11, "Send print job"]]);
    expect(osa.calls.findIndex((c) => c.name === "close-window")).toBeLessThan(
      osa.calls.findIndex((c) => c.name === "click"),
    );
  });

  test("goes on when the instance can't be read again", async () => {
    let calls = 0;
    const t = setup({ osa: sendOsa, instances: () => (++calls === 1 ? [instance(11, PROJECT)] : []) });
    freePreview(t.screen);
    await t.studio.preview();
    expect(t.osa.named("click")).toHaveLength(2);
  });

  test.each([
    {
      label: "grey",
      ocr: [fixture("device-canceled"), strip(printButton), strip(previewTab), strip(printButton)],
      colour: [GREY, GREY],
    },
    { label: "missing", ocr: [fixture("device-canceled"), strip(), strip(previewTab), strip()], colour: [] },
  ])("refuses when the plate isn't sliced: Print plate $label", async ({ ocr, colour }) => {
    const { studio, osa, screen } = setup({ osa: sendOsa });
    screen.ocrQueue.push(...ocr);
    screen.colourQueue.push(...colour);
    await expect(studio.preview()).rejects.toMatchObject({ code: "NOT_READY" });
    expect(osa.named("click")).toHaveLength(1); // the Preview tab, never the button
  });

  test.each([
    { done: false, windows: [] },
    { done: true, window: null },
  ])("gives up when the dialog doesn't open (%o)", async (answer) => {
    const { studio, screen } = setup({ osa: { click: { clicked: true }, "wait-window": answer } });
    screen.ocrQueue.push(fixture("device-canceled"), strip(printButton));
    screen.colourQueue.push(GREEN);
    await expect(studio.preview()).rejects.toMatchObject({ code: "TIMEOUT" });
  });
});

const wtext = (t: string, x = PROJECT.x + 400, y = PROJECT.y + 300, w = 100, h = 20): WebItem => ({
  role: "text",
  t,
  x,
  y,
  w,
  h,
});
const printHistory = wtext("Print History", PROJECT.x + 50, PROJECT.y + 1204, 90, 20);
const menu = (
  items: WebItem[] = [wtext("Library", PROJECT.x + 50, PROJECT.y + 174), printHistory],
): WebArea => ({
  name: "homepage",
  x: PROJECT.x,
  y: PROJECT.y + 68,
  w: 224,
  h: 1222,
  items,
});
const content = (items: WebItem[]): WebArea => ({
  name: "",
  x: PROJECT.x + 224,
  y: PROJECT.y + 68,
  w: 1642,
  h: 1222,
  items,
});
const back: WebItem = { role: "button", t: "return", x: PROJECT.x + 284, y: PROJECT.y + 88, w: 78, h: 36 };
const card = (title: string, started: string, result: string, own = false): WebItem[] => [
  ...(own ? [wtext("Gcode")] : []),
  wtext(title),
  wtext("30min"),
  wtext("Workshop X2D(X2D)"),
  wtext("Plate 1"),
  wtext(`(${started})`),
  wtext(result),
];
const list = (...extra: WebItem[]): WebArea =>
  content([
    wtext("Print History"),
    ...card("storage-bin-x2", "2026/12/02 10:12", "Success", true),
    ...card("Desk Cable Clip", "2026/11/30 08:41", "Canceled"),
    ...extra,
  ]);
const done = wtext("No more data");

function historySetup(pages: Array<WebArea[]>, options: Partial<StudioOptions> = {}) {
  let n = 0;
  const t = setup({
    osa: {
      click: { clicked: true },
      "web-text": () => ({ areas: pages[Math.min(n++, pages.length - 1)] }),
    },
    options,
  });
  return t;
}

describe("history", () => {
  test("shows Home by its house icon, opens Print History, backs out of a print's page and reads the list", async () => {
    const panel = content([wtext("210"), wtext("/")]); // the Device tab's own small web page
    const { studio, screen, osa } = historySetup([
      [panel],
      [menu(), content([back, wtext("Model Name")])],
      [menu(), content([back, wtext("Model Name")])],
      [menu(), list(done)],
    ]);
    screen.ocrQueue.push(strip());
    const r = await studio.history({ pid: 11 });
    expect(r).toMatchObject({ pid: 11, total: 2, complete: true, matched: 2 });
    expect(r.entries.map((e) => [e.title, e.own, e.started, e.result])).toEqual([
      ["storage-bin-x2", true, "2026-12-02 10:12", "success"],
      ["Desk Cable Clip", false, "2026-11-30 08:41", "canceled"],
    ]);
    const clicks = osa.named("click");
    expect(clicks).toHaveLength(3);
    // The house icon: 40 % of the way to Prepare's label (x 0.04 of the strip), on its line.
    expect(clicks[0]?.[6]).toBeCloseTo(PROJECT.x + 0.4 * 0.04 * PROJECT.w);
    expect(clicks[0]?.[7]).toBeCloseTo(PROJECT.y + (0.4 + 0.01) * 80);
    expect(clicks[1]?.slice(6)).toEqual([printHistory.x + 45, printHistory.y + 10]);
    expect(clicks[2]?.slice(6)).toEqual([back.x + 39, back.y + 18]);
  });

  test("uses the Home tab already showing, and keeps the prints that have every word, up to a limit", async () => {
    const spare = card("Spare part", "2026/11/29 09:00", "").filter((i) => i.t !== ""); // a card with no result
    const pages = [[menu()], [menu(), list(...spare, done)]];
    const all = await historySetup(pages).studio.history({}, { query: "  WORKSHOP plate  ", limit: 1 });
    expect(all).toMatchObject({ total: 3, matched: 3 });
    expect(all.entries).toHaveLength(1);
    const maker = await historySetup(pages).studio.history({}, { query: "makerworld" });
    expect(maker.entries.map((e) => e.title)).toEqual(["Desk Cable Clip", "Spare part"]);
    const spareOne = await historySetup(pages).studio.history({}, { query: "spare" });
    expect(spareOne.entries).toEqual([expect.objectContaining({ title: "Spare part", result: null })]);
    const own = await historySetup(pages).studio.history({}, { query: "own 2026-12-02" });
    expect(own.entries.map((e) => e.title)).toEqual(["storage-bin-x2"]);
    const none = await historySetup(pages).studio.history({}, { query: "failed" });
    expect(none).toMatchObject({ matched: 0, entries: [] });
  });

  test("waits for a new instance's Home pages, both titled homepage there, and tells them apart by place", async () => {
    const both = { ...list(done), name: "homepage" };
    const { studio, screen } = historySetup([[], [], [menu(), both]]);
    screen.ocrQueue.push(strip());
    expect(await studio.history()).toMatchObject({ total: 2, complete: true });
  });

  test("reads nothing from Home pages that went away, and goes on waiting", async () => {
    const r = await historySetup([[menu()], [], [menu()], [menu(), list(done)]]).studio.history();
    expect(r).toMatchObject({ total: 2, complete: true });
  });

  test("takes a list that stopped growing as all there is, and says it may not be", async () => {
    const r = await historySetup([[menu(), list()]]).studio.history();
    expect(r).toMatchObject({ total: 2, complete: false });
  });

  test("returns what loaded when time runs out, and fails when nothing did", async () => {
    let n = 0;
    const growing = setup({
      osa: {
        click: { clicked: true },
        "web-text": () => ({
          areas: [menu(), n++ % 2 === 0 ? list() : list(...card("Third", "2026/11/29 09:00", "Success"))],
        }),
      },
    });
    expect(await growing.studio.history()).toMatchObject({ complete: false });
    await expect(historySetup([[menu(), content([])]]).studio.history()).rejects.toMatchObject({
      code: "TIMEOUT",
      message: "the Print History page didn't load",
    });
  });

  test("needs Print History in the Home tab's menu", async () => {
    await expect(historySetup([[menu([wtext("Library")])]]).studio.history()).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "the Home tab's menu has no Print History",
    });
  });

  test("needs the Prepare tab to find the house icon, and Home to show once it is clicked", async () => {
    const noPrepare = historySetup([[]]);
    noPrepare.screen.ocrQueue.push([item("Device", 0.18, 0.4)]);
    await expect(noPrepare.studio.history()).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(noPrepare.osa.named("click")).toEqual([]);
    const stuck = historySetup([[]]);
    stuck.screen.ocrQueue.push(strip());
    await expect(stuck.studio.history()).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "the Home tab didn't show",
    });
  });

  test("refuses with a dialog open, before clicking anything", async () => {
    const t = setup({ instances: [instance(11, PROJECT, DIALOG)] });
    await expect(t.studio.history({ pid: 11 })).rejects.toMatchObject({ code: "WINDOWS" });
    expect(t.osa.named("click")).toEqual([]);
  });
});

describe("close", () => {
  test("presses the window's close button and waits until its instance ends", async () => {
    let calls = 0;
    const { studio, osa } = setup({
      osa: { "close-window": { closed: true } },
      instances: () => (++calls <= 2 ? [instance(11, PROJECT)] : []),
    });
    expect(await studio.close({ pid: 11 })).toEqual({ pid: 11, window: "plate", closed: true });
    expect(osa.named("close-window")).toEqual([[11, "plate"]]);
  });

  test("counts an instance left with no window as closed", async () => {
    let calls = 0;
    const { studio } = setup({
      osa: { "close-window": { closed: true } },
      instances: () => (++calls <= 2 ? [instance(11, PROJECT)] : [instance(11)]),
    });
    expect(await studio.close()).toMatchObject({ closed: true });
  });

  test("refuses while another window of it is open, before pressing anything", async () => {
    const { studio, osa } = setup({ instances: [instance(11, PROJECT, DIALOG)] });
    await expect(studio.close({ pid: 11 })).rejects.toMatchObject({
      code: "WINDOWS",
      hint: "Close the dialog (cancel closes the send dialog), then close again.",
    });
    expect(osa.calls.map((c) => c.name)).toEqual(["instances", "instances"]);
  });

  test("stops at a question on the way out and answers nothing", async () => {
    let calls = 0;
    const save = { name: "Save project?", x: 0, y: 0, w: 400, h: 200 };
    const { studio, osa } = setup({
      osa: { "close-window": { closed: true } },
      instances: () => (++calls <= 2 ? [instance(11, PROJECT)] : [instance(11, PROJECT, save)]),
    });
    await expect(studio.close()).rejects.toMatchObject({
      code: "DIALOG",
      message: 'Bambu Studio asks something before closing "plate": ["Save project?"]',
    });
    expect(osa.named("close-window")).toEqual([[11, "plate"]]);
    expect(osa.named("click")).toEqual([]);
  });

  test("gives up when the window stays", async () => {
    const { studio } = setup({ osa: { "close-window": { closed: true } } });
    await expect(studio.close({}, 1_500)).rejects.toMatchObject({ code: "TIMEOUT" });
  });
});

describe("cancel", () => {
  test("closes the dialog with its close button", async () => {
    const { studio, osa } = setup({ osa: { "close-window": { closed: true } } });
    expect(await studio.cancel()).toEqual({ closed: true });
    expect(osa.named("close-window")).toEqual([[11, "Send print job"]]);
  });
});

const printing: OcrItem[] = [
  item("Printing Progress", 0.13, 0.58),
  item("pcie-box-test-plate", 0.205, 0.618),
  item("42 %", 0.205, 0.634),
  item("Printing", 0.205, 0.67),
];

describe("send", () => {
  test("refuses a malformed or unknown token", async () => {
    const { studio } = setup();
    await expect(studio.send({ token: "../x" })).rejects.toMatchObject({ code: "STALE" });
    await expect(studio.send({ token: "11-zz" })).rejects.toMatchObject({ code: "STALE" });
  });

  test("refuses an old preview, and forgets it", async () => {
    const { studio, runner, preview } = await previewed();
    runner.clock += 61_000;
    await expect(studio.send({ token: preview.token })).rejects.toMatchObject({
      code: "STALE",
      message: "the preview is too old",
    });
    expect(runner.files.size).toBe(0);
  });

  test.each([
    ["printing", "printing"],
    ["unknown", "unknown"],
    ["missing (an older version's file)", undefined],
  ])("refuses a preview that didn't find the printer free: %s, and forgets it", async (_label, printer) => {
    const { studio, runner, preview } = await previewed();
    const path = `/state/preview-${preview.token}.json`;
    const stored = JSON.parse(runner.files.get(path) ?? "{}");
    runner.files.set(path, JSON.stringify({ ...stored, printer }));
    await expect(studio.send({ token: preview.token })).rejects.toMatchObject({ code: "PRINTER_BUSY" });
    expect(runner.files.size).toBe(0);
  });

  test.each([
    ["closed", [instance(11, PROJECT)]],
    ["gone", []],
    ["moved", [instance(11, PROJECT, { ...DIALOG, x: 0 })]],
  ])("refuses when the dialog is %s", async (_, now) => {
    let calls = 0;
    const { studio, preview } = await previewed({
      instances: () => (++calls <= 2 ? [instance(11, PROJECT, DIALOG)] : (now as Instance[])),
    });
    await expect(studio.send({ token: preview.token })).rejects.toMatchObject({ code: "STALE" });
  });

  test("refuses when the dialog changed since the preview", async () => {
    const { studio, screen, preview } = await previewed();
    screen.ocrQueue.push(fixture("send-dialog").map((i) => (i.t === "56.50 g" ? { ...i, t: "70.00 g" } : i)));
    await expect(studio.send({ token: preview.token })).rejects.toMatchObject({ code: "MISMATCH" });
  });

  test("refuses when the dialog isn't what was expected", async () => {
    const { studio, screen, preview } = await previewed();
    screen.ocrQueue.push(fixture("send-dialog"));
    await expect(studio.send({ token: preview.token, expect: { slots: ["A3"] } })).rejects.toMatchObject({
      code: "MISMATCH",
      message: expect.stringContaining("slots: expected A3"),
    });
  });

  test("refuses when the dialog shows a problem", async () => {
    const busy = [...fixture("send-dialog"), item("The printer is busy", 0.03, 0.62)];
    const { studio, screen, preview } = await previewed({}, busy);
    screen.ocrQueue.push(busy);
    await expect(studio.send({ token: preview.token })).rejects.toMatchObject({ code: "NOT_READY" });
  });

  test("refuses without a Send button, or with a grey one", async () => {
    const noSend = fixture("send-dialog").filter((i) => i.t !== "Send");
    const a = await previewed({}, noSend);
    a.screen.ocrQueue.push(noSend);
    await expect(a.studio.send({ token: a.preview.token })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const b = await previewed();
    b.screen.ocrQueue.push(fixture("send-dialog"));
    b.screen.colourQueue.push(GREY);
    await expect(b.studio.send({ token: b.preview.token })).rejects.toMatchObject({ code: "NOT_READY" });
  });

  test("only skips the question when a person allowed it", async () => {
    const { studio, screen, preview } = await previewed();
    screen.ocrQueue.push(fixture("send-dialog"));
    screen.colourQueue.push(GREEN);
    await expect(studio.send({ token: preview.token, confirm: false })).rejects.toMatchObject({
      code: "USAGE",
    });
  });

  test("sends unasked when allowed, once, and confirms the print started", async () => {
    const { studio, screen, osa, runner, preview } = await previewed({ options: { allowUnconfirmed: true } });
    screen.ocrQueue.push(fixture("send-dialog"), fixture("device-printing"));
    screen.colourQueue.push(GREEN);
    const r = await studio.send({
      token: preview.token,
      confirm: false,
      expect: { slots: ["A2"], materials: ["PLA"] },
    });
    expect(r).toMatchObject({ result: "started", job: "pcie-box-test-plate", notices: [] });
    const clicks = osa.named("click").filter((c) => c[1] === "Send print job"); // not preview's tab and button
    expect(clicks).toHaveLength(1);
    expect(clicks[0]?.slice(0, 6)).toEqual([11, "Send print job", DIALOG.x, DIALOG.y, DIALOG.w, DIALOG.h]);
    expect(runner.calls.filter((c) => c.cmd === "osascript")).toEqual([]);
    expect(runner.files.size).toBe(0);
  });

  test("stops when the person says no", async () => {
    const runner = new FakeRunner({ osascript: "button returned:, gave up:true" });
    const { studio, screen, osa, preview } = await previewed({ runner });
    screen.ocrQueue.push(fixture("send-dialog"));
    screen.colourQueue.push(GREEN);
    await expect(studio.send({ token: preview.token })).rejects.toMatchObject({ code: "DECLINED" });
    expect(osa.named("click").filter((c) => c[1] === "Send print job")).toEqual([]);
  });

  test("reports a job that didn't leave the dialog", async () => {
    const runner = new FakeRunner({ osascript: "button returned:Send, gave up:false" });
    const t = await previewed({
      runner,
      osa: {
        ...sendOsa,
        "wait-window": (a: ReadonlyArray<string | number>) =>
          a[2] === "appear" ? { done: true, window: DIALOG } : { done: false },
      },
    });
    t.screen.ocrQueue.push(fixture("send-dialog"), [item("Upload failed", 0.1, 0.5), item(" • ", 0.1, 0.6)]);
    t.screen.colourQueue.push(GREEN);
    expect(await t.studio.send({ token: t.preview.token })).toMatchObject({
      result: "not-sent",
      notices: ["Upload failed"],
    });
  });

  test.each([
    ["printing", printing, "started"],
    ["another job", fixture("device-canceled"), "unconfirmed"],
    ["still no job", fixture("device-idle"), "unconfirmed"],
    [
      "the same job, finished",
      printing.map((i) => (i.t === "Printing" ? { ...i, t: "Finished" } : i)),
      "unconfirmed",
    ],
  ])("after sending, the Device tab showing %s means %s", async (_, device, result) => {
    const runner = new FakeRunner({ osascript: "button returned:Send, gave up:false" });
    const { studio, screen, preview } = await previewed({ runner });
    screen.ocrQueue.push(fixture("send-dialog"), device as OcrItem[]);
    screen.colourQueue.push(GREEN);
    expect((await studio.send({ token: preview.token })).result).toBe(result);
  });

  test("sends to the slot the X2D's chip shows, A3, read through its Cyrillic look-alikes", async () => {
    const runner = new FakeRunner({ osascript: "button returned:Send, gave up:false" });
    const { studio, screen, preview } = await previewed({ runner }, fixture("send-dialog-a3"));
    expect(preview.dialog.filaments).toEqual([{ nozzle: "main", material: "PLA", slot: "A3" }]);
    screen.ocrQueue.push(fixture("send-dialog-a3"), fixture("device-printing-a3"));
    screen.colourQueue.push(GREEN);
    const r = await studio.send({
      token: preview.token,
      expect: {
        job: "gridfinity-tray-6x5-x1",
        printer: "Workshop X2D",
        plate: "Textured PEI",
        duration: "6h55m",
        grams: 215.2,
        slots: ["A3"],
        materials: ["PLA"],
      },
    });
    expect(r).toMatchObject({ result: "started", status: { state: "printing", layer: { current: 1 } } });
  });

  test("waits while the printer downloads the job, and says started once it runs", async () => {
    // 2026-12-02: the Device tab showed the job "Downloading...(100%)" after the click, and printing seconds later.
    const runner = new FakeRunner({ osascript: "button returned:Send, gave up:false" });
    const { studio, screen, preview } = await previewed({ runner }, fixture("send-dialog-a3"));
    screen.ocrQueue.push(
      fixture("send-dialog-a3"),
      fixture("device-downloading"),
      fixture("device-downloading"),
      fixture("device-printing-a3"),
    );
    screen.colourQueue.push(GREEN);
    const slept = runner.slept.length;
    expect(await studio.send({ token: preview.token })).toMatchObject({
      result: "started",
      status: { stage: "Printing" },
    });
    expect(runner.slept.slice(slept)).toEqual([3_000, 1_000, 1_000]);
  });

  test("gives up waiting on a download 90 seconds after the click: unconfirmed", async () => {
    const runner = new FakeRunner({ osascript: "button returned:Send, gave up:false" });
    const t = await previewed({ runner, options: { pollMs: 30_000 } }, fixture("send-dialog-a3"));
    const downloading = fixture("device-downloading");
    t.screen.ocrQueue.push(fixture("send-dialog-a3"), downloading, downloading, downloading, downloading);
    t.screen.colourQueue.push(GREEN);
    expect(await t.studio.send({ token: t.preview.token })).toMatchObject({
      result: "unconfirmed",
      status: { stage: "Downloading... (100%)" },
    });
    expect(t.screen.ocrQueue).toEqual([]);
  });

  test("doesn't wait on another job's download", async () => {
    const runner = new FakeRunner({ osascript: "button returned:Send, gave up:false" });
    const { studio, screen, preview } = await previewed({ runner });
    screen.ocrQueue.push(fixture("send-dialog"), fixture("device-downloading"));
    screen.colourQueue.push(GREEN);
    expect((await studio.send({ token: preview.token })).result).toBe("unconfirmed");
  });

  test("counts the job as started when the dialog's name was read with its edit pencil as a word more", async () => {
    // Read so on 2026-12-02: "gridfinity-bin-3x1x3u-mag-fit0.10-x2 2", the pencil after the name taken for a 2.
    const pencil = fixture("send-dialog").map((i) =>
      i.t === "pcie-box-test-plate" ? { ...i, t: "pcie-box-test-plate 2" } : i,
    );
    const runner = new FakeRunner({ osascript: "button returned:Send, gave up:false" });
    const { studio, screen, preview } = await previewed({ runner }, pencil);
    screen.ocrQueue.push(pencil, printing);
    screen.colourQueue.push(GREEN);
    expect(await studio.send({ token: preview.token })).toMatchObject({
      result: "started",
      status: { job: "pcie-box-test-plate" },
    });
  });

  test.each([
    ["a letter misread", "pcie-box-test-plate", "ocie-box-test-plate", "started"],
    ["a letter dropped", "pcie-box-test-plate", "pcie-box-tst-plate", "started"],
    ["a letter added", "pcie-box-test-plate", "pcie-box-test-plates", "started"],
    ["two letters misread", "pcie-box-test-plate", "ocie-box-tesl-plate", "unconfirmed"],
    ["a digit different", "pcie-box-plate-2", "pcie-box-plate-3", "unconfirmed"],
    ["a last word different", "pcie-box 2", "pcie-box 3", "unconfirmed"],
  ])("with %s, the dialog's %s and the Device tab's %s: %s", async (_, dialogJob, deviceJob, result) => {
    const rename = (to: string) => (i: OcrItem) => (i.t === "pcie-box-test-plate" ? { ...i, t: to } : i);
    const dialog = fixture("send-dialog").map(rename(dialogJob));
    const runner = new FakeRunner({ osascript: "button returned:Send, gave up:false" });
    const { studio, screen, preview } = await previewed({ runner }, dialog);
    screen.ocrQueue.push(dialog, printing.map(rename(deviceJob)));
    screen.colourQueue.push(GREEN);
    expect((await studio.send({ token: preview.token })).result).toBe(result);
  });

  test("never counts a job as started when the Device tab shows none", async () => {
    const runner = new FakeRunner({ osascript: "button returned:Send, gave up:false" });
    const { studio, screen, preview } = await previewed({ runner });
    screen.ocrQueue.push(
      fixture("send-dialog"),
      printing.filter((i) => i.t !== "pcie-box-test-plate"),
    );
    screen.colourQueue.push(GREEN);
    expect((await studio.send({ token: preview.token })).result).toBe("unconfirmed");
  });
});

describe("doctor", () => {
  function machine(macos: string, version: string | null) {
    const runner = new FakeRunner({ sw_vers: `${macos}\n`, defaults: `${version}\n` });
    if (version !== null) runner.existing.add("/Applications/BambuStudio.app");
    return runner;
  }

  test("is quiet on a tested setup", async () => {
    const { studio } = setup({
      runner: machine("27.2.1", "02.09.02.62"),
      osa: { permissions: { accessibility: true, screenRecording: true } },
    });
    expect(await studio.doctor()).toEqual({
      macos: "27.2.1",
      studio: { installed: true, version: "02.09.02.62" },
      permissions: { accessibility: true, screenRecording: true },
      instances: [{ pid: 11, windows: ["plate"] }],
      tested: TESTED,
      warnings: [],
    });
  });

  test("warns about what it hasn't been tested on, or can't do", async () => {
    const { studio } = setup({
      runner: machine("15.0", null),
      osa: { permissions: { accessibility: false, screenRecording: false } },
    });
    const d = await studio.doctor();
    expect(d.studio).toEqual({ installed: false, version: null });
    expect(d.instances).toEqual([]);
    expect(d.warnings).toHaveLength(4);
  });

  test("warns about an untested Studio and several instances", async () => {
    const { studio } = setup({
      runner: machine("27.2.1", "02.10.00.00"),
      instances: [instance(11, PROJECT), instance(12, PROJECT)],
      osa: { permissions: { accessibility: true, screenRecording: true } },
    });
    expect((await studio.doctor()).warnings).toEqual([
      "Bambu Studio 02.10.00.00 is untested (tested: 02.09.02.62).",
      "Several instances are open: pass pid or project to each command, and close the projects you're done with (close).",
    ]);
  });
});

describe("Studio.create", () => {
  test("wires the real Osa and Screen to a runner", async () => {
    const studio = Studio.create({}, new FakeRunner());
    expect(studio).toBeInstanceOf(Studio);
    expect(await studio.base64("/x.png")).toBe("aGk=");
  });
});

describe("camera", () => {
  test("takes frames from the printer's stream, not from Bambu Studio's window", async () => {
    const { studio, osa } = setup();
    await expect(studio.camera()).rejects.toMatchObject({ code: "CAMERA_NOT_CONFIGURED" });
    expect(osa.calls).toEqual([]);
  });
});

describe("cameraView", () => {
  const status = (over: Partial<DeviceStatus>): DeviceStatus => ({
    printer: null,
    state: "printing",
    job: null,
    stage: null,
    percent: null,
    layer: null,
    remaining: null,
    finish: null,
    pauseReason: null,
    cameraLive: null,
    cameraCapturedAt: null,
    ...over,
  });
  const at = (h: number, m: number, s = 0, d = 2) => new Date(2026, 11, d, h, m, s).getTime();

  test("says live video is live", () => {
    expect(cameraView(status({ cameraLive: true }), at(12, 0))).toEqual({
      live: true,
      capturedAt: null,
      ageSeconds: null,
      note: "Live video from the printer's camera.",
    });
  });

  test.each([
    [at(12, 0, 45), 45, "45 s"],
    [at(12, 12), 720, "12 min"],
    [at(13, 2), 3720, "1 h 2 min"],
    [at(16, 0, 0, 5), 273_600, "3 d 4 h"],
  ])("gives a still's age in words", (now, age, words) => {
    const v = cameraView(status({ cameraLive: false, cameraCapturedAt: "2026-12-02 12:00" }), now);
    expect(v.ageSeconds).toBe(age);
    expect(v.note).toContain(`, ${words} ago.`);
  });

  test("gives no age to a still timed ahead of this Mac's clock, and counts a small lead as now", () => {
    const still = status({ cameraLive: false, cameraCapturedAt: "2026-12-02 12:00:00" });
    expect(cameraView(still, at(11, 0))).toMatchObject({
      ageSeconds: null,
      note: "Not live: a still the camera took at 2026-12-02 12:00:00. The bed may look different now.",
    });
    expect(cameraView(still, at(11, 59, 30)).ageSeconds).toBe(0);
  });

  test("says a still or a closed view without a time is not live, and an unmarked view may not be", () => {
    expect(cameraView(status({ cameraLive: false }), at(12, 0)).note).toBe(
      "Not live: Bambu Studio shows an older still, or its live view is closed. The bed may look different now.",
    );
    expect(cameraView(status({}), at(12, 0))).toMatchObject({
      live: null,
      note: "The camera view shows neither its Live mark nor a capture time: the picture may not be live.",
    });
  });
});
