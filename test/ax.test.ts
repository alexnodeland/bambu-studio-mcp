import { describe, expect, test } from "vitest";
import { type AxDevice, type AxItem, inWindow, mergeDevice, NO_AX, noJob, parseDeviceAx } from "../src/ax.js";
import { parseDevice } from "../src/parse.js";
import type { OcrItem } from "../src/types.js";
import { axFixture, fixture, PROJECT } from "./helpers.js";

/** A native static text, in global points. */
function text(t: string, x: number, y: number, w = 60, h = 16): AxItem {
  return { role: "text", t, desc: "", help: "", enabled: true, web: false, x, y, w, h };
}

/** The real reading with each text `from` written `to`, or left out when `to` is null. */
function edited(changes: Record<string, string | null>, extra: AxItem[] = []): AxItem[] {
  return [
    ...axFixture().items.flatMap((i) => {
      const to = changes[i.t];
      if (to === undefined) return [i];
      return to === null ? [] : [{ ...i, t: to }];
    }),
    ...extra,
  ];
}

const FINISH = "Estimated finish time: 00:37";
const FINISH_FRAME = { x: -1124, y: 1014, w: 183, h: 20 };

describe("parseDeviceAx", () => {
  test("reads a real Device tab: the progress panel exactly, the controls, the AMS and the temperatures", () => {
    const ax = parseDeviceAx(axFixture().items);
    expect(ax.panel).toEqual({
      job: "gridfinity-tray-6x5-x1",
      stage: "Printing",
      percent: 58,
      layer: { current: 33, total: 185 },
      remaining: "2h54min",
      finish: { time: "00:37", frame: FINISH_FRAME },
      pauseReason: null,
      canceled: false,
    });
    expect(ax.control).toBe("pause");
    expect(ax.stop).toBe(true);
    expect(ax.slots.map((s) => [s.slot, s.material])).toEqual([
      ["A1", "PLA"],
      ["A2", "PLA"],
      ["A3", "PLA"],
      ["A4", "PETG"],
      ["Ext", "?"],
    ]);
    expect(ax.slots[0]?.frame).toEqual({ x: -574, y: 698, w: 52, h: 80 });
    expect(ax.refill).toEqual({ x: -584, y: 816, w: 80, h: 34 });
    expect(ax.temperatures).toEqual([
      { name: "nozzle L", current: 210, target: 210 },
      { name: "nozzle R", current: 41, target: 0 },
      { name: "bed", current: 65, target: 65 },
      { name: "chamber", current: 32, target: 0 },
    ]);
  });

  test("takes N/A as nothing, and leaves out what it doesn't hold", () => {
    // With no job, the job and the percentage read N/A, the % sign goes, and the stage is empty.
    const ax = parseDeviceAx(
      edited({
        "gridfinity-tray-6x5-x1": "N/A",
        "58": "N/A",
        "%": null,
        "Layer: 33/185": "Layer: N/A",
        "-2h54min": "N/A",
        Printing: null,
        [FINISH]: "Finished",
      }),
    );
    expect(ax.panel).toEqual({
      job: null,
      stage: undefined,
      percent: null,
      layer: null,
      remaining: undefined,
      finish: undefined,
      pauseReason: null,
      canceled: false,
    });
  });

  test("leaves the percentage, the stage and the layer to text recognition when the tree holds none", () => {
    const ax = parseDeviceAx(edited({ "58": null, "%": null, "Layer: 33/185": null }));
    expect(ax.panel).toMatchObject({ job: "gridfinity-tray-6x5-x1", percent: undefined, stage: undefined });
    expect(ax.panel?.layer).toBeUndefined();
    expect(parseDeviceAx(edited({ Printing: "N/A" })).panel?.stage).toBeNull();
  });

  test("reads a download's stage under the N/A it shows for a percentage", () => {
    const ax = parseDeviceAx(edited({ "58": "N/A", "%": null, Printing: "Downloading...(100%)" }));
    expect(ax.panel).toMatchObject({
      job: "gridfinity-tray-6x5-x1",
      percent: null,
      stage: "Downloading...(100%)",
    });
  });

  test("names the job by its place, not its words, with a model's title between it and the percentage", () => {
    const items = edited({ "gridfinity-tray-6x5-x1": "42" }).map((i) =>
      i.t === "58" || i.t === "Printing" ? { ...i, y: i.y + 20 } : i,
    );
    const ax = parseDeviceAx([...items, text("Cable clip", -1483, 966)]);
    expect(ax.panel).toMatchObject({ job: "42", percent: 58, stage: "Printing" });
  });

  test("reads a cancel from the line under the panel, and a pause from its words, never the job's", () => {
    const canceled = parseDeviceAx(edited({}, [text("The task was canceled.", -1601, 1085, 150)]));
    expect(canceled.panel).toMatchObject({ canceled: true, stage: "Printing" });
    const paused = parseDeviceAx(
      edited({ "gridfinity-tray-6x5-x1": "pause-test", Printing: "Paused by the user" }),
    );
    expect(paused.panel).toMatchObject({ job: "pause-test", pauseReason: "Paused by the user" });
    expect(parseDeviceAx(edited({ "gridfinity-tray-6x5-x1": "pause-test" })).panel?.pauseReason).toBeNull();
  });

  test("keeps the finish time's label without a time as no time", () => {
    const ax = parseDeviceAx(edited({ [FINISH]: "Estimated finish time: " }));
    expect(ax.panel?.finish).toEqual({ time: null, frame: FINISH_FRAME });
  });

  test("reads the pause or resume control by its tooltip, and a disabled one as neither", () => {
    const button = (help: string, enabled: boolean): AxItem[] =>
      axFixture().items.map((i) => (i.help === "Pause" ? { ...i, help, enabled } : i));
    expect(parseDeviceAx(button("Resume", true)).control).toBe("resume");
    expect(parseDeviceAx(button("Pause", false)).control).toBeNull();
    expect(parseDeviceAx(axFixture().items.filter((i) => i.help !== "Pause")).control).toBeUndefined();
  });

  test("has no panel without its label, or without a line under it", () => {
    expect(parseDeviceAx(edited({ "Printing Progress": null })).panel).toBeUndefined();
    const header = text("Printing Progress", -1618, 893, 107, 18);
    expect(parseDeviceAx([header, text("far below", -1483, 1400)]).panel).toBeUndefined();
    expect(parseDeviceAx([]).panel).toBeUndefined();
  });

  test("names slots by their swatch, in capitals, and not by the round labels above them", () => {
    const button = (t: string, h: number): AxItem => ({
      ...text(t, -500, 698, 52, h),
      role: "button",
      web: true,
    });
    expect(parseDeviceAx([button("B2", 28), button("B2 pla", 80), button("AMS 0", 80)]).slots).toEqual([
      { slot: "B2", material: "PLA", frame: { x: -500, y: 698, w: 52, h: 80 } },
    ]);
    // A one-slot AMS HT's swatch is named for its unit alone; its round label is small, as the others' are.
    expect(parseDeviceAx([button("A", 28), button("A abs", 80), button("Home", 45)]).slots).toEqual([
      { slot: "A", material: "ABS", frame: { x: -500, y: 698, w: 52, h: 80 } },
    ]);
  });

  test("reads a real one-slot AMS HT beside the external spool, which once went unread", () => {
    // An X2D starting a print (2026-12-21): a four-slot AMS on the main nozzle, an AMS HT with ABS on the auxiliary.
    const ax = parseDeviceAx(axFixture("device-printing-ht").items);
    expect(ax.slots.map((s) => [s.slot, s.material])).toEqual([
      ["A1", "PLA"],
      ["A2", "PETG"],
      ["A3", "PLA"],
      ["A4", "PETG"],
      ["A", "ABS"],
      ["Ext", "PLA"],
    ]);
    expect(ax.temperatures.map((t) => t.name)).toEqual(["nozzle L", "nozzle R", "bed", "chamber"]);
  });

  test("names heaters it can't place by their order, and skips what isn't a reading", () => {
    const web = (i: AxItem): AxItem => ({ ...i, web: true });
    const field = (t: string): AxItem => web({ ...text(t, 0, 0), role: "field" });
    const items = [
      web(text("220", 0, 0)),
      web(text("/", 0, 0)),
      field("220"),
      web(text("60", 0, 0)),
      web(text("/", 0, 0)),
      field("--"),
      web(text("35", 0, 0)),
      web(text("/", 0, 0)),
      web(text("0", 0, 0)),
      web(text("Fan", 0, 0)),
      web(text("55", 0, 0)),
      web(text("/", 0, 0)),
      field("55"),
    ];
    expect(parseDeviceAx(items).temperatures).toEqual([
      { name: "heater 1", current: 220, target: 220 },
      { name: "heater 2", current: 55, target: 55 },
    ]);
  });
});

