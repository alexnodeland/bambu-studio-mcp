import { BsmError } from "./errors.js";
import type { OsaLike } from "./osa.js";
import { ExecError, type Runner } from "./runner.js";
import type { Box, OcrItem, Rect } from "./types.js";

export type Rgb = readonly [number, number, number];

export interface ScreenLike {
  /** A PNG of this rectangle of the screen; returns its path. */
  capture(rect: Rect): Promise<string>;
  ocr(path: string): Promise<OcrItem[]>;
  /** Average colour of a normalized box in the image. */
  colour(path: string, box: Box): Promise<Rgb>;
  /** The average colour of each of these boxes, reading the image once. */
  colours(path: string, boxes: readonly Box[]): Promise<Rgb[]>;
  /** A new PNG of a normalized box of the image; returns its path. */
  crop(path: string, box: Box): Promise<string>;
  base64(path: string): Promise<string>;
}

/** Bambu Studio's enabled buttons are its green (#00AE42 under a dark theme); disabled ones are grey. */
export function isGreen([r, g, b]: Rgb): boolean {
  return g - Math.max(r, b) >= 30;
}

const HALVES: readonly Box[] = [
  { x: 0, y: 0, w: 0.6, h: 1 },
  { x: 0.4, y: 0, w: 0.6, h: 1 },
];

export class Screen implements ScreenLike {
  constructor(
    private readonly runner: Runner,
    private readonly osa: OsaLike,
  ) {}

  async capture(rect: Rect): Promise<string> {
    const path = this.runner.tempFile(".png");
    try {
      await this.runner.exec("screencapture", ["-x", `-R${rect.x},${rect.y},${rect.w},${rect.h}`, path]);
    } catch (e) {
      if (e instanceof ExecError) {
        throw new BsmError(
          "PERMISSION_SCREEN",
          `screencapture failed: ${e.message}`,
          "System Settings > Privacy & Security > Screen & System Audio Recording: allow the app that runs this tool.",
        );
      }
      throw e;
    }
    return path;
  }

  /**
   * The text in an image. macOS's text recognition sometimes finds nothing at all in a whole window that has
   * plenty: the Device tab, once its camera showed parts on the bed (2026-12-02), read as nothing until the
   * camera's picture was blanked. Then the image is read again as two overlapping halves, put back together.
   */
  async ocr(path: string): Promise<OcrItem[]> {
    const items = await this.osa.call<OcrItem[]>("ocr", [path]);
    if (items.length > 0) return items;
    const out: OcrItem[] = [];
    for (const half of HALVES) {
      for (const it of await this.osa.call<OcrItem[]>("ocr", [await this.crop(path, half)])) {
        const whole = { ...it, x: half.x + it.x * half.w, w: it.w * half.w };
        // Each half keeps what is centred on its side, so the overlap isn't read twice.
        const mid = whole.x + whole.w / 2;
        if (half.x === 0 ? mid < 0.5 : mid >= 0.5) out.push(whole);
      }
    }
    return out;
  }

  async colour(path: string, box: Box): Promise<Rgb> {
    return (await this.colours(path, [box]))[0] as Rgb;
  }

  colours(path: string, boxes: readonly Box[]): Promise<Rgb[]> {
    return this.osa.call<Rgb[]>("colour", [path, ...boxes.flatMap((b) => [b.x, b.y, b.w, b.h])]);
  }

  async crop(path: string, box: Box): Promise<string> {
    const info = await this.runner.exec("sips", ["-g", "pixelWidth", "-g", "pixelHeight", path]);
    const width = Number(/pixelWidth: (\d+)/.exec(info)?.[1] ?? 0);
    const height = Number(/pixelHeight: (\d+)/.exec(info)?.[1] ?? 0);
    if (width === 0 || height === 0) throw new BsmError("IMAGE", `cannot read the size of ${path}`);
    const out = this.runner.tempFile(".png");
    const cw = Math.max(1, Math.round(box.w * width));
    const ch = Math.max(1, Math.round(box.h * height));
    const cy = Math.round(box.y * height);
    // sips centres a crop given the offset 0 0 (any other offset counts from the top-left), so a box at the
    // corner starts one pixel in.
    const cx = Math.round(box.x * width) || (cy === 0 ? 1 : 0);
    await this.runner.exec("sips", [
      "-c",
      String(ch),
      String(cw),
      "--cropOffset",
      String(cy),
      String(cx),
      path,
      "--out",
      out,
    ]);
    return out;
  }

  async base64(path: string): Promise<string> {
    return Buffer.from(await this.runner.readBytes(path)).toString("base64");
  }
}
