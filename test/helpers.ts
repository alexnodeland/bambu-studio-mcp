import { readFileSync } from "node:fs";
import { PassThrough } from "node:stream";
import type { AxItem } from "../src/ax.js";
import type { OsaLike } from "../src/osa.js";
import type { Child, Runner } from "../src/runner.js";
import type { Rgb, ScreenLike } from "../src/screen.js";
import type { Box, Instance, OcrItem, Rect } from "../src/types.js";

/** Real text recognition of real Bambu Studio captures, with the printer's name replaced. "device-finished-empty" and
 * its AMS panel read on its own, "device-ams-empty": an X2D after a print (2026-12-21) with slot A2 empty, and a
 * one-slot AMS HT holding ABS beside the external spool, which once made status name the slots A1 to A4 as PLA,
 * PLA, PETG, ABS. */
export function fixture(
  name:
    | "send-dialog"
    | "send-dialog-a3"
    | "send-dialog-ht"
    | "device-printing"
    | "device-printing-a3"
    | "device-printing-layer0"
    | "device-printing-58"
    | "device-downloading"
    | "device-ams-a3"
    | "device-canceled"
    | "device-idle"
    | "device-finished-empty"
    | "device-ams-empty",
): OcrItem[] {
  return JSON.parse(
    readFileSync(new URL(`./fixtures/${name}.ocr.json`, import.meta.url), "utf8"),
  ) as OcrItem[];
}

/**
 * jxa/ax-text.js's reading of the Device tab. "device-printing-58": during a real print (58 %, 2026-12-02), a few
 * seconds before the screenshot whose recognized text is fixture("device-printing-58"): its finish time still said
 * 00:37 where the screenshot shows 00:38 and the next-day badge. "device-idle": an idle printer with no job (an X2D,
 * Bambu Studio 02.09.02.65, 2026-12-15), the same moment as fixture("device-idle"). "device-printing-ht": a print
 * starting (2026-12-21) on an X2D with a four-slot AMS on its main nozzle and a one-slot AMS HT ("A ABS") beside
 * the external spool on its auxiliary one.
 */
export function axFixture(
  name: "device-printing-58" | "device-idle" | "device-printing-ht" = "device-printing-58",
): {
  items: AxItem[];
  complete: boolean;
} {
  return JSON.parse(readFileSync(new URL(`./fixtures/${name}.ax.json`, import.meta.url), "utf8")) as {
    items: AxItem[];
    complete: boolean;
  };
}

export function item(t: string, x: number, y: number, w = 0.05, h = 0.02): OcrItem {
  return { t, x, y, w, h };
}

export const GREEN: Rgb = [107, 181, 121];
export const GREY: Rgb = [59, 60, 64];

type Answer = string | Error | ((cmd: string, args: readonly string[]) => string | Error);

/** A program run by spawn, scripted: its streams are in-memory, and a test ends it with exit(). */
export class FakeChild implements Child {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  killed = false;
  private readonly listeners: Array<(code: number | null) => void> = [];
  private exited = false;

  kill(): void {
    this.killed = true;
    this.exit(null);
  }

  exit(code: number | null): void {
    if (this.exited) return;
    this.exited = true;
    for (const f of this.listeners) f(code);
  }

  onExit(listener: (code: number | null) => void): void {
    this.listeners.push(listener);
  }
}

/** A Runner with a scripted machine behind it: no processes, an in-memory filesystem, a clock that sleeps instantly. */
export class FakeRunner implements Runner {
  readonly calls: Array<{ cmd: string; args: readonly string[]; timeoutMs: number | undefined }> = [];
  readonly files = new Map<string, string>();
  readonly existing = new Set<string>();
  readonly slept: number[] = [];
  readonly envs: Record<string, string | undefined> = {};
  readonly spawned: Array<{ cmd: string; args: readonly string[]; child: FakeChild }> = [];
  /** Called with each program spawned, to play its part. */
  onSpawn: ((child: FakeChild) => void) | null = null;
  clock = 1_000_000;
  private temp = 0;

