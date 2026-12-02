import { readFileSync } from "node:fs";
import type { OsaLike } from "../src/osa.js";
import type { Runner } from "../src/runner.js";
import type { Rgb, ScreenLike } from "../src/screen.js";
import type { Box, Instance, OcrItem, Rect } from "../src/types.js";

/** Real text recognition of real Bambu Studio captures, with the printer's name replaced. */
export function fixture(
  name:
    | "send-dialog"
    | "send-dialog-a3"
    | "device-printing"
    | "device-printing-a3"
    | "device-printing-layer0"
    | "device-downloading"
    | "device-canceled",
): OcrItem[] {
  return JSON.parse(
    readFileSync(new URL(`./fixtures/${name}.ocr.json`, import.meta.url), "utf8"),
  ) as OcrItem[];
}

export function item(t: string, x: number, y: number, w = 0.05, h = 0.02): OcrItem {
  return { t, x, y, w, h };
}

export const GREEN: Rgb = [107, 181, 121];
export const GREY: Rgb = [59, 60, 64];

type Answer = string | Error | ((cmd: string, args: readonly string[]) => string | Error);

/** A Runner with a scripted machine behind it: no processes, an in-memory filesystem, a clock that sleeps instantly. */
export class FakeRunner implements Runner {
  readonly calls: Array<{ cmd: string; args: readonly string[]; timeoutMs: number | undefined }> = [];
  readonly files = new Map<string, string>();
  readonly existing = new Set<string>();
  readonly slept: number[] = [];
  readonly envs: Record<string, string | undefined> = {};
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
