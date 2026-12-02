import { describe, expect, test } from "vitest";
import { BsmError } from "../src/errors.js";
import {
  clean,
  deriveState,
  diffDialogs,
  isPending,
  isReady,
  parseDevice,
  parseHistory,
  parseSendDialog,
  toSeconds,
  unmet,
} from "../src/parse.js";
import type { SendDialog, WebItem } from "../src/types.js";
import { fixture, item } from "./helpers.js";

describe("clean", () => {
  test("drops leading icons and bullets", () => {
    expect(clean("• > Workshop X2D")).toBe("Workshop X2D");
    expect(clean("  Send  ")).toBe("Send");
    expect(clean("1h27m")).toBe("1h27m");
  });
  test("turns look-alike letters from other scripts back into Latin", () => {
    expect(clean("Workshop Х2D")).toBe("Workshop X2D");
    expect(clean("Тextured РЕI")).toBe("Textured PEI");
  });
  test("reads a Cyrillic Ze as the 3 it looks like", () => {
    // The Send dialog's "A3" chip, read on 2026-12-02 as Cyrillic А, Cyrillic Ze and the dropdown's caret.
    expect(clean("АЗ~")).toBe("A3~");
  });
});

describe("toSeconds", () => {
  test("reads Bambu Studio's durations", () => {
    expect(toSeconds("1h27m")).toBe(5220);
    expect(toSeconds("1h26min48s")).toBe(5208);
    expect(toSeconds("45s")).toBe(45);
    expect(toSeconds("2d3h")).toBe(183_600);
  });
  test("is null for anything else", () => {
    expect(toSeconds("Send")).toBeNull();
    expect(toSeconds("")).toBeNull();
  });
});

describe("parseSendDialog", () => {
  test("reads a real Send print job dialog", () => {
    const d = parseSendDialog(fixture("send-dialog"));
    expect(d).toMatchObject({
      job: "pcie-box-test-plate",
      duration: "1h27m",
      seconds: 5220,
      grams: 56.5,
      printer: "Workshop X2D",
      model: "Bambu Lab X2D 0.4/0.4mm",
      plate: "Textured PEI",
      filaments: [{ nozzle: "main", material: "PLA", slot: "A2" }],
      notices: [],
    });
    expect(d.send).not.toBeNull();
    expect(d.send?.y).toBeGreaterThan(0.9);
  });

  test("reads a real X2D dialog whose chip text recognition read as Cyrillic, and its orange note", () => {
    // 2026-12-02: the chip under "Main Nozzle" showed PLA over A3, read as "АЗ~". Before this, filaments came
    // back empty and a send expecting A3 refused.
    const d = parseSendDialog(fixture("send-dialog-a3"));
    expect(d).toMatchObject({
      job: "gridfinity-tray-6x5-x1",
      duration: "6h55m",
      seconds: 24_900,
      grams: 215.2,
      printer: "Workshop X2D",
      plate: "Textured PEI",
      filaments: [{ nozzle: "main", material: "PLA", slot: "A3" }],
      notices: [],
      messages: [
        "If the filament/nozzle of the main extruder hasn't changed, the last calibration value will be reused. The auxiliary extruder will use the system default value.",
      ],
    });
    expect(unmet(d, { slots: ["A3"], materials: ["PLA"], printer: "Workshop X2D" })).toEqual([]);
  });

  test("keeps notes apart, and leaves out the link under them and what reads as nothing", () => {
    const d = parseSendDialog([
      item("Send print job", 0.1, 0.01),
      item("Timelapse", 0.02, 0.68),
      item("Auto On", 0.79, 0.73),
      item("The first note,", 0.06, 0.78, 0.5, 0.02),
      item("wrapped.", 0.06, 0.801, 0.2, 0.02),
      item("•", 0.06, 0.822, 0.01, 0.02),
      item("Don't show again", 0.06, 0.845),
      item("A second note, apart.", 0.06, 0.88, 0.4, 0.02),
      item("Send", 0.88, 0.93),
    ]);
    expect(d.messages).toEqual(["The first note, wrapped.", "A second note, apart."]);
  });

  test("reads no notes without the print options above them", () => {
    const d = parseSendDialog([item("Send print job", 0.1, 0.01), item("A note", 0.06, 0.8)]);
    expect(d.messages).toEqual([]);
  });

  test("reads a zero that text recognition took for the letter O in the print time", () => {
    const d = parseSendDialog([
      item("Send print job", 0.1, 0.01),
      item("gridfinity-bin-1x1x3u-mag-x1", 0.32, 0.097),
      item("25mOs", 0.35, 0.135), // the real 2026-12-02 reading of "25m0s"
      item("10.49 g", 0.49, 0.135),
    ]);
    expect(d).toMatchObject({
      job: "gridfinity-bin-1x1x3u-mag-x1",
      duration: "25m0s",
      seconds: 1500,
      grams: 10.49,
    });
  });

  test("does not take a word with no digit for a print time", () => {
    const d = parseSendDialog([
      item("Send print job", 0.1, 0.01),
      item("Os", 0.35, 0.1),
      item("job", 0.35, 0.12),
    ]);
    expect(d).toMatchObject({ job: "Os", duration: null, seconds: null });
  });

  test("refuses anything that isn't that dialog", () => {
    expect(() => parseSendDialog([item("Prepare", 0.1, 0.1)])).toThrow(BsmError);
  });

  test("reads both nozzles, Ext, problems, and what is missing", () => {
    const d = parseSendDialog([
      item("Send print job", 0.1, 0.01),
      item("Main Nozzle", 0.04, 0.43),
      item("Auxiliary Nozzle", 0.55, 0.43),
      item("PETG", 0.6, 0.49),
      item("Ext", 0.6, 0.52),
      item("PLA", 0.07, 0.49), // no slot under it: left out
      item("The printer is busy", 0.03, 0.62),
      item("Timelapse", 0.02, 0.68),
      item("Don't show again", 0.06, 0.85),
    ]);
    expect(d).toMatchObject({
      job: null,
      duration: null,
      seconds: null,
      grams: null,
      printer: null,
      model: null,
      plate: null,
      filaments: [{ nozzle: "auxiliary", material: "PETG", slot: "Ext" }],
      notices: ["The printer is busy"],
      send: null,
    });
  });

  test("works without nozzle labels or a section end", () => {
    const d = parseSendDialog([item("Send print job", 0.1, 0.01), item("Printer", 0.3, 0.22)]);
    expect(d.filaments).toEqual([]);
    expect(d.printer).toBeNull();
  });
});