  constructor(private readonly answers: Record<string, Answer> = {}) {}

  async exec(cmd: string, args: readonly string[], timeoutMs?: number): Promise<string> {
    this.calls.push({ cmd, args, timeoutMs });
    const a = this.answers[cmd];
    const r = typeof a === "function" ? a(cmd, args) : a;
    if (r === undefined) throw new Error(`unexpected exec ${cmd}`);
    if (r instanceof Error) throw r;
    return r;
  }

  spawn(cmd: string, args: readonly string[]): Child {
    const child = new FakeChild();
    this.spawned.push({ cmd, args, child });
    this.onSpawn?.(child);
    return child;
  }

  async readText(path: string): Promise<string> {
    const text = this.files.get(path);
    if (text === undefined) throw new Error(`no file ${path}`);
    return text;
  }

  async readBytes(_path: string): Promise<Uint8Array> {
    return new Uint8Array([104, 105]);
  }

  async writeText(path: string, text: string): Promise<void> {
    this.files.set(path, text);
  }

  async remove(path: string): Promise<void> {
    this.files.delete(path);
  }

  exists(path: string): boolean {
    return this.files.has(path) || this.existing.has(path);
  }

  tempFile(ext: string): string {
    this.temp += 1;
    return `/tmp/bsm/t${this.temp}${ext}`;
  }

  async sleep(ms: number): Promise<void> {
    this.slept.push(ms);
    this.clock += ms;
  }

  now(): number {
    return this.clock;
  }

  env(name: string): string | undefined {
    return this.envs[name];
  }
}

type OsaAnswer = unknown | ((args: ReadonlyArray<string | number>) => unknown);

/** The JXA scripts, scripted: each name answers a value, a function of its arguments, or an Error. */
export class FakeOsa implements OsaLike {
  readonly calls: Array<{ name: string; args: ReadonlyArray<string | number> }> = [];

  constructor(readonly answers: Record<string, OsaAnswer> = {}) {}

  async call<T>(name: string, args: ReadonlyArray<string | number> = []): Promise<T> {
    this.calls.push({ name, args });
    if (!(name in this.answers)) throw new Error(`unexpected osa call ${name}`);
    const a = this.answers[name];
    const r = typeof a === "function" ? (a as (args: ReadonlyArray<string | number>) => unknown)(args) : a;
    if (r instanceof Error) throw r;
    return r as T;
  }

  named(name: string): Array<ReadonlyArray<string | number>> {
    return this.calls.filter((c) => c.name === name).map((c) => c.args);
  }
}

/** The screen, scripted: each capture gets a path, each ocr and colour takes the next queued answer. */
export class FakeScreen implements ScreenLike {
  readonly captures: Rect[] = [];
  readonly crops: Array<{ path: string; box: Box }> = [];
  readonly ocrQueue: OcrItem[][] = [];
  readonly colourQueue: Rgb[] = [];
  readonly coloured: Box[] = [];
  /** Each `colours` call takes the next answer: a list, or a function of its boxes. */
  readonly coloursQueue: Array<Rgb[] | ((boxes: readonly Box[]) => Rgb[])> = [];
  readonly colouredMany: Array<readonly Box[]> = [];

  async capture(rect: Rect): Promise<string> {
    this.captures.push(rect);
    return `/shot/${this.captures.length}.png`;
  }

  async ocr(path: string): Promise<OcrItem[]> {
    const next = this.ocrQueue.shift();
    if (next === undefined) throw new Error(`no ocr queued for ${path}`);
    return next;
  }

  async colour(path: string, box: Box): Promise<Rgb> {
    this.coloured.push(box);
    const next = this.colourQueue.shift();
    if (next === undefined) throw new Error(`no colour queued for ${path}`);
    return next;
  }

  async colours(path: string, boxes: readonly Box[]): Promise<Rgb[]> {
    this.colouredMany.push(boxes);
    const next = this.coloursQueue.shift();
    if (next === undefined) throw new Error(`no colours queued for ${path}`);
    return typeof next === "function" ? next(boxes) : next;
  }