describe("a printer with no job (issue #29)", () => {
  const idle = (): AxDevice => parseDeviceAx(axFixture("device-idle").items);
  const ocrItems = fixture("device-idle");

  test("reads a real idle Device tab: N/A in the panel, no pause control, a disabled stop, nothing heating", () => {
    const ax = idle();
    expect(ax.panel).toEqual({
      job: null,
      stage: undefined,
      percent: null,
      layer: null,
      remaining: undefined,
      finish: undefined,
      pauseReason: null,
      canceled: false,
    });
    expect(ax.control).toBeUndefined();
    expect(ax.stop).toBe(false);
    expect(ax.temperatures).toEqual([
      { name: "nozzle L", current: 39, target: 0 },
      { name: "nozzle R", current: 40, target: 0 },
      { name: "bed", current: 37, target: 0 },
      { name: "chamber", current: 31, target: 0 },
    ]);
    expect(noJob(ax)).toBe(true);
    // A pause control that is there but disabled is no job running either.
    expect(noJob({ ...ax, control: null })).toBe(true);
  });

  test("is no job only when every part says so", () => {
    const ax = idle();
    const panel = ax.panel as NonNullable<AxDevice["panel"]>;
    const heating = ax.temperatures.map((t) => (t.name === "bed" ? { ...t, target: 55 } : t));
    const cases: AxDevice[] = [
      NO_AX,
      parseDeviceAx(axFixture().items),
      { ...ax, panel: undefined },
      { ...ax, panel: { ...panel, job: "plate" } },
      { ...ax, panel: { ...panel, percent: 0 } },
      { ...ax, panel: { ...panel, percent: undefined } },
      { ...ax, panel: { ...panel, stage: "Downloading...(100%)" } },
      { ...ax, panel: { ...panel, canceled: true } },
      { ...ax, panel: { ...panel, pauseReason: "Paused by the user" } },
      { ...ax, control: "pause" },
      { ...ax, control: "resume" },
      { ...ax, stop: true },
      { ...ax, stop: undefined },
      { ...ax, temperatures: heating },
      { ...ax, temperatures: [] },
    ];
    expect(cases.map(noJob)).toEqual(cases.map(() => false));
  });

  test("text recognition alone reads it unknown; with the tree it is idle, read from the tree", () => {
    const ocr = parseDevice(ocrItems);
    expect(ocr).toMatchObject({ printer: "Workshop X2D", state: "unknown", job: null, percent: null });
    expect(mergeDevice(ocr, ocrItems, NO_AX, PROJECT).status.state).toBe("unknown");
    const merged = mergeDevice(ocr, ocrItems, idle(), PROJECT);
    expect(merged.status).toMatchObject({ state: "idle", job: null, stage: null, percent: null });
    expect(merged.sources.state).toBe("ax");
  });

  test("stays unknown when text recognition read a stage the tree didn't", () => {
    const ocr = { ...parseDevice(ocrItems), stage: "Printing" };
    expect(mergeDevice(ocr, ocrItems, idle(), PROJECT).status.state).toBe("unknown");
  });
});

