import { BsmError } from "./errors.js";
import type { Rgb } from "./screen.js";
import type {
  Ams,
  AmsSlot,
  Box,
  DeviceStatus,
  Expect,
  Filament,
  HistoryEntry,
  OcrItem,
  PrinterState,
  SendDialog,
  WebItem,
} from "./types.js";

/**
 * Reading Bambu Studio from recognized text. Its Prepare, Preview and Device views and its Send dialog
 * are drawn by the app itself, so accessibility can't read them: these functions take the lines that
 * macOS's text recognition finds in a screenshot, with their boxes, and pick the fields out by their
 * labels and positions. Tested against real captures (test/fixtures, with personal details replaced).
 */

const LEADING_NOISE = /^[^\p{L}\p{N}]+/u;

/** Letters text recognition sometimes reads from another script that look Latin ("Workshop Х2D", Cyrillic Х),
 * and Cyrillic Ze, which looks like a 3 ("АЗ" for the slot A3). */
const LOOKALIKES: Readonly<Record<string, string>> = {
  А: "A",
  В: "B",
  Е: "E",
  К: "K",
  М: "M",
  Н: "H",
  О: "O",
  Р: "P",
  С: "C",
  Т: "T",
  Х: "X",
  // Cyrillic Ze, read for a 3 in an AMS slot's name: the Send dialog's "A3" chip read as "АЗ~" (2026-12-02).
  З: "3",
  а: "a",
  е: "e",
  о: "o",
  р: "p",
  с: "c",
  у: "y",
  х: "x",
};
const LOOKALIKE = new RegExp(`[${Object.keys(LOOKALIKES).join("")}]`, "g");

/** Drop the icons and bullets text recognition reads before a label ("• > Workshop" → "Workshop"), and
 * turn look-alike letters back into Latin (and Ze into a 3). */
export function clean(text: string): string {
  return text
    .replace(LOOKALIKE, (c) => LOOKALIKES[c] as string)
    .replace(LEADING_NOISE, "")
    .trim();
}

const DURATION = /^(?=.*\d)(?:\d+d)?(?:\d+h)?(?:\d+m(?:in)?)?(?:\d+s)?$/;
// The weight, after the spool icon text recognition may read as a short word of its own ("C0 98.54 g", 2026-12-22).
const GRAMS = /^(?:\S{1,3}\s+)?(\d+(?:\.\d+)?)\s*g$/;
const MATERIAL = /^(PLA|PETG|ABS|ASA|TPU|PA|PC|PET|PVA|HIPS|PPS|PPA|BVOH|PE|PP|SUPPORT)(-[A-Z]+)?\b/i;
// An AMS HT's chip says "HT", its dropdown's chevron (read as V or Y), and the unit's letter wrapped onto a line
// of its own over the chip's border ("-A"), which text recognition mostly misses (2026-12-22).
const SLOT = /^(?:([A-D][1-4])|(Ext)|(HT)(?:\s*-\s*([A-H]))?)/;
const HT_UNIT = /^-\s*([A-H])$/;
const PLATE = /PEI|Plate|Cool|Engineering|High Temp|Textured|Smooth/i;