  async crop(path: string, box: Box): Promise<string> {
    this.crops.push({ path, box });
    return `/crop/${this.crops.length}.png`;
  }

  async base64(path: string): Promise<string> {
    return `b64:${path}`;
  }
}

export const PROJECT = { name: "plate", x: -1866, y: 150, w: 1866, h: 1290 };
export const DIALOG = { name: "Send print job", x: -1283, y: 449, w: 700, h: 692 };

export function instance(
  pid: number,
  ...windows: Array<{ name: string; x: number; y: number; w: number; h: number }>
): Instance {
  return { pid, frontmost: false, windows };
}

/** The window the 2026-12-02 Device tab captures were taken of, in points. */
export const CAPTURE = { w: 1866, h: 1290 } as const;

const BG: Rgb = [59, 59, 64];
/**
 * Colours jxa/colour.js sampled from real captures along the print controls' strip (controlStrip's 22 boxes):
 * the parts skip icon, then the orange pause bars, then the red stop, while printing (2026-12-02); all grey while
 * downloading. "resume" is the printing capture with a green triangle painted over the pause icon, as Bambu
 * Studio's print_control_resume draws it (#00AE42): no paused Device tab has been captured.
 */
export const STRIP: Record<"pause" | "resume" | "grey", Rgb[]> = {
  pause: [
    BG,
    BG,
    BG,
    [68, 68, 72],
    [94, 95, 98],
    [111, 111, 114],
    [83, 83, 87],
    BG,
    BG,
    BG,
    BG,
    BG,
    [141, 94, 62],
    [81, 68, 63],
    [119, 85, 63],
    BG,
    BG,
    [82, 61, 62],
    [205, 71, 52],
    [198, 70, 53],
    [65, 60, 63],
    BG,
  ],
  resume: [
    BG,
    BG,
    BG,
    [68, 68, 72],
    [94, 95, 98],
    [111, 111, 114],
    [83, 83, 87],
    BG,
    BG,
    BG,
    BG,
    BG,
    [26, 130, 75],
    [24, 134, 75],
    [58, 61, 64],
    BG,
    BG,
    [82, 61, 62],
    [205, 71, 52],
    [198, 70, 53],
    [65, 60, 63],
    BG,
  ],
  grey: [
    BG,
    BG,
    BG,
    [66, 66, 70],
    [85, 85, 88],
    [97, 97, 100],
    [77, 77, 81],
    BG,
    BG,
    BG,
    BG,
    BG,
    [67, 67, 72],
    [66, 66, 71],
    [61, 61, 65],
    BG,
    BG,
    [59, 60, 64],
    [76, 76, 81],
    [73, 74, 78],
    BG,
    BG,
  ],
};

/** jxa/colour.js's samples of the AMS panel in the printing capture, per slot: swatch, path, beside the path. */
export const AMS_COLOURS: Rgb[] = [
  [0, 0, 0],
  [99, 99, 103],
  [70, 70, 76], // A1
  [255, 255, 255],
  [99, 99, 103],
  [70, 70, 76], // A2
  [248, 245, 243],
  [159, 158, 159],
  [70, 70, 76], // A3, its path drawn bold
  [239, 240, 239],
  [99, 99, 103],
  [70, 70, 76], // A4, a transparent PETG's checkerboard
  [249, 249, 249],
  [99, 99, 103],
  [70, 70, 76], // Ext
];

/**
 * jxa/colour.js's samples of the camera's play button, at the boxes the guard works out from the Device tab's
 * labels (crossBoxes through the picture's middle, then buttonBoxes at the centre found). The same in all three
 * 2026-12-02 window captures, which show the same still.
 */
export const CAMERA_BUTTON = JSON.parse(
  readFileSync(new URL("./fixtures/camera-button.colours.json", import.meta.url), "utf8"),
) as { cross: Rgb[]; button: Rgb[] };
