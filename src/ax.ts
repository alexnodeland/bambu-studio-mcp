import { afterFinish, deriveState, PAUSED, remainingOf } from "./parse.js";
import type { DeviceStatus, OcrItem, Rect, Source, Temperature } from "./types.js";

/**
 * Reading the Device tab from Bambu Studio's accessibility tree, where it holds the text. There it is exact, where
 * text recognition misreads ("Printind", "-Omin", "АЗ" for A3, layers lost). The progress panel is native text; the
 * print controls are buttons whose tooltip says "Pause", "Resume" or "Stop"; the Control and AMS panels are web
 * pages, with the temperatures and each slot's name and material (found on an X2D with Bambu Studio 02.09.02.62,
 * 2026-12-02). The printer's name, the camera's caption and Live mark, the finish time's "+1" badge, the AMS's
 * humidity figure and every colour aren't in the tree: those stay with text recognition and sampled pixels.
 */

/** One static text, button or text field, as jxa/ax-text.js reads it, with its frame in global points. */
export interface AxItem extends Rect {
  role: "text" | "button" | "field";
  /** Its value or title. */
  t: string;
  desc: string;
  /** Its tooltip. */
  help: string;
  enabled: boolean;
  /** In one of the window's web pages (the Control and AMS panels), not drawn natively. */
  web: boolean;
}

/**
 * The progress panel's fields as the tree holds them. `undefined` is a field whose element wasn't found, which
 * text recognition then reads; `null` is one found that says nothing, such as "N/A".
 */
interface AxPanel {
  job: string | null;
  stage: string | null | undefined;
  percent: number | null | undefined;
  layer: { current: number; total: number } | null | undefined;
  remaining: string | undefined;
  /** "00:34", without the badge that says it is another day, which isn't in the tree; and where it is. */
  finish: { time: string | null; frame: Rect } | undefined;
  pauseReason: string | null;
  canceled: boolean;
}

/** One AMS slot's swatch: its name ("A1", "A" for a one-slot AMS HT, "Ext"), its material as the swatch names it,
 * upper-cased ("?" when it names none), and its frame. */
export interface AxSlot {
  slot: string;
  material: string;
  frame: Rect;
}

/** What the accessibility tree says of the Device tab. */
export interface AxDevice {
  /** The progress panel, when its "Printing Progress" label and the job's line under it are there. */
  panel: AxPanel | undefined;
  /** The pause or resume control, by its tooltip, while it is enabled; null while it is disabled. */
  control: "pause" | "resume" | null | undefined;
  /** The stop control, by its tooltip: whether it is enabled. `undefined` when it isn't there. */
  stop: boolean | undefined;
  slots: AxSlot[];
  /** The AMS panel's Auto-refill button, which places the panel. */
  refill: Rect | undefined;
  temperatures: Temperature[];
}

/** What a status gets when the tree can't be read: every field from text recognition. */
export const NO_AX: AxDevice = {
  panel: undefined,
  control: undefined,
  stop: undefined,
  slots: [],
  refill: undefined,
  temperatures: [],
};

/** How far under its label the progress panel's texts lie, in points: the job, the progress, and an error line. */
const BAND = 260;
/** A slot's swatch: a tall button named for it, and the material on it ("A1 PLA", "Ext"). A one-slot AMS HT's is
 * named for its unit alone ("A ABS": an X2D, Bambu Studio 02.09.02.65, 2026-12-21; it may feed either nozzle). */
const SWATCH = /^([A-H][1-4]?|Ext)(?:\s+(\S.*))?$/;

/** The Device tab's fields from its accessibility items. */
export function parseDeviceAx(items: readonly AxItem[]): AxDevice {
  const native = items.filter((i) => !i.web && i.role === "text");
  const web = items.filter((i) => i.web);
  const header = native.find((i) => i.t === "Printing Progress");
  const button = items.find((i) => !i.web && i.role === "button" && /^(Pause|Resume)$/.test(i.help));
  const stop = items.find((i) => !i.web && i.role === "button" && i.help === "Stop");
  // A slot's round label above its swatch is a small button of the same name: only the tall one is the swatch.
  const slots = web
    .filter((i) => i.role === "button" && i.h > 40 && SWATCH.test(i.t))
    .map((i) => {
      const m = SWATCH.exec(i.t) as RegExpExecArray;
      return { slot: m[1] as string, material: (m[2] ?? "?").toUpperCase(), frame: frameOf(i) };
    });
  const refill = web.find((i) => i.role === "button" && i.t === "Auto-refill");
  return {
    panel: header === undefined ? undefined : progress(native, header),
    control:
      button === undefined
        ? undefined
        : button.enabled
          ? (button.help.toLowerCase() as "pause" | "resume")
          : null,
    stop: stop?.enabled,
    slots,
    refill: refill === undefined ? undefined : frameOf(refill),
    temperatures: heaters(web),
  };
}

