import { describe, expect, test } from "vitest";
import { ExecError } from "../src/runner.js";
import { isGreen, Screen } from "../src/screen.js";
import { FakeOsa, FakeRunner, GREEN, GREY } from "./helpers.js";

describe("isGreen", () => {
  test("tells Bambu Studio's enabled green from its disabled grey", () => {
    expect(isGreen(GREEN)).toBe(true);
    expect(isGreen(GREY)).toBe(false);
    expect(isGreen([200, 200, 200])).toBe(false);
  });
});

describe("Screen", () => {
  test("captures a rectangle silently into a temporary PNG", async () => {
    const r = new FakeRunner({ screencapture: "" });
    const path = await new Screen(r, new FakeOsa()).capture({ x: -10, y: 20, w: 300, h: 40 });
    expect(path).toBe("/tmp/bsm/t1.png");
    expect(r.calls[0]?.args).toEqual(["-x", "-R-10,20,300,40", "/tmp/bsm/t1.png"]);
  });

  test("a failed capture points at Screen Recording", async () => {
    const r = new FakeRunner({
      screencapture: new ExecError("screencapture", { code: 1, stdout: "", stderr: "no" }),
    });
    await expect(new Screen(r, new FakeOsa()).capture({ x: 0, y: 0, w: 1, h: 1 })).rejects.toMatchObject({
      code: "PERMISSION_SCREEN",
    });
  });

  test("passes other capture failures through", async () => {
    const r = new FakeRunner({ screencapture: new Error("boom") });
    await expect(new Screen(r, new FakeOsa()).capture({ x: 0, y: 0, w: 1, h: 1 })).rejects.toThrow("boom");
  });

  test("reads text and colour through the scripts", async () => {
    const osa = new FakeOsa({
      ocr: [{ t: "Send", x: 0, y: 0, w: 1, h: 1 }],
      colour: (args: ReadonlyArray<string | number>) =>
        Array.from({ length: (args.length - 1) / 4 }, (_, i) => [i + 1, 2, 3]),
    });
    const screen = new Screen(new FakeRunner(), osa);
    expect(await screen.ocr("/a.png")).toEqual([{ t: "Send", x: 0, y: 0, w: 1, h: 1 }]);
    expect(await screen.colour("/a.png", { x: 0.1, y: 0.2, w: 0.3, h: 0.4 })).toEqual([1, 2, 3]);
    const two = [
      { x: 0.1, y: 0.2, w: 0.3, h: 0.4 },
      { x: 0.5, y: 0.6, w: 0.01, h: 0.02 },
    ];
    expect(await screen.colours("/a.png", two)).toEqual([
      [1, 2, 3],
      [2, 2, 3],
    ]);
    expect(osa.calls).toEqual([
      { name: "ocr", args: ["/a.png"] },
      { name: "colour", args: ["/a.png", 0.1, 0.2, 0.3, 0.4] },
      { name: "colour", args: ["/a.png", 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.01, 0.02] },
    ]);
  });

  test("crops a normalized box in pixels", async () => {
    const r = new FakeRunner({
      sips: (_cmd, args) => (args[0] === "-g" ? "  pixelWidth: 1000\n  pixelHeight: 500\n" : ""),
    });
    const out = await new Screen(r, new FakeOsa()).crop("/a.png", { x: 0.1, y: 0.2, w: 0.5, h: 0.4 });
    expect(out).toBe("/tmp/bsm/t1.png");
    expect(r.calls[1]?.args).toEqual([
      "-c",
      "200",
      "500",
      "--cropOffset",
      "100",
      "100",
      "/a.png",
      "--out",
      out,
    ]);
  });

  test("starts a crop at the image's corner one pixel in, since sips centres the offset 0 0", async () => {
    const sips = (_c: string, a: readonly string[]) =>
      a[0] === "-g" ? "pixelWidth: 1000\npixelHeight: 500" : "";
    const corner = new FakeRunner({ sips });
    await new Screen(corner, new FakeOsa()).crop("/a.png", { x: 0, y: 0, w: 0.6, h: 1 });
    expect(corner.calls[1]?.args.slice(0, 6)).toEqual(["-c", "500", "600", "--cropOffset", "0", "1"]);
    const edge = new FakeRunner({ sips });
    await new Screen(edge, new FakeOsa()).crop("/a.png", { x: 0, y: 0.2, w: 0.6, h: 0.5 });
    expect(edge.calls[1]?.args.slice(3, 6)).toEqual(["--cropOffset", "100", "0"]);
  });

  test("reads an image that finds no text again in two overlapping halves, and puts them together", async () => {
    const r = new FakeRunner({
      sips: (_c, a) => (a[0] === "-g" ? "pixelWidth: 1000\npixelHeight: 500" : ""),
    });
    const reads: Record<string, Array<{ t: string; x: number; y: number; w: number; h: number }>> = {
      "/a.png": [],
      // The left half (0 to 0.6): "Status" is on the left; "Control" there spans 0.48 to 0.54 of the image,
      // centred past the middle, so the right half keeps it instead.
      "/tmp/bsm/t1.png": [
        { t: "Status", x: 0.1, y: 0.2, w: 0.1, h: 0.05 },
        { t: "Control", x: 0.8, y: 0.1, w: 0.1, h: 0.05 },
      ],
      // The right half (0.4 to 1): "Control" again, and "Print Options" at the far right.
      "/tmp/bsm/t2.png": [
        { t: "Control", x: 0.4, y: 0.1, w: 0.1, h: 0.05 },
        { t: "Print Options", x: 0.8, y: 0.1, w: 0.1, h: 0.05 },
      ],
    };
    const osa = new FakeOsa({ ocr: (args: readonly (string | number)[]) => reads[String(args[0])] });
    const items = await new Screen(r, osa).ocr("/a.png");
    expect(items.map((i) => i.t)).toEqual(["Status", "Control", "Print Options"]);
    expect(items[0]?.x).toBeCloseTo(0.06);
    expect(items[1]?.x).toBeCloseTo(0.64);
    expect(items[1]?.w).toBeCloseTo(0.06);
    expect(items[2]?.x).toBeCloseTo(0.88);
  });

  test("never crops to nothing, and refuses an image it can't measure", async () => {
    const tiny = new FakeRunner({
      sips: (_c, a) => (a[0] === "-g" ? "pixelWidth: 10\npixelHeight: 10" : ""),
    });
    await new Screen(tiny, new FakeOsa()).crop("/a.png", { x: 0, y: 0, w: 0, h: 0 });
    expect(tiny.calls[1]?.args.slice(0, 3)).toEqual(["-c", "1", "1"]);
    const blank = new FakeRunner({ sips: "" });
    await expect(
      new Screen(blank, new FakeOsa()).crop("/a.png", { x: 0, y: 0, w: 1, h: 1 }),
    ).rejects.toMatchObject({
      code: "IMAGE",
    });
  });

  test("encodes an image as base64", async () => {
    expect(await new Screen(new FakeRunner(), new FakeOsa()).base64("/a.png")).toBe("aGk=");
  });
});
