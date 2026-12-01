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
  /** A new PNG of a normalized box of the image; returns its path. */
  crop(path: string, box: Box): Promise<string>;
  base64(path: string): Promise<string>;
}

/** Bambu Studio's enabled buttons are its green (#00AE42 under a dark theme); disabled ones are grey. */
export function isGreen([r, g, b]: Rgb): boolean {
  return g - Math.max(r, b) >= 30;
}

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

  ocr(path: string): Promise<OcrItem[]> {
    return this.osa.call<OcrItem[]>("ocr", [path]);
  }

  colour(path: string, box: Box): Promise<Rgb> {
    return this.osa.call<Rgb>("colour", [path, box.x, box.y, box.w, box.h]);
  }

  async crop(path: string, box: Box): Promise<string> {
    const info = await this.runner.exec("sips", ["-g", "pixelWidth", "-g", "pixelHeight", path]);
    const width = Number(/pixelWidth: (\d+)/.exec(info)?.[1] ?? 0);
    const height = Number(/pixelHeight: (\d+)/.exec(info)?.[1] ?? 0);
    if (width === 0 || height === 0) throw new BsmError("IMAGE", `cannot read the size of ${path}`);
    const out = this.runner.tempFile(".png");
    const cw = Math.max(1, Math.round(box.w * width));
    const ch = Math.max(1, Math.round(box.h * height));
    const cx = Math.round(box.x * width);
    const cy = Math.round(box.y * height);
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