/**
 * Whether the tree shows a printer with no job: the progress panel says "N/A" for the job and the percentage and
 * shows no stage, no pause or resume control is enabled, the stop control is there and disabled, and every heater's
 * target is 0. Bambu Studio shows that after the printer powers on and after a job is cleared (an X2D, Bambu Studio
 * 02.09.02.65, 2026-12-15); the pause control isn't there at all then. During a print the pause and stop controls
 * are both enabled. Any part missing or different, or a tree that couldn't be read, is not this.
 */
export function noJob(ax: AxDevice): boolean {
  const p = ax.panel;
  if (p === undefined || p.job !== null || p.percent !== null || (p.stage ?? null) !== null) return false;
  if (p.canceled || p.pauseReason !== null) return false;
  if (ax.control === "pause" || ax.control === "resume" || ax.stop !== false) return false;
  return ax.temperatures.length > 0 && ax.temperatures.every((t) => t.target === 0);
}

function frameOf(i: Rect): Rect {
  return { x: i.x, y: i.y, w: i.w, h: i.h };
}

const na = (t: string) => t === "N/A";

/**
 * The progress panel. Its first line under the label is the job's (the job, then its print time and weight); the
 * job's column, right of the plate's picture, holds below it a MakerWorld model's title when there is one, the
 * percentage, and the stage. Beside the percentage are the layer and the time left; beside the stage, the finish
 * time; under it all, an error line such as "The task was canceled.", left of the column.
 */
function progress(native: readonly AxItem[], header: AxItem): AxPanel | undefined {
  const below = native.filter((i) => i.y >= header.y + header.h && i.y < header.y + BAND);
  const top = Math.min(...below.map((i) => i.y));
  const title = below.filter((i) => i.y < top + 6).sort((a, b) => a.x - b.x)[0];
  if (title === undefined) return undefined;
  const column = below.filter((i) => Math.abs(i.x - title.x) < 4).sort((a, b) => a.y - b.y);
  const pct = column.find((i) => i.y > title.y && /^(\d{1,3}|N\/A)$/.test(i.t));
  const stageItem = pct === undefined ? undefined : column.find((i) => i.y > pct.y + pct.h / 2);
  const beside = below.filter((i) => !column.includes(i));
  const layerItem = beside.find((i) => /^Layer:/.test(i.t));
  const layer = layerItem === undefined ? undefined : /^Layer:\s*(\d+)\s*\/\s*(\d+)$/.exec(layerItem.t);
  const finishItem = beside.find((i) => afterFinish(i.t) !== null);
  const paused = [stageItem, ...beside].find((i) => i !== undefined && PAUSED.test(i.t));
  return {
    job: na(title.t) ? null : title.t,
    stage: stageItem === undefined ? undefined : na(stageItem.t) ? null : stageItem.t,
    percent: pct === undefined ? undefined : na(pct.t) ? null : Number(pct.t),
    layer:
      layer === undefined
        ? undefined
        : layer === null
          ? null
          : { current: Number(layer[1]), total: Number(layer[2]) },
    remaining: beside.map((i) => remainingOf(i.t)).find((r) => r !== null) ?? undefined,
    finish:
      finishItem === undefined
        ? undefined
        : { time: afterFinish(finishItem.t) || null, frame: frameOf(finishItem) },
    pauseReason: paused === undefined ? null : paused.t,
    canceled: beside.some((i) => /task was cancel+ed/i.test(i.t)),
  };
}

/**
 * The temperatures in the Control panel: each is a reading, "/", and a field holding its target. A nozzle's has
 * its letter before it ("L", "R"); on an X2D the two after the nozzles, unlabelled, are the bed's and the
 * chamber's. Any other layout names the unlabelled ones "heater 1", "heater 2" and so on.
 */
function heaters(web: readonly AxItem[]): Temperature[] {
  const found: Array<{ label: string | null; current: number; target: number }> = [];
  web.forEach((i, k) => {
    const [slash, field] = [web[k + 1], web[k + 2]];
    if (i.role !== "text" || !/^-?\d+$/.test(i.t) || slash?.t !== "/" || field?.role !== "field") return;
    if (!/^-?\d+$/.test(field.t)) return;
    const before = web[k - 1];
    const label = before?.role === "text" && /^[LR]$/.test(before.t) ? before.t : null;
    found.push({ label, current: Number(i.t), target: Number(field.t) });
  });
  const unlabelled = found.filter((f) => f.label === null).length;
  const names = unlabelled === 2 && found.length === 4 ? ["bed", "chamber"] : [];
  let n = 0;
  return found.map((f) => {
    if (f.label !== null) return { name: `nozzle ${f.label}`, current: f.current, target: f.target };
    n += 1;
    return { name: names[n - 1] ?? `heater ${n}`, current: f.current, target: f.target };
  });
}