test("inWindow puts a frame in global points into the window's terms", () => {
  expect(inWindow({ x: -933, y: 795, w: 933, h: 129 }, PROJECT)).toEqual({ x: 0.5, y: 0.5, w: 0.5, h: 0.1 });
});

describe("mergeDevice", () => {
  const ocrItems = fixture("device-printing-58");
  const ocr = parseDevice(ocrItems);

  test("is text recognition's reading, field for field, without the tree", () => {
    const merged = mergeDevice(ocr, ocrItems, NO_AX, PROJECT);
    expect(merged.status).toEqual(ocr);
    expect(merged.sources).toEqual({
      printer: "ocr",
      state: "ocr",
      job: "ocr",
      stage: "ocr",
      percent: "ocr",
      layer: "ocr",
      remaining: "ocr",
      finish: "ocr",
      pauseReason: "none",
      cameraLive: "ocr",
      cameraCapturedAt: "ocr",
    });
    const empty = mergeDevice(parseDevice([]), [], NO_AX, PROJECT);
    expect(empty.status.state).toBe("unknown");
    expect(Object.values(empty.sources)).toEqual(Array(11).fill("none"));
  });

  test("takes the tree's fields, and the next-day badge read just right of its finish time", () => {
    // The tree was read a few seconds before the screenshot, whose finish time had moved on a minute.
    expect(ocr.finish).toBe("00:38 +1");
    const merged = mergeDevice(ocr, ocrItems, parseDeviceAx(axFixture().items), PROJECT);
    expect(merged.status).toEqual({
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
    expect(merged.sources).toEqual({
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
    });
  });

  test("gives the tree's finish time alone when no badge was read beside it", () => {
    const ax = parseDeviceAx(axFixture().items);
    const noBadge = ocrItems.filter((i) => i.t !== "+1");
    expect(mergeDevice(ocr, noBadge, ax, PROJECT).status.finish).toBe("00:37");
    // A badge read elsewhere on the line's height isn't the finish time's.
    const far = ocrItems.map((i): OcrItem => (i.t === "+1" ? { ...i, x: i.x + 0.1 } : i));
    expect(mergeDevice(ocr, far, ax, PROJECT).sources.finish).toBe("ax");
    const none = parseDeviceAx(edited({ [FINISH]: "Estimated finish time: " }));
    expect(mergeDevice(ocr, ocrItems, none, PROJECT)).toMatchObject({
      status: { finish: null },
      sources: { finish: "ax" },
    });
  });

  test("falls back to text recognition for a field whose element the tree doesn't hold", () => {
    const ax = parseDeviceAx(edited({ Printing: null, "-2h54min": "N/A", [FINISH]: "Finished" }));
    const merged = mergeDevice(ocr, ocrItems, ax, PROJECT);
    expect(merged.status).toMatchObject({ stage: "Printing", remaining: "2h54min", finish: "00:38 +1" });
    expect(merged.sources).toMatchObject({ stage: "ocr", remaining: "ocr", finish: "ocr", state: "ax+ocr" });
  });

  test("reads a cancel or a pause from the tree's words when it holds the panel", () => {
    const canceled = parseDeviceAx(edited({}, [text("The task was canceled.", -1601, 1085, 150)]));
    expect(mergeDevice(ocr, ocrItems, canceled, PROJECT)).toMatchObject({
      status: { state: "canceled" },
      sources: { state: "ax" },
    });
    const paused = parseDeviceAx(edited({ Printing: "Paused (filament ran out)" }));
    expect(mergeDevice(ocr, ocrItems, paused, PROJECT)).toMatchObject({
      status: { state: "paused", pauseReason: "Paused (filament ran out)" },
      sources: { state: "ax", pauseReason: "ax" },
    });
    // A pause only text recognition read still counts, and says so.
    const pausedOnScreen = ocrItems.map((i) => (i.t === "Printing" ? { ...i, t: "Paused by the user" } : i));
    expect(
      mergeDevice(parseDevice(pausedOnScreen), pausedOnScreen, parseDeviceAx(axFixture().items), PROJECT),
    ).toMatchObject({
      status: { state: "paused", pauseReason: "Paused by the user" },
      sources: { state: "ocr", pauseReason: "ocr" },
    });
    const ocrCanceled = parseDevice(fixture("device-canceled"));
    expect(mergeDevice(ocrCanceled, fixture("device-canceled"), NO_AX, PROJECT)).toMatchObject({
      status: { state: "canceled" },
      sources: { state: "ocr" },
    });
  });

  test("keeps a cancel text recognition read that the tree's panel doesn't say", () => {
    // The real canceled capture's text, and a tree of a panel with no job and no cancel line in it.
    const items = fixture("device-canceled");
    const noJob = parseDeviceAx(
      edited({ "gridfinity-tray-6x5-x1": "N/A", "58": "N/A", "%": null, Printing: null }),
    );
    expect(mergeDevice(parseDevice(items), items, noJob, PROJECT)).toMatchObject({
      status: { state: "canceled", job: null, percent: null },
      sources: { state: "ocr", job: "ax", percent: "ax" },
    });
    const both = parseDeviceAx(
      edited({ "gridfinity-tray-6x5-x1": "N/A" }, [text("The task was canceled.", -1601, 1085, 150)]),
    );
    expect(mergeDevice(parseDevice(items), items, both, PROJECT).sources.state).toBe("ax+ocr");
  });
});