describe("deriveState", () => {
  test.each([
    ["Finished", null, "finished"],
    ["Print complete", 100, "finished"],
    ["Paused", 40, "paused"],
    ["The task was cancelled", null, "canceled"],
    ["Printing failed", 10, "failed"],
    ["Idle", null, "idle"],
    ["Homing toolhead", 0, "preparing"],
    ["Heatbed preheating", 0, "preparing"],
    [null, null, "unknown"],
    ["Printing", 42, "printing"],
    [null, 100, "finished"],
    ["Downloading... (100%)", null, "preparing"],
  ] as const)("%s at %s%% is %s", (stage, percent, state) => {
    expect(deriveState(stage, percent)).toBe(state);
  });
});

describe("isPending", () => {
  test.each([
    ["Downloading... (100%)", true],
    ["Downloading...(37%)", true],
    ["Preparing", true],
    ["Preparing...", true],
    ["Preparing AMS", false],
    ["Homing toolhead", false],
    ["Printing", false],
    [null, false],
  ] as const)("%s: %s", (stage, pending) => {
    expect(isPending(stage)).toBe(pending);
  });
});

describe("parseDevice", () => {
  test("reads a real Device tab mid-print", () => {
    expect(parseDevice(fixture("device-printing"))).toEqual({
      printer: "Workshop X2D",
      state: "preparing",
      job: "pcie-box-test-plate",
      stage: "Homing toolhead",
      percent: 0,
      layer: { current: 0, total: 254 },
      remaining: "1h26min",
      finish: "15:47",
      cameraLive: false,
      cameraCapturedAt: "2026-12-01 14:21:41",
    });
  });

  test("reads a real Device tab after a cancel", () => {
    const s = parseDevice(fixture("device-canceled"));
    expect(s.state).toBe("canceled");
    expect(s.job).toBeNull();
    expect(s.percent).toBeNull();
    expect(s.printer).toBe("Workshop X2D");
  });

  test("is unknown without the progress panel", () => {
    expect(parseDevice([item("Prepare", 0.04, 0.03)])).toEqual({
      printer: null,
      state: "unknown",
      job: null,
      stage: null,
      percent: null,
      layer: null,
      remaining: null,
      finish: null,
      cameraLive: null,
      cameraCapturedAt: null,
    });
  });

  test("reads a real Device tab while the printer downloads the job just sent", () => {
    // 2026-12-02, seconds after a send: the percentage reads N/A, the stage under it "Downloading...(100%)".
    expect(parseDevice(fixture("device-downloading"))).toMatchObject({
      state: "preparing",
      job: "gridfinity-tray-6x5-x1",
      stage: "Downloading... (100%)",
      percent: null,
      layer: null,
      remaining: null,
      finish: null,
    });
  });

  test("reads a real Device tab at layer 1, its finish tomorrow, and a camera time whose line lost its start", () => {
    // The camera's "Non-live image. Captured at 2026-12-02 17:36:22", over the picture, read as "tured at …".
    // The finish time's "+1" badge, read as an item of its own, says it falls on the next day.
    expect(parseDevice(fixture("device-printing-a3"))).toEqual({
      printer: "Workshop X2D",
      state: "printing",
      job: "gridfinity-tray-6x5-x1",
      stage: "Printing",
      percent: 2,
      layer: { current: 1, total: 185 },
      remaining: "6h43min",
      finish: "00:34 +1",
      cameraLive: false,
      cameraCapturedAt: "2026-12-02 17:36:22",
    });
  });

  test("reads a real Device tab at layer 0 of 185, with no stage shown", () => {
    expect(parseDevice(fixture("device-printing-layer0"))).toMatchObject({
      state: "printing",
      stage: null,
      percent: 0,
      layer: { current: 0, total: 185 },
      remaining: "6h55min",
      finish: "00:31 +1",
    });
  });

  test("puts back a stage's letter that text recognition misread", () => {
    // Edited from the real reading: a stage read as "Printind" was seen live, not in a capture we kept.
    const misread = fixture("device-printing-a3").map((i) =>
      i.t === "Printing" ? { ...i, t: "Printind" } : i,
    );
    expect(parseDevice(misread)).toMatchObject({ state: "printing", stage: "Printing" });
    const other = fixture("device-printing-a3").map((i) => (i.t === "Printing" ? { ...i, t: "Purging" } : i));
    expect(parseDevice(other).stage).toBe("Purging");
  });

  test.each([
    ["-Omin", "0min"], // a real reading of "-0min", 2026-12-02
    ["-lmin", "1min"],
    ["-1h2Omin", "1h20min"],
    ["– 12min", "12min"],
  ])("reads the time left %s as %s", (shown, remaining) => {
    const items = fixture("device-printing-a3").map((i) => (i.t === "-6h43min" ? { ...i, t: shown } : i));
    expect(parseDevice(items).remaining).toBe(remaining);
  });

  test("reads the time left and the layer when text recognition read them as one line", () => {
    // Edited from the real reading: "Layer: 236/254" and "-1min" were seen live, then read as nothing.
    const merged = fixture("device-printing-a3")
      .filter((i) => i.t !== "-6h43min")
      .map((i) => (i.t === "Layer: 1/185" ? { ...i, t: "Layer: 236/254 -1min", w: 0.08 } : i));
    expect(parseDevice(merged)).toMatchObject({ layer: { current: 236, total: 254 }, remaining: "1min" });
  });

  test("doesn't take a minus in a job's name for the time left", () => {
    const items = fixture("device-printing-a3").map((i) => (i.t === "-6h43min" ? { ...i, t: "box - 2" } : i));
    expect(parseDevice(items).remaining).toBeNull();
  });

  test("reads the finish time without a badge far from it", () => {
    const items = fixture("device-printing-a3").map((i) => (i.t === "+1" ? { ...i, x: 0.6 } : i));
    expect(parseDevice(items).finish).toBe("00:34");
  });

  test("tells a live camera by its mark", () => {
    const live = [item("• Live", 0.135, 0.107), item("Printing Progress", 0.13, 0.58)];
    expect(parseDevice(live).cameraLive).toBe(true);
    expect(parseDevice([item("Temporarily closed because there is no activity", 0.2, 0.3)]).cameraLive).toBe(
      false,
    );
  });
});