/** A frame in global points as a box normalized to the window. */
export function inWindow(r: Rect, window: Rect): Rect {
  return {
    x: (r.x - window.x) / window.w,
    y: (r.y - window.y) / window.h,
    w: r.w / window.w,
    h: r.h / window.h,
  };
}

/** The sources a derived field was worked out from, as one: "ax+ocr" when they differ, "none" left out. */
function joined(...sources: Source[]): Source {
  const set = [...new Set(sources.filter((s) => s !== "none"))];
  if (set.length === 0) return "none";
  return set.length === 1 ? (set[0] as Source) : "ax+ocr";
}

/** The tree's value when it holds the element, else text recognition's. */
function pick<T>(ax: T | null | undefined, ocr: T | null): { value: T | null; source: Source } {
  if (ax !== undefined) return { value: ax, source: "ax" };
  return { value: ocr, source: ocrOnly(ocr) };
}

/**
 * Words either reading saw, the tree's first: a pause or a cancel the tree's panel doesn't say (its line may not be
 * in the tree) still counts when text recognition read it.
 */
function said(ax: string | null | undefined, ocr: string | null): { value: string | null; source: Source } {
  if (ax !== undefined && ax !== null) return { value: ax, source: "ax" };
  if (ocr !== null) return { value: ocr, source: "ocr" };
  return { value: null, source: ax === undefined ? "none" : "ax" };
}

/** A field only text recognition reads: "ocr" when it read something, "none" when it didn't. */
function ocrOnly<T>(value: T | null): Source {
  return value === null ? "none" : "ocr";
}

/**
 * The Device tab's status from both readings, field by field: the tree's where it holds the element, text
 * recognition's for the rest, and the state worked out again from what that gives. A pause or a cancel either
 * reading saw counts. The finish time's next-day
 * badge ("+1") is looked for in the recognized text just right of the tree's finish time. `items` and `window`
 * are the recognized text and the window it was read from.
 */
export function mergeDevice(
  ocr: DeviceStatus,
  items: readonly OcrItem[],
  ax: AxDevice,
  window: Rect,
): { status: DeviceStatus; sources: Record<keyof DeviceStatus, Source> } {
  const p = ax.panel;
  const job = pick(p?.job, ocr.job);
  const stage = pick(p?.stage, ocr.stage);
  const percent = pick(p?.percent, ocr.percent);
  const layer = pick(p?.layer, ocr.layer);
  const remaining = pick(p?.remaining, ocr.remaining);
  const pauseReason = said(p?.pauseReason, ocr.pauseReason);
  const finish = finishOf(ocr, items, p?.finish, window);
  const canceledBy = joined(p?.canceled === true ? "ax" : "none", ocr.state === "canceled" ? "ocr" : "none");
  const canceled = canceledBy !== "none";
  const paused = pauseReason.value !== null;
  const derived = canceled ? "canceled" : paused ? "paused" : deriveState(stage.value, percent.value);
  // No state in either reading, no stage in text recognition's either, and the tree shows a printer with no job:
  // idle (issue #29).
  const idle = derived === "unknown" && stage.value === null && noJob(ax);
  return {
    status: {
      ...ocr,
      state: idle ? "idle" : derived,
      job: job.value,
      stage: stage.value,
      percent: percent.value,
      layer: layer.value,
      remaining: remaining.value,
      finish: finish.value,
      pauseReason: pauseReason.value,
    },
    sources: {
      printer: ocrOnly(ocr.printer),
      // A cancel or a pause is read in the panel's words, by whichever reading saw them.
      state: idle
        ? "ax"
        : canceled
          ? canceledBy
          : paused
            ? pauseReason.source
            : joined(stage.source, percent.source),
      job: job.source,
      stage: stage.source,
      percent: percent.source,
      layer: layer.source,
      remaining: remaining.source,
      finish: finish.source,
      pauseReason: pauseReason.source,
      cameraLive: ocrOnly(ocr.cameraLive),
      cameraCapturedAt: ocrOnly(ocr.cameraCapturedAt),
    },
  };
}

/** The finish time: the tree's, with the badge text recognition read just right of it ("+1"), when it read one. */
function finishOf(
  ocr: DeviceStatus,
  items: readonly OcrItem[],
  ax: AxPanel["finish"],
  window: Rect,
): { value: string | null; source: Source } {
  if (ax === undefined) return { value: ocr.finish, source: ocrOnly(ocr.finish) };
  if (ax.time === null) return { value: null, source: "ax" };
  const f = inWindow(ax.frame, window);
  const end = f.x + f.w;
  const mid = f.y + f.h / 2;
  const badge = items.find(
    (i) =>
      /^\+\s?\d+$/.test(i.t.trim()) &&
      Math.abs(i.y + i.h / 2 - mid) < 0.01 &&
      i.x > end - 0.005 &&
      i.x < end + 0.03,
  );
  return badge === undefined
    ? { value: ax.time, source: "ax" }
    : { value: `${ax.time} ${badge.t.replace(/\s/g, "")}`, source: "ax+ocr" };
}
