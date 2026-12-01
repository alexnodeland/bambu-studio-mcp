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
    const osa = new FakeOsa({ ocr: [{ t: "Send", x: 0, y: 0, w: 1, h: 1 }], colour: [1, 2, 3] });
    const screen = new Screen(new FakeRunner(), osa);
    expect(await screen.ocr("/a.png")).toEqual([{ t: "Send", x: 0, y: 0, w: 1, h: 1 }]);
    expect(await screen.colour("/a.png", { x: 0.1, y: 0.2, w: 0.3, h: 0.4 })).toEqual([1, 2, 3]);
    expect(osa.calls).toEqual([
      { name: "ocr", args: ["/a.png"] },
      { name: "colour", args: ["/a.png", 0.1, 0.2, 0.3, 0.4] },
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