describe("isReady", () => {
  test("only an idle, finished or canceled printer takes a job", () => {
    expect(isReady("idle")).toBe(true);
    expect(isReady("finished")).toBe(true);
    expect(isReady("canceled")).toBe(true);
    expect(isReady("printing")).toBe(false);
    expect(isReady("preparing")).toBe(false);
    expect(isReady("unknown")).toBe(false);
  });
});

const dialog: SendDialog = {
  job: "plate",
  duration: "1h27m",
  seconds: 5220,
  grams: 56.5,
  printer: "Workshop X2D",
  model: "Bambu Lab X2D",
  plate: "Textured PEI",
  filaments: [{ nozzle: "main", material: "PLA", slot: "A2" }],
  notices: [],
  messages: [],
  send: null,
};

describe("diffDialogs", () => {
  test("is empty for the same dialog", () => {
    expect(diffDialogs(dialog, { ...dialog })).toEqual([]);
  });
  test("names each difference", () => {
    const changed = {
      ...dialog,
      grams: 60,
      filaments: [{ nozzle: "main" as const, material: "PLA", slot: "A3" }],
    };
    expect(diffDialogs(dialog, changed)).toEqual([
      "grams: 56.5 → 60",
      "filaments: main:PLA@A2 → main:PLA@A3",
    ]);
  });
});