/** Lines the Send dialog always shows, which are not problems. */
const BENIGN = [
  /^Not satisfied with the grouping/i,
  /^If the filament\/nozzle/i,
  /^reused\./i,
  /^Don't show again/i,
  /^To ensure print quality/i,
];
const WARNING =
  /\b(busy|offline|disconnect\w*|error|fail\w*|unable|cannot|can't|mismatch\w*|insufficient|warning|please|not (?:support\w*|connect\w*|ready|match\w*|enough|found|available))\b/i;

/** A duration as the dialog shows it, or null. Text recognition reads a zero beside a unit letter as the letter O
 * ("25m0s" → "25mOs"), so in a word that has a real digit and is otherwise a duration, O counts as 0. */
function durationOf(text: string): string | null {
  const t = clean(text);
  if (!/\d/.test(t)) return null;
  const zeroed = t.replace(/[Oo]/g, "0");
  return DURATION.test(zeroed) ? zeroed : null;
}

/** "1h27m", "1h26min48s", "27m", "45s" → seconds; null if it isn't a duration. */
export function toSeconds(text: string): number | null {
  const t = text.trim();
  if (!DURATION.test(t)) return null;
  const units: Record<string, number> = { d: 86_400, h: 3_600, m: 60, min: 60, s: 1 };
  let total = 0;
  for (const m of t.matchAll(/(\d+)(min|d|h|m|s)/g)) {
    total += Number(m[1]) * (units[m[2] as string] as number);
  }
  return total;
}

function byY(a: OcrItem, b: OcrItem): number {
  return a.y - b.y;
}

function labelled(items: readonly OcrItem[], label: string): OcrItem | undefined {
  return items.find((i) => clean(i.t) === label);
}

/** An AMS HT's slot: "HT-A" when its unit's letter is read, on the chip's line or just under it; else "HT". */
function htSlot(chip: OcrItem, letter: string | undefined, section: readonly OcrItem[]): string {
  // Its dash is what tells the letter from a stray one, and clean() drops leading dashes: only the look-alikes go.
  const latin = (t: string) => t.replace(LOOKALIKE, (c) => LOOKALIKES[c] as string).trim();
  const under = section.find(
    (i) => i.y > chip.y && i.y - chip.y < 0.05 && Math.abs(i.x - chip.x) < 0.05 && HT_UNIT.test(latin(i.t)),
  );
  const unit =
    letter ?? (under === undefined ? undefined : (HT_UNIT.exec(latin(under.t)) as RegExpExecArray)[1]);
  return unit === undefined ? "HT" : `HT-${unit}`;
}

export function parseSendDialog(items: readonly OcrItem[]): SendDialog {
  if (labelled(items, "Send print job") === undefined) {
    throw new BsmError("DIALOG", "this is not Bambu Studio's Send print job dialog");
  }

  const header = items.filter((i) => i.y < 0.2 && i.x > 0.25);
  const duration = header.find((i) => durationOf(i.t) !== null);
  // The job's name is the header's top line: never its weight, whatever it is called.
  const topLine = [...header].sort(byY)[0];
  const grams = header.find((i) => i !== topLine && GRAMS.test(clean(i.t)));
  const job = header.filter((i) => i !== duration && i !== grams).sort(byY)[0];

  const printerLabel = labelled(items, "Printer");
  const printerLines = printerLabel
    ? items
        .filter((i) => i.y > printerLabel.y + 0.02 && i.y < printerLabel.y + 0.13 && i.x > 0.3 && i.x < 0.7)
        .sort(byY)
    : [];
  const model = printerLines.find((i) => /Bambu Lab/i.test(i.t));
  const printer = printerLines.find((i) => i !== model);

  const plate = items.find((i) => i.x > 0.7 && PLATE.test(clean(i.t)));

  const nozzleLabels = items.filter((i) => /^(Main|Auxiliary) Nozzle$/.test(clean(i.t)));
  const top = Math.min(...nozzleLabels.map((i) => i.y), 1);
  const end = items.find((i) => /^(Not satisfied|Timelapse)/.test(clean(i.t)))?.y ?? 1;
  const section = items.filter((i) => i.y > top && i.y < end);
  // In the dialog's order: the main nozzle's filaments, then the auxiliary's, each row left to right. Text
  // recognition gives its lines in an order of its own.
  const side = (i: OcrItem) => (i.x < 0.5 ? 0 : 1);
  const materials = section
    .filter((i) => MATERIAL.test(clean(i.t)))
    .sort((a, b) => side(a) - side(b) || (Math.abs(a.y - b.y) < 0.02 ? a.x - b.x : a.y - b.y));
  const slots = section.filter((i) => SLOT.test(clean(i.t)));
  const filaments: Filament[] = [];
  for (const m of materials) {
    const below = slots
      .filter((s) => s.y > m.y && s.y - m.y < 0.08 && Math.abs(s.x - m.x) < 0.08)
      .sort(byY)[0];
    if (below === undefined) continue;
    const slot = SLOT.exec(clean(below.t)) as RegExpExecArray;
    filaments.push({
      nozzle: m.x < 0.5 ? "main" : "auxiliary",
      material: (MATERIAL.exec(clean(m.t)) as RegExpExecArray)[0].toUpperCase(),
      slot: slot[1] ?? slot[2] ?? htSlot(below, slot[4], section),
    });
  }

  const notices = items
    .map((i) => clean(i.t))
    .filter((t) => WARNING.test(t) && !BENIGN.some((b) => b.test(t)));

  const sendLabel = items.find((i) => clean(i.t) === "Send" && i.y > 0.8);
  const messages = messagesOf(items, sendLabel?.y ?? 1);
  const send: Box | null = sendLabel
    ? { x: sendLabel.x, y: sendLabel.y, w: sendLabel.w, h: sendLabel.h }
    : null;

  const durationText = duration ? durationOf(duration.t) : null;
  return {
    job: job ? clean(job.t) : null,
    duration: durationText,
    seconds: durationText === null ? null : toSeconds(durationText),
    grams: grams ? Number((GRAMS.exec(clean(grams.t)) as RegExpExecArray)[1]) : null,
    printer: printer ? clean(printer.t) : null,
    model: model ? clean(model.t) : null,
    plate: plate ? clean(plate.t).replace(/\s*(\.\.\.|…)$/, "") : null,
    filaments,
    notices,
    messages,
    send,
  };
}

/** The print options' rows: their labels, and their Auto, On and Off buttons (read alone or several at once). */
const OPTION =
  /^(?:Timelapse|Flow Dynamics|Auto Bed Leveling|Nozzle Offset|(?:Auto|On|Off)(?: (?:Auto|On|Off))*$)/;

/**
 * What the dialog says between its print options and its Send button: Bambu Studio's orange notes, such as
 * "If the filament/nozzle of the main extruder hasn't changed, the last calibration value will be reused. …".
 * Each note is one string, its wrapped lines joined. The "Don't show again" link under a note isn't one.
 */
function messagesOf(items: readonly OcrItem[], bottom: number): string[] {
  const options = items.filter((i) => OPTION.test(clean(i.t)));
  if (options.length === 0) return [];
  const top = Math.max(...options.map((i) => i.y + i.h));
  const lines = items
    .filter((i) => i.y >= top && i.y + i.h <= bottom && !/^Don't show again/i.test(clean(i.t)))
    .sort(byY);
  const notes: Array<{ text: string; last: OcrItem }> = [];
  for (const line of lines) {
    const text = clean(line.t);
    if (text === "") continue;
    const prev = notes.at(-1);
    // A wrapped line starts where its note's first line did, right under the line before it.
    if (
      prev !== undefined &&
      Math.abs(line.x - prev.last.x) < 0.02 &&
      line.y - (prev.last.y + prev.last.h) < line.h
    ) {
      prev.text = `${prev.text} ${text}`;
      prev.last = line;
    } else notes.push({ text, last: line });
  }
  return notes.map((n) => n.text);
}

export function deriveState(stage: string | null, percent: number | null): PrinterState {
  const s = stage ?? "";
  if (/finish|complete/i.test(s)) return "finished";
  if (/pause/i.test(s)) return "paused";
  if (/cancel/i.test(s)) return "canceled";
  if (/fail|error|abort/i.test(s)) return "failed";
  if (/idle/i.test(s)) return "idle";
  if (/homing|heating|level|calibrat|prepar|download|clean|cooling|wait|check|load/i.test(s))
    return "preparing";
  if (percent === null) return "unknown";
  return percent >= 100 ? "finished" : "printing";
}

/**
 * Whether a stage is Bambu Studio's own before the printer runs a job it was sent: "Downloading...(100%)" while
 * the printer fetches the file, or a bare "Preparing". A stage the printer runs, such as "Preparing AMS" or
 * "Homing toolhead", means the job has started.
 */
export function isPending(stage: string | null): boolean {
  return /^download/i.test(stage ?? "") || /^preparing\W*$/i.test(stage ?? "");
}

/** Stages Bambu Studio shows (its get_stage_string), for putting back a letter text recognition misread. */
const STAGES = [
  "Printing",
  "Auto bed leveling",
  "Heatbed preheating",
  "Vibration compensation",
  "Changing filament",
  "M400 pause",
  "Paused (filament ran out)",
  "Heating nozzle",
  "Calibrating dynamic flow",
  "Scanning bed surface",
  "Inspecting first layer",
  "Identifying build plate type",
  "Homing toolhead",
  "Cleaning nozzle tip",
  "Checking extruder temperature",
  "Paused by the user",
  "Filament unloading",
  "Filament loading",
  "Cooling chamber",
  "Heating chamber",
  "Printing calibration lines",
];

/** A stage as Bambu Studio says it: one it knows when the reading is a letter off ("Printind" is "Printing"). */
function stageOf(text: string): string {
  return STAGES.find((s) => oneLetterApart(s, text)) ?? text;
}

/** Two strings one letter apart (a letter changed, added or dropped), where that letter isn't a digit. */
export function oneLetterApart(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1 || a === b) return false;
  let i = 0;
  while (i < Math.min(a.length, b.length) && a[i] === b[i]) i++;
  const tail = (s: string, n: number) => s.slice(i + n);
  const changed = [a[i], b[i]].filter((c): c is string => c !== undefined);
  if (changed.some((c) => /\d/.test(c))) return false;
  if (a.length === b.length) return tail(a, 1) === tail(b, 1);
  return a.length > b.length ? tail(a, 1) === tail(b, 0) : tail(a, 0) === tail(b, 1);
}

/**
 * The time left, "-1h26min" on the Device tab, less its minus. Text recognition reads a zero there as the letter O
 * ("-Omin", 2026-12-02) and could read a one as I or l: in a word that is otherwise a duration, they count as digits.
 */
export function remainingOf(text: string): string | null {
  const m = /(?:^|\s)[-–—−]\s*(\S+)$/.exec(text.trim());
  if (m === null) return null;
  const t = (m[1] as string).replace(/[Oo]/g, "0").replace(/[Il|]/g, "1");
  return DURATION.test(t) ? t : null;
}

/** When the camera's still was taken, "2026-12-02 17:36:22". Its line's start can be lost over the picture
 * ("tured at 2026-12-02 17:36:22" for "Non-live image. Captured at …", 2026-12-02). */
const CAPTURED = /tured at\s+(\d{4}-\d{2}-\d{2}\s+\d{1,2}:\d{2}(?::\d{2})?)/;

/** Whether the camera shows live video: true with its "Live" mark, false over a still or a closed view. */
function cameraLive(items: readonly OcrItem[]): boolean | null {
  if (items.some((i) => /Non-live|tured at|Temporarily closed/i.test(i.t))) return false;
  return items.some((i) => clean(i.t) === "Live") ? true : null;
}

/** The Printing Progress panel's lines under its label. */
function regionOf(items: readonly OcrItem[], label: OcrItem): OcrItem[] {
  return items.filter((i) => i.y > label.y + 0.01 && i.y < label.y + 0.15);
}

/**
 * The percentage, and the item in its place: the percentage, or the "N/A" read there while the printer fetches
 * a job (the stage under it then says "Downloading..."). With no job, the name's line above reads "N/A" too.
 */
function percentOf(
  region: readonly OcrItem[],
  label: OcrItem,
): { pct: OcrItem | undefined; anchor: OcrItem | undefined } {
  const pct = region.find((i) => /^\d{1,3}\s*%$/.test(clean(i.t)));
  const anchor =
    pct ??
    region
      .filter((i) => i.x > label.x + 0.04 && i.x < label.x + 0.2)
      .sort(byY)
      .slice(1)
      .find((i) => clean(i.t) === "N/A");
  return { pct, anchor };
}

export function parseDevice(items: readonly OcrItem[]): DeviceStatus {
  const sidebar = items.filter((i) => i.x < 0.12 && i.y > 0.05 && i.y < 0.1).sort(byY)[0];
  const captured = items.map((i) => CAPTURED.exec(i.t)?.[1]).find((c) => c !== undefined);
  const base: DeviceStatus = {
    printer: sidebar ? clean(sidebar.t) : null,
    state: "unknown",
    job: null,
    stage: null,
    percent: null,
    layer: null,
    remaining: null,
    finish: null,
    pauseReason: null,
    cameraLive: cameraLive(items),
    cameraCapturedAt: captured === undefined ? null : captured.replace(/\s+/, " "),
  };
  const label = labelled(items, "Printing Progress");
  if (label === undefined) return base;

  const region = regionOf(items, label);
  const { pct, anchor } = percentOf(region, label);
  const percent = pct ? Number.parseInt(clean(pct.t), 10) : null;
  const column = (i: OcrItem) => i.x > label.x + 0.04 && i.x < label.x + 0.2;
  const stageItem = anchor
    ? region.filter((i) => Math.abs(i.x - anchor.x) < 0.03 && i.y > anchor.y + 0.01).sort(byY)[0]
    : undefined;
  // The job's column, right of the plate's thumbnail (where the Bambu Lab logo reads as text), and
  // not the "N/A" shown when there is no job.
  const jobItem = region
    .filter((i) => i !== pct && i !== stageItem && column(i) && !/^(\d+|N\/A)$/.test(clean(i.t)))
    .sort(byY)[0];
  const canceled = items.some((i) => /task was cancel+ed/i.test(i.t));
  const layer = items.map((i) => /Layer:?\s*(\d+)\s*\/\s*(\d+)/.exec(i.t)).find((m) => m !== null);
  const remaining = region.map((i) => remainingOf(i.t)).find((r) => r !== null);
  const finishItem = items.find((i) => (afterFinish(i.t) ?? "") !== "");
  const stage = stageItem ? stageOf(clean(stageItem.t)) : null;
  // A pause shows as its stage ("Paused (filament ran out)", "Paused by the user", "M400 pause"), or as words
  // elsewhere in the panel. Unproven live: no paused Device tab has been captured yet.
  const paused = [stageItem, ...region.filter((i) => i !== jobItem && i !== stageItem)].find(
    (i) => i !== undefined && PAUSED.test(i.t),
  );
  const state = canceled ? "canceled" : paused ? "paused" : deriveState(stage, percent);

  return {
    ...base,
    state,
    pauseReason: paused ? clean(paused.t) : null,
    job: jobItem ? clean(jobItem.t) : null,
    stage,
    percent,
    layer: layer ? { current: Number(layer[1]), total: Number(layer[2]) } : null,
    remaining: remaining ?? null,
    finish: finishItem ? finishOf(finishItem, items) : null,
  };
}

const FINISH = "Estimated finish time:";

/** The text after "Estimated finish time:", or null without it. Sliced, not matched: an unanchored ".*" after
 * the label is slow on text that repeats it (CodeQL's js/polynomial-redos). */
export function afterFinish(text: string): string | null {
  const at = text.indexOf(FINISH);
  return at < 0 ? null : text.slice(at + FINISH.length).trim();
}

/** Words that say a print is paused, or why. */
export const PAUSED = /\bpaus(?:e|ed|ing)\b|filament run ?out|ran out/i;

/**
 * The estimated finish time as shown, "00:34", and the green badge beside it when it falls on a later day:
 * "00:34 +1" is tomorrow. Text recognition reads the badge as an item of its own, "+1" (2026-12-02).
 */
function finishOf(line: OcrItem, items: readonly OcrItem[]): string {
  const time = afterFinish(line.t) as string;
  const end = line.x + line.w;
  const badge = items.find(
    (i) =>
      /^\+\s?\d+$/.test(i.t.trim()) && Math.abs(i.y - line.y) < 0.01 && i.x > end - 0.005 && i.x < end + 0.03,
  );
  return badge === undefined ? time : `${time} ${badge.t.replace(/\s/g, "")}`;
}

/** A printer that is idle, has finished or had its job canceled takes a new one (once its bed is clear). */
export function isReady(state: PrinterState): boolean {
  return state === "idle" || state === "finished" || state === "canceled";
}

const COMPARED = ["job", "duration", "grams", "printer", "model", "plate"] as const;

/** Every way two readings of the dialog differ, as human-readable lines. Empty when they match. */
export function diffDialogs(before: SendDialog, now: SendDialog): string[] {
  const out: string[] = [];
  for (const key of COMPARED) {
    if (before[key] !== now[key]) out.push(`${key}: ${String(before[key])} → ${String(now[key])}`);
  }
  const f = (d: SendDialog) => d.filaments.map((x) => `${x.nozzle}:${x.material}@${x.slot}`).join(",");
  if (f(before) !== f(now)) out.push(`filaments: ${f(before)} → ${f(now)}`);
  return out;
}

function includes(have: string | null, want: string): boolean {
  return (have ?? "").toLowerCase().includes(want.toLowerCase());
}

function sameList(have: readonly string[], want: readonly string[]): boolean {
  const a = [...have].map((s) => s.toUpperCase()).sort();
  const b = [...want].map((s) => s.toUpperCase()).sort();
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/** Every expectation the dialog fails, as human-readable lines. Empty when it meets them all. */
/** An AMS slot's name as the Send dialog's chips give it, and as preview and send take it: "A1" to "D4", an AMS
 * HT's "HT-A" (or "HT" when its unit's letter can't be read), or "Ext"; any case. */
export const SLOT_NAME = /^(?:[A-D][1-4]|Ext|HT(?:-[A-H])?)$/i;
/** An AMS slot's name as status gives it, which slot-colour takes: also a lone unit letter, "A", which is how the
 * Device tab names a one-slot AMS HT's slot; any case. */
export const AMS_SLOT_NAME = /^(?:[A-H][1-4]?|Ext)$/i;

/**
 * Why the dialog doesn't map its filaments to these slots, one per filament in the dialog's order (the main
 * nozzle's, then the auxiliary's, each left to right), naming both mappings; null when it does.
 */
export function slotMismatch(dialog: SendDialog, want: readonly string[]): string | null {
  const have = dialog.filaments.map((f) => f.slot.toUpperCase());
  const asked = want.map((s) => s.toUpperCase());
  if (have.length === asked.length && have.every((s, k) => s === asked[k])) return null;
  const shown =
    dialog.filaments.map((f) => `${f.material} (${f.nozzle} nozzle) to ${f.slot}`).join(", ") ||
    "no filament";
  return `asked for ${want.join(", ")}, but the dialog maps ${shown}`;
}

/** The other slots of the same material whose colour is close to this one's, which colour matching could pick. */
export function nearSlots(slots: readonly AmsSlot[], slot: AmsSlot): AmsSlot[] {
  const rgb = (h: string) => [1, 3, 5].map((k) => Number.parseInt(h.slice(k, k + 2), 16)) as unknown as Rgb;
  return slots.filter(
    (s) => s !== slot && s.material === slot.material && distance(rgb(s.colour), rgb(slot.colour)) < 40,
  );
}

export function unmet(dialog: SendDialog, expect: Expect): string[] {
  const out: string[] = [];
  for (const key of ["job", "printer", "plate"] as const) {
    const want = expect[key];
    if (want !== undefined && !includes(dialog[key], want))
      out.push(`${key}: expected "${want}", dialog shows ${String(dialog[key])}`);
  }
  const squash = (t: string | null) => (t ?? "").replace(/\s+/g, "");
  if (expect.duration !== undefined && squash(dialog.duration) !== squash(expect.duration)) {
    out.push(`duration: expected "${expect.duration}", dialog shows ${String(dialog.duration)}`);
  }
  // `!(… <= 0.5)`, not `… > 0.5`: a NaN on either side must fail the check, not pass it.
  if (
    expect.grams !== undefined &&
    (dialog.grams === null || !(Math.abs(dialog.grams - expect.grams) <= 0.5))
  ) {
    out.push(`grams: expected ${expect.grams}, dialog shows ${String(dialog.grams)}`);
  }
  const slots = dialog.filaments.map((f) => f.slot);
  if (expect.slots !== undefined && !sameList(slots, expect.slots)) {
    out.push(`slots: expected ${expect.slots.join(",")}, dialog shows ${slots.join(",") || "none"}`);
  }
  const materials = dialog.filaments.map((f) => f.material);
  if (expect.materials !== undefined && !sameList(materials, expect.materials)) {
    out.push(
      `materials: expected ${expect.materials.join(",")}, dialog shows ${materials.join(",") || "none"}`,
    );
  }
  return out;
}

const STARTED = /^\((\d{4})\/(\d{2})\/(\d{2}) (\d{2}:\d{2})\)$/;
const PRINT_TIME = /^\d+(?:\.\d+)?(?:h|min|s)$/;
const RESULTS: ReadonlySet<string> = new Set(["success", "canceled", "printing", "failed"]);

/**
 * The prints on Bambu Studio's Print History page, from its texts in document order (exact, from accessibility).
 * Each card reads [Gcode] title, print time, printer, plate, (start), [result]. A card is found by its start
 * and read backwards from there, so a card missing a field is skipped rather than misread. `complete` when the
 * page says it has no more to load.
 */
export function parseHistory(items: readonly WebItem[]): { entries: HistoryEntry[]; complete: boolean } {
  const t = items.map((i) => i.t.trim());
  const entries: HistoryEntry[] = [];
  t.forEach((text, i) => {
    const m = STARTED.exec(text);
    if (m === null || i < 4) return;
    const [title, duration, printer, plate] = t.slice(i - 4, i) as [string, string, string, string];
    if (!PRINT_TIME.test(duration) || !/^Plate \d+/.test(plate)) return;
    const after = (t[i + 1] ?? "").toLowerCase();
    entries.push({
      title,
      own: t[i - 5] === "Gcode",
      duration,
      printer,
      plate,
      started: `${m[1]}-${m[2]}-${m[3]} ${m[4]}`,
      result: RESULTS.has(after) ? after : null,
    });
  });
  return { entries, complete: t.includes("No more data") };
}

/** Points to a fraction of the window, across or down. */
interface Size {
  w: number;
  h: number;
}

/** A colour's hue in degrees, its saturation and its brightest channel. */
function hsv([r, g, b]: Rgb): { hue: number; sat: number; max: number } {
  const max = Math.max(r, g, b);
  const span = max - Math.min(r, g, b);
  if (span === 0) return { hue: 0, sat: 0, max };
  const h = max === r ? ((g - b) / span) % 6 : max === g ? (b - r) / span + 2 : (r - g) / span + 4;
  return { hue: (h * 60 + 360) % 360, sat: span / max, max };
}

/**
 * Boxes to sample along the progress bar's line, right of its end, where Bambu Studio draws its print controls:
 * the parts skip icon, then pause (two orange bars, #FF6F00) or resume (a green triangle, #00AE42), then stop
 * (red). The bar runs under the percentage's line, to where that line's right half (the layer and the time
 * left) ends, halfway down to the next line. Null when those lines aren't read.
 */
export function controlStrip(items: readonly OcrItem[], size: Size): Box[] | null {
  const label = labelled(items, "Printing Progress");
  if (label === undefined) return null;
  const region = regionOf(items, label);
  const { anchor } = percentOf(region, label);
  if (anchor === undefined) return null;
  // Without the line's right half, the bar's end is unknown, and boxes from the percentage on would fall on the
  // bar itself, whose filled part is green.
  const right = region.filter((i) => Math.abs(i.y - anchor.y) < 0.01 && i.x > label.x + 0.25);
  if (right.length === 0) return null;
  const end = Math.max(...right.map((i) => i.x + i.w));
  const top = Math.max(...[anchor, ...right].map((i) => i.y + i.h));
  const next = region.filter((i) => i.y > top).sort(byY)[0];
  // The next line sits about 0.025 of the window lower; much further, and it isn't the one under the bar.
  if (next === undefined || next.y - top > 0.035) return null;
  const mid = (top + next.y) / 2;
  return Array.from({ length: 22 }, (_, k) => ({
    x: end + (10 + 6 * k) / size.w,
    y: mid - 4 / size.h,
    w: 6 / size.w,
    h: 8 / size.h,
  }));
}

/**
 * Which control the strip shows: "pause" (orange) while a print runs, "resume" (green) while it is paused. Only
 * the few boxes just left of the red stop square count: when the time left isn't read, the strip starts earlier,
 * on the progress bar, whose filled part is green too; the stop square isn't in reach then, and nothing is said.
 */
export function controlsShown(colours: readonly Rgb[]): "pause" | "resume" | null {
  const kinds = colours.map((c) => {
    const { hue, sat, max } = hsv(c);
    if (sat <= 0.25 || max < 90) return null;
    if (hue < 15 || hue >= 345) return "red";
    if (hue < 45) return "orange";
    return hue >= 90 && hue < 170 ? "green" : null;
  });
  const stop = kinds.indexOf("red");
  // Pause or resume sits about 30 points left of the stop square: within eight boxes of 6 points.
  const before = stop < 0 ? [] : kinds.slice(Math.max(0, stop - 8), stop);
  if (before.includes("orange")) return "pause";
  return before.includes("green") ? "resume" : null;
}

/**
 * The AMS panel's box in the window, to read again on its own: text recognition reads its small labels far
 * better there than in the whole window, which missed "PETG" and "?" (2026-12-02). It ends under the
 * Auto-refill button and starts 260 points above it, left of it to the window's right edge.
 */
export function amsBox(items: readonly OcrItem[], size: Size): Box | null {
  const refill = labelled(items, "Auto-refill");
  if (refill === undefined) return null;
  const x = Math.max(0, refill.x - 30 / size.w);
  const y = Math.max(0, refill.y - 260 / size.h);
  return { x, y, w: 1 - x, h: refill.y + refill.h + 20 / size.h - y };
}

/** One slot read in the AMS panel, and where to sample its swatch, its path below, and the panel beside that. */
export interface AmsSpot {
  slot: string;
  material: string;
  swatch: Box;
  path: Box;
  beside: Box;
}

const SLOT_LABEL = /^([A-D])([1-4])/;
/** What an AMS slot with nothing loaded says on its swatch. */
const EMPTY = /^Empty$/i;
/** The distance between neighbouring slots' swatches in one AMS unit, in points (Bambu Studio 02.09.02.62 and
 * 02.09.02.65 on an X2D: 63 in both). */
const SLOT_PITCH = 63;

/**
 * The AMS panel's slots, from its own reading in window coordinates: each slot's material is written on its
 * swatch ("PLA", "PETG", "?", or "Empty" when nothing is loaded), in a row; "Ext" heads the external spool's
 * column. The first unit's four slots are named left to right when all four are read. Otherwise by the slot
 * labels above them that were read ("A2", "АЗ"; A1's and A4's sit on icons and weren't), and the spacing they
 * give; a slot that can't be named is left out. A swatch further right than the first unit's four is another
 * unit's, such as the one-slot AMS HT an X2D shows in a nozzle's panel: its label isn't read, so it
 * is left out (accessibility names it). Sizes in points are from Bambu Studio 02.09.02.62 on an X2D.
 */
export function amsSpots(
  items: readonly OcrItem[],
  size: Size,
): { spots: AmsSpot[]; humidity: number | null } {
  const ext = labelled(items, "Ext");
  const centre = (i: OcrItem) => i.x + i.w / 2;
  // clean() would drop a lone "?", which is all the slot of an unknown filament says.
  const unknown = (i: OcrItem) => i.t.trim() === "?";
  const empty = (i: OcrItem) => EMPTY.test(clean(i.t));
  const named = items.filter((i) => MATERIAL.test(clean(i.t)) || unknown(i) || empty(i));
  const row = named.map((i) => i.y).sort((a, b) => a - b)[Math.floor(named.length / 2)] ?? 0;
  const swatches = named.filter((i) => Math.abs(i.y - row) < 0.02).sort((a, b) => a.x - b.x);
  const isExt = (i: OcrItem) =>
    ext !== undefined && i.y > ext.y && Math.abs(centre(i) - centre(ext)) < 25 / size.w;
  const columns = swatches.filter((i) => !isExt(i) && (ext === undefined || centre(i) < ext.x));
  // One unit's four swatches span three pitches from its first: half a pitch more allows for where the words sit.
  const start = columns.length === 0 ? 0 : centre(columns[0] as OcrItem);
  const ams = columns.filter((i) => centre(i) - start <= (3.5 * SLOT_PITCH) / size.w);
  const labels = items
    .map((i) => ({ m: SLOT_LABEL.exec(clean(i.t)), x: centre(i), y: i.y }))
    .filter((l): l is { m: RegExpExecArray; x: number; y: number } => l.m !== null && l.y < row);
  const unit = labels[0]?.m[1] ?? "A";
  const numbers = slotNumbers(
    ams.map(centre),
    labels.map((l) => ({ x: l.x, n: Number(l.m[2]) })),
  );
  const spot = (i: OcrItem, slot: string): AmsSpot => {
    const material = unknown(i)
      ? "?"
      : empty(i)
        ? "EMPTY"
        : (MATERIAL.exec(clean(i.t)) as RegExpExecArray)[0].toUpperCase();
    return amsSpot(slot, material, { x: centre(i), y: i.y + i.h / 2 }, size);
  };
  const spots = ams.flatMap((i, k) => {
    const n = numbers[k];
    return n === undefined ? [] : [spot(i, `${unit}${n}`)];
  });
  const extSwatch = swatches.find(isExt);
  if (extSwatch !== undefined) spots.push(spot(extSwatch, "Ext"));
  // Each unit shows its own humidity above it: the first unit's is the leftmost.
  const humid = items
    .filter((i) => i.y < row && (ext === undefined || i.x < ext.x))
    .sort((a, b) => a.x - b.x)
    .map((i) => /^(\d{1,3})\s?%$/.exec(clean(i.t)))
    .find((m) => m !== null);
  const humidity = humid ? Number(humid[1]) : null;
  return { spots, humidity: humidity !== null && humidity <= 100 ? humidity : null };
}

/**
 * Where to sample one slot, from the middle of the word written on its swatch, normalized to the window: the
 * swatch's body above the word; its path to the nozzle, 46 points under the word's middle; and the panel just
 * right of that path.
 */
export function amsSpot(slot: string, material: string, word: Point, size: Size): AmsSpot {
  const box = (dx: number, dy: number, w: number, h: number) => ({
    x: word.x + dx / size.w,
    y: word.y + dy / size.h,
    w: w / size.w,
    h: h / size.h,
  });
  return {
    slot,
    material,
    swatch: box(-12, -25, 24, 14),
    path: box(-4, 46, 8, 10),
    beside: box(9, 46, 8, 10),
  };
}

/**
 * Each column's slot number (1 to 4), or undefined. Four columns are 1 to 4. Otherwise a column under a label
 * takes its number, and the others are placed from a labelled one by the spacing: two labels give it, or, with
 * three columns of four, the narrowest gap between neighbours.
 */
function slotNumbers(
  xs: readonly number[],
  labels: ReadonlyArray<{ x: number; n: number }>,
): Array<number | undefined> {
  if (xs.length === 4) return [1, 2, 3, 4];
  const gaps = xs.slice(1).map((x, k) => x - (xs[k] as number));
  const [a, b] = labels;
  const pitch =
    a !== undefined && b !== undefined && a.n !== b.n
      ? (b.x - a.x) / (b.n - a.n)
      : xs.length === 3
        ? Math.min(...gaps)
        : null;
  if (a === undefined || pitch === null || pitch <= 0) {
    return xs.map((x) => labels.find((l) => Math.abs(l.x - x) < 0.005)?.n);
  }
  return xs.map((x) => {
    const n = a.n + Math.round((x - a.x) / pitch);
    const off = Math.abs(a.x + (n - a.n) * pitch - x);
    return n >= 1 && n <= 4 && off < pitch / 4 ? n : undefined;
  });
}

const hex = (rgb: Rgb) =>
  `#${rgb
    .map((c) => c.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase()}`;
const distance = (a: Rgb, b: Rgb) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/**
 * The AMS from its spots and their three sampled colours each (swatch, path, beside). A path is drawn bold, in
 * its filament's colour, from the slot that feeds a nozzle, and thin and grey from the others: a sample over a
 * bold path is about half the filament's colour and half the panel, and differs from the thin ones. It counts
 * as bold when it sits nearer that mix than the paths' median, and the two are apart, so a filament whose
 * colour mixes to the thin grey is never guessed at.
 */
export function readAms(
  read: { spots: readonly AmsSpot[]; humidity: number | null },
  colours: readonly Rgb[],
): Ams {
  const sampled = read.spots.map((s, k) => {
    const [swatch, path, beside] = [0, 1, 2].map((j) => colours[3 * k + j] ?? ([0, 0, 0] as const)) as [
      Rgb,
      Rgb,
      Rgb,
    ];
    const bold: Rgb = [(swatch[0] + beside[0]) / 2, (swatch[1] + beside[1]) / 2, (swatch[2] + beside[2]) / 2];
    return { slot: s.slot, material: s.material, swatch, path, bold };
  });
  const brightness = (c: Rgb) => c[0] + c[1] + c[2];
  const thin = sampled.map((s) => s.path).sort((p, q) => brightness(p) - brightness(q))[
    Math.floor(sampled.length / 2)
  ] as Rgb;
  const feeding =
    sampled.length < 3
      ? []
      : sampled
          .filter((s) => distance(s.bold, thin) > 25 && distance(s.path, s.bold) < distance(s.path, thin))
          .map((s) => s.slot);
  return {
    slots: sampled.map((s) => ({ slot: s.slot, material: s.material, colour: hex(s.swatch) })),
    humidity: read.humidity,
    feeding,
  };
}

/** A point in a window, normalized to it. */
export interface Point {
  x: number;
  y: number;
}

/** The camera's play button: a dark disc 34 points across its radius, with a white triangle in the middle
 * (Bambu Studio 02.09.02.62, measured on 2026-12-02 captures). */
const PLAY_R = 34;
/** The no-go zone's margin above the Printing Progress header, in points: it takes in the camera's own toolbar
 * (from 62 points above the header) and 18 points of the picture above it. */
const NO_GO_MARGIN = 80;
/** Steps of the cross sampled through the camera picture's middle, 3 points apart, either side. */
const CROSS = 23;

/** Where the camera's play button may be pressed, or why it may not. */
export interface PlayArea {
  /** The camera picture's middle, where the button is looked for first. */
  centre: Point;
  /** The camera picture, inside its panel. */
  panel: Box;
  /** Never clicked: everything from 80 points above the Printing Progress header down, and the print controls. */
  noGo: Box[];
}

/**
 * The camera picture and the zones a click must keep out of, from the Device tab's labels: the picture lies
 * right of 18 points left of "Camera", left of 29 points left of "Control", from 10 points under "Camera" to
 * 62 points above "Printing Progress". A string says which label is missing: then nothing is clicked.
 */
export function playArea(items: readonly OcrItem[], size: Size): PlayArea | string {
  const camera = labelled(items, "Camera");
  const control = labelled(items, "Control");
  const header = labelled(items, "Printing Progress");
  if (camera === undefined || control === undefined) {
    return "the camera panel's edges aren't read (its Camera and Control labels)";
  }
  if (header === undefined) {
    return "the Printing Progress header isn't read, so the print controls under it can't be kept clear";
  }
  const left = camera.x - 18 / size.w;
  const top = camera.y + camera.h + 10 / size.h;
  const right = control.x - 29 / size.w;
  const bottom = header.y - 62 / size.h;
  const zoneTop = header.y - NO_GO_MARGIN / size.h;
  const noGo: Box[] = [{ x: 0, y: zoneTop, w: 1, h: 1 - zoneTop }];
  const strip = controlStrip(items, size);
  if (strip !== null) {
    // The pause, resume and stop controls sit in this strip; 40 points around it, whatever the zone above says.
    const first = strip[0] as Box;
    const last = strip.at(-1) as Box;
    noGo.push({
      x: first.x - 40 / size.w,
      y: first.y - 40 / size.h,
      w: last.x + last.w - first.x + 80 / size.w,
      h: first.h + 80 / size.h,
    });
  }
  return {
    centre: { x: (left + right) / 2, y: (top + bottom) / 2 },
    panel: { x: left, y: top, w: right - left, h: bottom - top },
    noGo,
  };
}

/** A row then a column of small boxes through a point, 3 points apart, to find the play button's edges. */
export function crossBoxes(at: Point, size: Size): Box[] {
  const box = (dx: number, dy: number) => ({
    x: at.x + (dx - 1.5) / size.w,
    y: at.y + (dy - 1.5) / size.h,
    w: 3 / size.w,
    h: 3 / size.h,
  });
  const steps = Array.from({ length: 2 * CROSS + 1 }, (_, k) => (k - CROSS) * 3);
  return [...steps.map((d) => box(d, 0)), ...steps.map((d) => box(0, d))];
}

const isDark = ([r, g, b]: Rgb) => Math.max(r, g, b) <= 72 && Math.max(r, g, b) - Math.min(r, g, b) <= 16;
const isLight = ([r, g, b]: Rgb) => Math.min(r, g, b) >= 190;

/**
 * The button's run along one line of the cross: from the middle out, dark disc or white triangle, across gaps of
 * at most two samples (the triangle's soft edges); its two ends, as steps from the middle. Null when the middle
 * isn't on the button.
 */
function run(line: readonly Rgb[]): [number, number] | null {
  const on = line.map((c) => isDark(c) || isLight(c));
  if (!on[CROSS]) return null;
  const end = (dir: 1 | -1) => {
    let last = CROSS;
    for (let k = CROSS + dir; k >= 0 && k < on.length && Math.abs(k - last) <= 3; k += dir) {
      if (on[k]) last = k;
    }
    return last - CROSS;
  };
  return [end(-1), end(1)];
}

/**
 * The play button's centre from the cross's colours: the middle of its chord along the row and along the column,
 * each 1.2 to 2.3 radii long, as a disc's are. Null when the cross doesn't cross such a disc.
 */
export function buttonCentre(at: Point, colours: readonly Rgb[], size: Size): Point | null {
  const n = 2 * CROSS + 1;
  const row = run(colours.slice(0, n));
  const column = run(colours.slice(n, 2 * n));
  if (row === null || column === null) return null;
  const long = ([a, b]: [number, number]) => {
    const length = (b - a + 1) * 3;
    return length >= 1.2 * PLAY_R && length <= 2.3 * PLAY_R;
  };
  if (!long(row) || !long(column)) return null;
  return {
    x: at.x + (((row[0] + row[1]) / 2) * 3) / size.w,
    y: at.y + (((column[0] + column[1]) / 2) * 3) / size.h,
  };
}

/** Boxes to sample at and around a button's centre: the centre, eight at 0.75 of its radius, eight at 1.45. */
export function buttonBoxes(at: Point, size: Size): Box[] {
  const box = (r: number, k: number) => {
    const a = (k * Math.PI) / 4;
    return {
      x: at.x + (r * Math.cos(a) - 2) / size.w,
      y: at.y + (r * Math.sin(a) - 2) / size.h,
      w: 4 / size.w,
      h: 4 / size.h,
    };
  };
  const ring = (r: number) => Array.from({ length: 8 }, (_, k) => box(r, k));
  return [box(0, 0), ...ring(0.75 * PLAY_R), ...ring(1.45 * PLAY_R)];
}

/**
 * Whether those samples are the play button: white at its centre (the triangle), the dark disc all round it,
 * and an edge beyond, where at least six of eight samples aren't that dark.
 */
export function isPlayButton(colours: readonly Rgb[]): boolean {
  if (colours.length !== 17) return false;
  const [centre, ...rings] = colours as [Rgb, ...Rgb[]];
  const disc = rings.slice(0, 8);
  const beyond = rings.slice(8);
  return isLight(centre) && disc.every(isDark) && beyond.filter((c) => !isDark(c)).length >= 6;
}

/** Why a click at this point isn't allowed, or null: the whole button inside the picture, and out of the no-go
 * zones. */
export function playRefusal(at: Point, area: PlayArea, size: Size): string | null {
  const rx = PLAY_R / size.w;
  const ry = PLAY_R / size.h;
  const { panel } = area;
  if (
    at.x - rx < panel.x ||
    at.x + rx > panel.x + panel.w ||
    at.y - ry < panel.y ||
    at.y + ry > panel.y + panel.h
  ) {
    return "the button found isn't inside the camera picture";
  }
  const touches = (z: Box) =>
    at.x + rx > z.x && at.x - rx < z.x + z.w && at.y + ry > z.y && at.y - ry < z.y + z.h;
  return area.noGo.some(touches) ? "the button found is too close to the print controls" : null;
}
