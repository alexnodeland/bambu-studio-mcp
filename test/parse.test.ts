import { describe, expect, test } from "vitest";
import { BsmError } from "../src/errors.js";
import {
  clean,
  deriveState,
  diffDialogs,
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
  ] as const)("%s at %s%% is %s", (stage, percent, state) => {
    expect(deriveState(stage, percent)).toBe(state);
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
      cameraCapturedAt: null,
    });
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