describe("unmet", () => {
  test("is empty when every expectation holds", () => {
    expect(
      unmet(dialog, { job: "PLATE", printer: "x2d", plate: "pei", slots: ["a2"], materials: ["pla"] }),
    ).toEqual([]);
    expect(unmet(dialog, {})).toEqual([]);
  });
  test("names each expectation that fails", () => {
    const none = { ...dialog, printer: null, filaments: [] };
    expect(unmet(none, { printer: "X2D", slots: ["A2"], materials: ["PLA"] })).toEqual([
      'printer: expected "X2D", dialog shows null',
      "slots: expected A2, dialog shows none",
      "materials: expected PLA, dialog shows none",
    ]);
    expect(unmet(dialog, { slots: ["A2", "A3"], materials: ["PETG"] })).toEqual([
      "slots: expected A2,A3, dialog shows A2",
      "materials: expected PETG, dialog shows PLA",
    ]);
  });
  test("checks the time as shown, spaces aside, and the grams to half a gram", () => {
    expect(unmet(dialog, { duration: "1h 27m", grams: 56.9 })).toEqual([]);
    expect(unmet(dialog, { duration: "1h28m", grams: 57.1 })).toEqual([
      'duration: expected "1h28m", dialog shows 1h27m',
      "grams: expected 57.1, dialog shows 56.5",
    ]);
    expect(unmet({ ...dialog, duration: null, grams: null }, { duration: "1h27m", grams: 56.5 })).toEqual([
      'duration: expected "1h27m", dialog shows null',
      "grams: expected 56.5, dialog shows null",
    ]);
    // A NaN on either side fails the check instead of slipping past it.
    expect(unmet(dialog, { grams: Number.NaN })).toEqual(["grams: expected NaN, dialog shows 56.5"]);
    expect(unmet({ ...dialog, grams: Number.NaN }, { grams: 56.5 })).toEqual([
      "grams: expected 56.5, dialog shows NaN",
    ]);
  });
});

/** Texts as accessibility gives them, in document order; their places don't matter to the parser. */
const web = (...texts: string[]): WebItem[] =>
  texts.map((t) => ({ role: "text", t, x: 0, y: 0, w: 1, h: 1 }));

describe("parseHistory", () => {
  test("reads each card: own (Gcode) or MakerWorld, its print time, printer, plate, start and result", () => {
    const page = parseHistory(
      web(
        "Print History",
        "Gcode",
        "storage-bin-x2",
        "1.1h",
        "Workshop X2D(X2D)",
        "Plate 1",
        "(2026/12/02 10:12)",
        "Printing",
        "Desk Cable Clip",
        "16s",
        "Workshop X2D(X2D)",
        "Plate 2 - Small clips",
        "(2026/11/30 08:41)",
        "Canceled",
        "No more data",
      ),
    );
    expect(page).toEqual({
      complete: true,
      entries: [
        {
          title: "storage-bin-x2",
          own: true,
          duration: "1.1h",
          printer: "Workshop X2D(X2D)",
          plate: "Plate 1",
          started: "2026-12-02 10:12",
          result: "printing",
        },
        {
          title: "Desk Cable Clip",
          own: false,
          duration: "16s",
          printer: "Workshop X2D(X2D)",
          plate: "Plate 2 - Small clips",
          started: "2026-11-30 08:41",
          result: "canceled",
        },
      ],
    });
  });

  test("skips a card missing a field rather than misread it, and says when more may load", () => {
    const page = parseHistory(
      web(
        "(2026/12/01 11:00)", // a start with nothing before it
        "Half a card",
        "Workshop X2D(X2D)",
        "Plate 1",
        "no time",
        "(2026/12/01 12:00)", // the print time isn't one
        "Odd plate",
        "30min",
        "Workshop X2D(X2D)",
        "Bed 1",
        "(2026/12/01 13:00)", // the plate isn't one
        "Last",
        "30min",
        "Workshop X2D(X2D)",
        "Plate 1",
        "(2026/12/01 14:00)",
      ),
    );
    expect(page.complete).toBe(false);
    expect(page.entries.map((e) => [e.title, e.result])).toEqual([["Last", null]]);
  });
});
