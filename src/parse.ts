import { BsmError } from "./errors.js";
import type {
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

/** Drop the icons and bullets text recognition reads before a label ("• > Workshop" → "Workshop"). */
/** Letters text recognition sometimes reads from another script that look Latin ("Workshop Х2D", Cyrillic Х). */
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
 * turn look-alike letters back into Latin. */
export function clean(text: string): string {
  return text
    .replace(LOOKALIKE, (c) => LOOKALIKES[c] as string)
    .replace(LEADING_NOISE, "")
    .trim();
}

const DURATION = /^(?=.*\d)(?:\d+d)?(?:\d+h)?(?:\d+m(?:in)?)?(?:\d+s)?$/;
const GRAMS = /^(\d+(?:\.\d+)?)\s*g$/;
const MATERIAL = /^(PLA|PETG|ABS|ASA|TPU|PA|PC|PET|PVA|HIPS|PPS|PPA|BVOH|PE|PP|SUPPORT)(-[A-Z]+)?\b/i;
const SLOT = /^(?:([A-D][1-4])|(Ext))/;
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

export function parseSendDialog(items: readonly OcrItem[]): SendDialog {
  if (labelled(items, "Send print job") === undefined) {
    throw new BsmError("DIALOG", "this is not Bambu Studio's Send print job dialog");
  }

  const header = items.filter((i) => i.y < 0.2 && i.x > 0.25);
  const duration = header.find((i) => durationOf(i.t) !== null);
  const grams = header.find((i) => GRAMS.test(clean(i.t)));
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
  const materials = section.filter((i) => MATERIAL.test(clean(i.t)));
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
      slot: (slot[1] ?? slot[2]) as string,
    });
  }

  const notices = items
    .map((i) => clean(i.t))
    .filter((t) => WARNING.test(t) && !BENIGN.some((b) => b.test(t)));

  const sendLabel = items.find((i) => clean(i.t) === "Send" && i.y > 0.8);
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
    send,
  };
}

export function deriveState(stage: string | null, percent: number | null): PrinterState {
  const s = stage ?? "";
  if (/finish|complete/i.test(s)) return "finished";
  if (/pause/i.test(s)) return "paused";
  if (/cancel/i.test(s)) return "canceled";
  if (/fail|error|abort/i.test(s)) return "failed";
  if (/idle/i.test(s)) return "idle";
  if (/homing|heating|level|calibrat|prepar|clean|cooling|wait|check|load/i.test(s)) return "preparing";
  if (percent === null) return "unknown";
  return percent >= 100 ? "finished" : "printing";
}

export function parseDevice(items: readonly OcrItem[]): DeviceStatus {
  const sidebar = items.filter((i) => i.x < 0.12 && i.y > 0.05 && i.y < 0.1).sort(byY)[0];
  const captured = items.map((i) => /Captured at (.+)$/.exec(i.t)?.[1]).find((c) => c !== undefined);
  const base: DeviceStatus = {
    printer: sidebar ? clean(sidebar.t) : null,
    state: "unknown",
    job: null,
    stage: null,
    percent: null,
    layer: null,
    remaining: null,
    finish: null,
    cameraCapturedAt: captured === undefined ? null : captured.trim(),
  };
  const label = labelled(items, "Printing Progress");
  if (label === undefined) return base;

  const region = items.filter((i) => i.y > label.y + 0.01 && i.y < label.y + 0.15);
  const pct = region.find((i) => /^\d{1,3}\s*%$/.test(clean(i.t)));
  const percent = pct ? Number.parseInt(clean(pct.t), 10) : null;
  const stageItem = pct
    ? region.filter((i) => Math.abs(i.x - pct.x) < 0.03 && i.y > pct.y + 0.01).sort(byY)[0]
    : undefined;
  // The job's column, right of the plate's thumbnail (where the Bambu Lab logo reads as text), and
  // not the "N/A" shown when there is no job.
  const jobItem = region
    .filter(
      (i) =>
        i !== pct &&
        i !== stageItem &&
        i.x > label.x + 0.04 &&
        i.x < label.x + 0.2 &&
        !/^(\d+|N\/A)$/.test(clean(i.t)),
    )
    .sort(byY)[0];
  const canceled = items.some((i) => /task was cancel+ed/i.test(i.t));
  const layer = items.map((i) => /Layer:\s*(\d+)\s*\/\s*(\d+)/.exec(i.t)).find((m) => m !== null);
  const remaining = region.map((i) => /^-\s*(\d.*)$/.exec(i.t.trim())?.[1]).find((r) => r !== undefined);
  const finish = items
    .map((i) => /Estimated finish time:\s*(.+)$/.exec(i.t)?.[1])
    .find((f) => f !== undefined);
  const stage = stageItem ? clean(stageItem.t) : null;

  return {
    ...base,
    state: canceled ? "canceled" : deriveState(stage, percent),
    job: jobItem ? clean(jobItem.t) : null,
    stage,
    percent,
    layer: layer ? { current: Number(layer[1]), total: Number(layer[2]) } : null,
    remaining: remaining ?? null,
    finish: finish === undefined ? null : finish.trim(),
  };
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
