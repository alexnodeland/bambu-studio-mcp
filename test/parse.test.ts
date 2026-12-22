import { describe, expect, test } from "vitest";
import { BsmError } from "../src/errors.js";
import type { Point } from "../src/parse.js";
import {
  amsBox,
  amsSpots,
  buttonBoxes,
  buttonCentre,
  clean,
  controlStrip,
  controlsShown,
  crossBoxes,
  deriveState,
  diffDialogs,
  isPending,
  isPlayButton,
  isReady,
  nearSlots,
  type PlayArea,
  parseDevice,
  parseHistory,
  parseSendDialog,
  playArea,
  playRefusal,
  readAms,
  slotMismatch,
  toSeconds,
  unmet,
} from "../src/parse.js";
import type { Rgb } from "../src/screen.js";
import type { Box, OcrItem, SendDialog, WebItem } from "../src/types.js";
import { AMS_COLOURS, CAMERA_BUTTON, CAPTURE, fixture, item, STRIP } from "./helpers.js";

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

  test("reads a real dialog's weight after its icon, and an AMS HT's slot on the main nozzle", () => {
    // 2026-12-22: the weight read as "C0 98.54 g" (the spool icon, then the grams), and the chip "HT", its chevron
    // and "-A" under it read as "HTV" alone. Before this, grams was null and filaments empty, so a send refused.
    const d = parseSendDialog(fixture("send-dialog-ht"));
    expect(d).toMatchObject({
      job: "spool-back",
      duration: "8h15m",
      grams: 98.54,
      printer: "Workshop X2D",
      plate: "Textured PEI",
      filaments: [{ nozzle: "main", material: "ABS", slot: "HT" }],
      notices: [],
    });
    expect(unmet(d, { grams: 98.54, slots: ["HT"], materials: ["ABS"] })).toEqual([]);
  });

  test.each([
    ["HT-A", [], "HT-A"],
    ["HTV", [["-A", 0.09, 0.54]], "HT-A"],
    ["HTY", [["-А", 0.1, 0.545]], "HT-A"],
    ["HTV", [["-B", 0.3, 0.54]], "HT"],
    ["HTV", [["-B", 0.09, 0.6]], "HT"],
    ["HTV", [["A", 0.09, 0.54]], "HT"],
  ] as Array<[string, Array<[string, number, number]>, string]>)(
    "an AMS HT chip read as %s, with %j near it, is slot %s",
    (chip, near, slot) => {
      const items = [
        item("Send print job", 0.1, 0.01),
        item("Main Nozzle", 0.04, 0.44),
        item("ABS", 0.07, 0.48),
        item(chip, 0.09, 0.52),
        ...near.map(([t, x, y]) => item(t, x, y)),
        item("Timelapse", 0.02, 0.74),
      ];
      expect(parseSendDialog(items).filaments).toEqual([{ nozzle: "main", material: "ABS", slot }]);
    },
  );

  test("the job's own line is never its weight", () => {
    const items = [
      item("Send print job", 0.1, 0.01),
      item("A 5g", 0.32, 0.1),
      item("1h", 0.35, 0.13),
      item("12.5 g", 0.46, 0.13),
    ];
    expect(parseSendDialog(items)).toMatchObject({ job: "A 5g", grams: 12.5 });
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
      pauseReason: null,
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
      pauseReason: null,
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
      pauseReason: null,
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

/** The AMS panel's own reading of the printing capture, put back into the window's terms as status does. */
function amsItems(): OcrItem[] {
  const box = amsBox(fixture("device-printing-a3"), CAPTURE) as Box;
  return fixture("device-ams-a3").map((i) => ({
    t: i.t,
    x: box.x + i.x * box.w,
    y: box.y + i.y * box.h,
    w: i.w * box.w,
    h: i.h * box.h,
  }));
}

/** The AMS panel's own reading of the capture with A2 empty and a one-slot AMS HT, in the window's terms. */
function emptyItems(): OcrItem[] {
  const box = amsBox(fixture("device-finished-empty"), CAPTURE) as Box;
  return fixture("device-ams-empty").map((i) => ({
    t: i.t,
    x: box.x + i.x * box.w,
    y: box.y + i.y * box.h,
    w: i.w * box.w,
    h: i.h * box.h,
  }));
}

describe("the AMS panel", () => {
  test("is found under the Auto-refill button, and not without it", () => {
    const box = amsBox(fixture("device-printing-a3"), CAPTURE);
    expect(box?.x).toBeCloseTo(0.6758, 3);
    expect(box?.y).toBeCloseTo(0.3215, 3);
    expect((box?.x ?? 0) + (box?.w ?? 0)).toBe(1);
    expect(amsBox([item("Printing Progress", 0.13, 0.58)], CAPTURE)).toBeNull();
    expect(amsBox([item("Auto-refill", 0.01, 0.01)], CAPTURE)).toMatchObject({ x: 0, y: 0 });
  });

  test("reads a real panel: four slots left to right, Ext, and the humidity", () => {
    const { spots, humidity } = amsSpots(amsItems(), CAPTURE);
    expect(spots.map((s) => [s.slot, s.material])).toEqual([
      ["A1", "PLA"],
      ["A2", "PLA"],
      ["A3", "PLA"],
      ["A4", "PETG"],
      ["Ext", "?"],
    ]);
    expect(humidity).toBe(29);
    // A1's swatch sits 1291 to 1343 points across the window and 549 to 628 down; its path runs below it.
    const [a1] = spots;
    expect((a1?.swatch.x ?? 0) * CAPTURE.w).toBeGreaterThan(1300);
    expect(((a1?.swatch.x ?? 0) + (a1?.swatch.w ?? 0)) * CAPTURE.w).toBeLessThan(1335);
    expect((a1?.swatch.y ?? 0) * CAPTURE.h).toBeGreaterThan(552);
    expect((a1?.path.y ?? 0) * CAPTURE.h).toBeGreaterThan(628);
  });

  test("names slots by the labels read when it doesn't read all four", () => {
    // Edited from the real reading: A1 left empty (no word on it), and the labels A2 and "АЗ" read above.
    const items = amsItems().filter((i) => !(i.t === "PLA" && i.x < 0.71));
    const above = (t: string, near: OcrItem) => ({ ...near, t, y: near.y - 0.04 });
    const [a2, a3] = items.filter((i) => i.t === "PLA");
    const labelled = [...items, above("A2", a2 as OcrItem), above("АЗ", a3 as OcrItem)];
    expect(amsSpots(labelled, CAPTURE).spots.map((s) => s.slot)).toEqual(["A2", "A3", "A4", "Ext"]);
    // One label, and three slots whose narrowest gap is one slot's width.
    const one = [...items, above("A3", a3 as OcrItem)];
    expect(amsSpots(one, CAPTURE).spots.map((s) => s.slot)).toEqual(["A2", "A3", "A4", "Ext"]);
    // Another unit's letter is kept.
    const b = [...items, above("B2", a2 as OcrItem)];
    expect(amsSpots(b, CAPTURE).spots.map((s) => s.slot)).toEqual(["B2", "B3", "B4", "Ext"]);
  });

  test("leaves out slots it can't name, and a humidity that doesn't read cleanly", () => {
    // Two slots, no labels: no way to tell which they are.
    const two = amsItems().filter((i) => !/^PLA$/.test(i.t) || i.x > 0.76);
    expect(amsSpots(two, CAPTURE).spots.map((s) => s.slot)).toEqual(["Ext"]);
    // Two slots under one label: that one only.
    const [a3] = two.filter((i) => i.t === "PLA");
    const label = { ...(a3 as OcrItem), t: "A3", y: (a3 as OcrItem).y - 0.04 };
    expect(amsSpots([...two, label], CAPTURE).spots.map((s) => s.slot)).toEqual(["A3", "Ext"]);
    // A label far from any slot names none, and a column off the spacing isn't named.
    const far = { ...label, x: label.x + 0.3 };
    expect(amsSpots([...two, far], CAPTURE).spots.map((s) => s.slot)).toEqual(["Ext"]);
    const odd = amsItems().map((i) => (i.t === "PETG" ? { ...i, x: i.x - 0.012 } : i));
    const pla = odd.filter((i) => i.t === "PLA");
    const twoLabels = [
      ...odd.filter((i) => i !== pla[0]),
      { ...(pla[1] as OcrItem), t: "A2", y: 0.36 },
      { ...(pla[2] as OcrItem), t: "A3", y: 0.36 },
    ];
    expect(amsSpots(twoLabels, CAPTURE).spots.map((s) => s.slot)).toEqual(["A2", "A3", "Ext"]);
    const muddled = amsItems().map((i) => (i.t === "29%" ? { ...i, t: "• 26% O-" } : i));
    expect(amsSpots(muddled, CAPTURE).humidity).toBeNull();
    const over = amsItems().map((i) => (i.t === "29%" ? { ...i, t: "290%" } : i));
    expect(amsSpots(over, CAPTURE).humidity).toBeNull();
  });

  test("counts an empty slot, and keeps another unit's slot out of the first unit's four", () => {
    // The real panel that read A1 PLA, A2 PLA, A3 PETG, A4 ABS: A2 says "Empty", and the AMS HT's ABS sits in the
    // auxiliary nozzle's panel, between the first unit's four and Ext. Its label isn't read, so it is left out.
    const { spots, humidity } = amsSpots(emptyItems(), CAPTURE);
    expect(spots.map((s) => [s.slot, s.material])).toEqual([
      ["A1", "PLA"],
      ["A2", "EMPTY"],
      ["A3", "PLA"],
      ["A4", "PETG"],
      ["Ext", "PLA"],
    ]);
    // Each unit shows its own humidity: the first unit's is the leftmost, 21 % (the AMS HT's said 37 %).
    expect(humidity).toBe(21);
    // Without the empty slot's word, three columns and no labels name nothing, rather than A1 to A3.
    const unread = emptyItems().filter((i) => i.t !== "Empty");
    expect(amsSpots(unread, CAPTURE).spots.map((s) => s.slot)).toEqual(["Ext"]);
  });

  test("reads a panel with no Ext column, and one with nothing on it", () => {
    const noExt = amsItems().filter((i) => i.t !== "Ext" && i.t !== "?");
    expect(amsSpots(noExt, CAPTURE).spots.map((s) => s.slot)).toEqual(["A1", "A2", "A3", "A4"]);
    expect(amsSpots([], CAPTURE)).toEqual({ spots: [], humidity: null });
  });

  test("takes each slot's colour from its swatch, and finds the bold path from A3", () => {
    const read = amsSpots(amsItems(), CAPTURE);
    expect(readAms(read, AMS_COLOURS)).toEqual({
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
  });

  test("finds no feeding path when every path is thin, as at layer 0 and while downloading", () => {
    const thin = AMS_COLOURS.map((c, k) => (k === 7 ? ([99, 99, 103] as const) : c));
    expect(readAms(amsSpots(amsItems(), CAPTURE), thin).feeding).toEqual([]);
  });

  test("finds a black filament's bold path, darker than the panel", () => {
    const black = AMS_COLOURS.map((c, k) =>
      k === 1 ? ([35, 35, 38] as const) : k === 7 ? ([99, 99, 103] as const) : c,
    );
    expect(readAms(amsSpots(amsItems(), CAPTURE), black).feeding).toEqual(["A1"]);
  });

  test("doesn't guess with fewer than three paths, or a filament whose mix is the thin grey", () => {
    const read = amsSpots(amsItems(), CAPTURE);
    expect(readAms({ ...read, spots: read.spots.slice(2, 4) }, AMS_COLOURS.slice(6, 12)).feeding).toEqual([]);
    const grey = AMS_COLOURS.map((c, k) =>
      k === 6 ? ([128, 128, 130] as const) : k === 7 ? ([99, 99, 103] as const) : c,
    );
    expect(readAms(read, grey).feeding).toEqual([]);
    expect(readAms(read, []).slots[0]?.colour).toBe("#000000");
  });
});

describe("the print controls", () => {
  test("are sampled along the bar's line, over the real pause icon", () => {
    const strip = controlStrip(fixture("device-printing-a3"), CAPTURE) as Box[];
    expect(strip).toHaveLength(22);
    // The orange bars were found at 0.5552 to 0.5614 across and 0.6543 to 0.6632 down.
    expect(strip.some((b) => b.x < 0.5583 && b.x + b.w > 0.5583)).toBe(true);
    expect(strip[0]?.y).toBeGreaterThan(0.653);
    expect((strip[0]?.y ?? 0) + (strip[0]?.h ?? 0)).toBeLessThan(0.6632);
    expect(controlStrip(fixture("device-downloading"), CAPTURE)).toHaveLength(22);
  });

  test("aren't sampled without the panel, its layer line, or a line under it", () => {
    expect(controlStrip([item("Camera", 0.13, 0.07)], CAPTURE)).toBeNull();
    expect(controlStrip([item("Printing Progress", 0.13, 0.58)], CAPTURE)).toBeNull();
    const panel = item("Printing Progress", 0.13, 0.58);
    const percent = item("2 %", 0.205, 0.632, 0.02, 0.015);
    const layer = item("Layer: 1/185", 0.43, 0.634, 0.04, 0.01);
    // No layer line: where the bar ends is unknown.
    expect(controlStrip([panel, percent, item("Printing", 0.205, 0.67)], CAPTURE)).toBeNull();
    // No line under it, or one too far down to be the next.
    expect(controlStrip([panel, percent, layer], CAPTURE)).toBeNull();
    expect(
      controlStrip([panel, percent, layer, item("The task was canceled.", 0.13, 0.7267)], CAPTURE),
    ).toBeNull();
    expect(controlStrip([panel, percent, layer, item("Printing", 0.205, 0.67)], CAPTURE)).toHaveLength(22);
  });

  test.each([
    ["pause", "pause"],
    ["resume", "resume"],
    ["grey", null],
  ] as const)("read as %s show %s", (strip, shown) => {
    expect(controlsShown(STRIP[strip])).toBe(shown);
  });

  test("tell the red stop and grey from orange", () => {
    expect(
      controlsShown([
        [205, 71, 52],
        [120, 120, 120],
        [0, 0, 0],
      ]),
    ).toBeNull();
    expect(controlsShown([[90, 60, 200]])).toBeNull();
  });

  test("say nothing over the progress bar's green fill when the time left wasn't read", () => {
    // Edited from the real reading: without "-6h43min", the bar's end is taken from the layer's line, and the
    // boxes start on the bar (0.479), never reaching the stop square (0.573).
    const items = fixture("device-printing-a3").filter((i) => i.t !== "-6h43min");
    const strip = controlStrip(items, CAPTURE) as Box[];
    expect(strip[0]?.x).toBeLessThan(0.51);
    expect((strip.at(-1)?.x ?? 1) + (strip.at(-1)?.w ?? 0)).toBeLessThan(0.5734);
    // Late in a print, the bar is filled green (#00AE42) up to its end at 0.51; then the panel, then pause.
    const late = strip.map(
      (b): Rgb =>
        b.x + b.w <= 0.51 ? [0, 174, 66] : b.x > 0.555 && b.x < 0.561 ? [141, 94, 62] : [59, 59, 64],
    );
    expect(late.some((c) => c[1] === 174)).toBe(true);
    expect(controlsShown(late)).toBeNull();
  });

  test("count only the control just left of the stop square", () => {
    const green: Rgb = [0, 174, 66];
    const grey: Rgb = [59, 59, 64];
    const red: Rgb = [205, 71, 52];
    expect(controlsShown([green, ...Array<Rgb>(9).fill(grey), red])).toBeNull();
    expect(controlsShown([green, grey, red])).toBe("resume");
  });
});

describe("a pause", () => {
  // Edited from the real printing reading: no paused Device tab has been captured.
  const paused = (stage: string) =>
    fixture("device-printing-a3").map((i) => (i.t === "Printing" ? { ...i, t: stage } : i));

  test("is read from the stage, with its reason", () => {
    expect(parseDevice(paused("Paused (filament ran out)"))).toMatchObject({
      state: "paused",
      stage: "Paused (filament ran out)",
      pauseReason: "Paused (filament ran out)",
    });
  });

  test("is read from words elsewhere in the panel", () => {
    const items = [...fixture("device-printing-a3"), item("Filament runout", 0.3, 0.7)];
    expect(parseDevice(items)).toMatchObject({
      state: "paused",
      stage: "Printing",
      pauseReason: "Filament runout",
    });
  });

  test("isn't read from a job's name", () => {
    const items = fixture("device-printing-a3").map((i) =>
      i.t === "gridfinity-tray-6x5-x1" && i.y > 0.5 ? { ...i, t: "pause-test" } : i,
    );
    expect(parseDevice(items)).toMatchObject({ state: "printing", job: "pause-test", pauseReason: null });
  });
});

describe("slots asked of the dialog", () => {
  const a3 = parseSendDialog(fixture("send-dialog-a3"));

  test("match the dialog's, in any case", () => {
    expect(slotMismatch(a3, ["A3"])).toBeNull();
    expect(slotMismatch(a3, ["a3"])).toBeNull();
  });

  test("name both mappings when they differ", () => {
    expect(slotMismatch(a3, ["A2"])).toBe("asked for A2, but the dialog maps PLA (main nozzle) to A3");
    expect(slotMismatch(a3, ["A3", "A4"])).toBe(
      "asked for A3, A4, but the dialog maps PLA (main nozzle) to A3",
    );
    expect(slotMismatch({ ...a3, filaments: [] }, ["A3"])).toBe(
      "asked for A3, but the dialog maps no filament",
    );
  });

  test("are compared in the dialog's order: the main nozzle's left to right, then the auxiliary's", () => {
    // Edited: three chips, read by text recognition in an order of its own.
    const d = parseSendDialog([
      item("Send print job", 0.1, 0.01),
      item("Main Nozzle", 0.04, 0.43),
      item("Auxiliary Nozzle", 0.55, 0.43),
      item("PETG", 0.6, 0.49),
      item("Ext", 0.6, 0.52),
      item("PLA", 0.2, 0.489),
      item("A1", 0.2, 0.52),
      item("PETG", 0.07, 0.57),
      item("A4", 0.07, 0.6),
      item("PLA", 0.07, 0.49),
      item("A3", 0.07, 0.521),
      item("Timelapse", 0.02, 0.68),
    ]);
    expect(d.filaments.map((f) => f.slot)).toEqual(["A3", "A1", "A4", "Ext"]);
    expect(slotMismatch(d, ["A3", "A1", "A4", "Ext"])).toBeNull();
    expect(slotMismatch(d, ["A1", "A3", "A4", "Ext"])).not.toBeNull();
  });
});

describe("nearSlots", () => {
  const slots = [
    { slot: "A1", material: "PLA", colour: "#000000" },
    { slot: "A2", material: "PLA", colour: "#FFFFFF" },
    { slot: "A3", material: "PLA", colour: "#F8F5F3" },
    { slot: "A4", material: "PETG", colour: "#EFF0EF" },
  ];
  test("are the same material's slots close in colour", () => {
    expect(nearSlots(slots, slots[2] as (typeof slots)[number]).map((s) => s.slot)).toEqual(["A2"]);
    expect(nearSlots(slots, slots[0] as (typeof slots)[number])).toEqual([]);
  });
});

describe("the camera's play button guard", () => {
  const area = playArea(fixture("device-printing"), CAPTURE) as PlayArea;

  test("finds the camera picture and the zones to keep out of from the Device tab's labels", () => {
    // The picture spans 0.124 to 0.666 across and 0.088 to 0.530 down in the real captures; its button sits at
    // its middle, about (0.395, 0.309).
    expect(area.centre.x).toBeCloseTo(0.395, 2);
    expect(area.centre.y).toBeCloseTo(0.309, 2);
    expect(area.panel.x).toBeCloseTo(0.124, 3);
    expect(area.panel.x + area.panel.w).toBeCloseTo(0.666, 2);
    // From 80 points above the Printing Progress header down, and 40 points around the print controls.
    expect(area.noGo[0]).toMatchObject({ x: 0, w: 1 });
    expect(area.noGo[0]?.y).toBeCloseTo(0.5777 - 80 / CAPTURE.h, 4);
    expect(area.noGo).toHaveLength(2);
  });

  test("names what is missing instead: the panel's edges, or the Printing Progress header", () => {
    const items = fixture("device-printing");
    expect(
      playArea(
        items.filter((i) => i.t !== "Control"),
        CAPTURE,
      ),
    ).toContain("Camera and Control labels");
    expect(
      playArea(
        items.filter((i) => i.t !== "Camera"),
        CAPTURE,
      ),
    ).toContain("Camera and Control labels");
    expect(
      playArea(
        items.filter((i) => i.t !== "Printing Progress"),
        CAPTURE,
      ),
    ).toContain("Printing Progress");
    // Without the progress panel's lines, the controls can't be placed: the zone under the header still holds.
    const bare = items.filter((i) => i.y < 0.58 || i.x > 0.6);
    expect((playArea(bare, CAPTURE) as PlayArea).noGo).toHaveLength(1);
  });

  test("finds the real button by a cross through the picture, and knows it by its rings", () => {
    expect(crossBoxes(area.centre, CAPTURE)).toHaveLength(94);
    const found = buttonCentre(area.centre, CAMERA_BUTTON.cross, CAPTURE);
    // Measured on the capture: the disc's middle at 0.3950, 0.3089.
    expect(found?.x).toBeCloseTo(0.395, 2);
    expect(found?.y).toBeCloseTo(0.309, 2);
    expect(buttonBoxes(found as Point, CAPTURE)).toHaveLength(17);
    expect(isPlayButton(CAMERA_BUTTON.button)).toBe(true);
    expect(playRefusal(found as Point, area, CAPTURE)).toBeNull();
  });

  test("finds no button where the cross misses a disc", () => {
    const grey: Rgb = [100, 101, 101];
    const dark: Rgb = [56, 56, 56];
    expect(buttonCentre(area.centre, Array<Rgb>(94).fill(grey), CAPTURE)).toBeNull();
    // A dark patch the size of the whole cross is no disc: its chords are too long.
    expect(buttonCentre(area.centre, Array<Rgb>(94).fill(dark), CAPTURE)).toBeNull();
    // Nor a speck: chords too short.
    const speck = Array<Rgb>(94).fill(grey);
    speck[23] = dark;
    speck[47 + 23] = dark;
    expect(buttonCentre(area.centre, speck, CAPTURE)).toBeNull();
    // A row on the button and a column off it.
    const half = [...CAMERA_BUTTON.cross.slice(0, 47), ...Array<Rgb>(47).fill(grey)];
    expect(buttonCentre(area.centre, half, CAPTURE)).toBeNull();
  });

  test("doesn't take other pixels for the button", () => {
    const [centre, ...rings] = CAMERA_BUTTON.button;
    expect(isPlayButton(CAMERA_BUTTON.button.slice(1))).toBe(false);
    expect(isPlayButton([[56, 56, 56], ...rings])).toBe(false);
    expect(isPlayButton([centre as Rgb, ...rings.slice(0, 7), [120, 120, 120], ...rings.slice(8)])).toBe(
      false,
    );
    // No edge: dark all round, beyond the disc too.
    expect(isPlayButton([centre as Rgb, ...Array<Rgb>(16).fill([56, 56, 56])])).toBe(false);
  });

  test("refuses a button not wholly inside the picture, or touching a no-go zone", () => {
    const found = buttonCentre(area.centre, CAMERA_BUTTON.cross, CAPTURE) as Point;
    const near = (dx: number, dy: number) => ({ x: found.x + dx, y: found.y + dy });
    expect(playRefusal(near(-0.27, 0), area, CAPTURE)).toContain("isn't inside");
    expect(playRefusal(near(0.26, 0), area, CAPTURE)).toContain("isn't inside");
    expect(playRefusal(near(0, -0.21), area, CAPTURE)).toContain("isn't inside");
    expect(playRefusal(near(0, 0.21), area, CAPTURE)).toContain("isn't inside");
    const zone: PlayArea = { ...area, noGo: [{ x: found.x, y: found.y, w: 0.01, h: 0.01 }] };
    expect(playRefusal(found, zone, CAPTURE)).toContain("too close to the print controls");
    const beside: PlayArea = { ...area, noGo: [{ x: found.x + 0.1, y: found.y, w: 0.01, h: 0.01 }] };
    expect(playRefusal(found, beside, CAPTURE)).toBeNull();
  });
});
