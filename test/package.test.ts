import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import * as api from "../src/index.js";
import { JXA_DIR } from "../src/osa.js";

describe("the public API", () => {
  test("exports the Studio, the server, the CLI and the parsers", () => {
    for (const name of [
      "Studio",
      "createServer",
      "serveStdio",
      "main",
      "parseSendDialog",
      "parseDevice",
      "grabFrames",
      "CAMERA_HOST_ENV",
      "BsmError",
      "VERSION",
    ]) {
      expect(api).toHaveProperty(name);
    }
    expect(api.VERSION).toMatch(/^\d+\.\d+\.\d+/);
  });
});

// The JXA scripts run inside osascript, which Node can't reach: `make live` runs them against a real
// Bambu Studio. Here, that each one parses as the prelude plus itself, and has a run().
describe("the JXA scripts", () => {
  const prelude = readFileSync(join(JXA_DIR, "prelude.js"), "utf8");
  const scripts = readdirSync(JXA_DIR).filter((f) => f.endsWith(".js") && f !== "prelude.js");

  test("are all there", () => {
    expect(scripts.sort()).toEqual([
      "ax-text.js",
      "click.js",
      "close-window.js",
      "colour.js",
      "instances.js",
      "keystroke.js",
      "ocr.js",
      "permissions.js",
      "reveal.js",
      "wait-window.js",
      "web-text.js",
    ]);
  });

  test.each(scripts)("%s parses with the prelude and defines run()", (file) => {
    const source = `${prelude}\n${readFileSync(join(JXA_DIR, file), "utf8")}`;
    expect(() => new Function(source)).not.toThrow();
    expect(source).toMatch(/\nfunction run\(/);
  });
});
