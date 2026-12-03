import { describe, expect, test } from "vitest";
import {
  ACCESS_CODE_KEYCHAIN_ENV,
  ACCESS_CODE_SERVICE,
  CAMERA_HOST_ENV,
  CAMERA_PATH_ENV,
  CAMERA_PORT_ENV,
  grabFrames,
  localTime,
  redact,
} from "../src/camera.js";
import { BsmError } from "../src/errors.js";
import { ExecError } from "../src/runner.js";
import { FakeRunner } from "./helpers.js";

/** A made-up access code: it must never come out of the tool, anywhere but ffmpeg's input URL. */
const CODE = "Zq7Kx9Wm";
const HOST = "192.0.2.10";
const URL_WITH_CODE = `rtsps://bblp:${CODE}@${HOST}:322/streaming/live/1`;

/** ffmpeg 8.1's own words, read from runs against unroutable and closed addresses (no printer), the URL swapped. */
const FFMPEG_SAID = {
  refused: `[tcp @ 0x77370480a0] Connection to tcp://${HOST}:322?timeout=5000000 failed: Connection refused\n[in#0 @ 0x773701c000] Error opening input: Connection refused\nError opening input file ${URL_WITH_CODE}.\nError opening input files: Connection refused\n`,
  timedOut: `[tcp @ 0x7b770480a0] Connection to tcp://${HOST}:322?timeout=5000000 failed: Operation timed out\n[in#0 @ 0x7b76c14000] Error opening input: Operation timed out\nError opening input file ${URL_WITH_CODE}.\nError opening input files: Operation timed out\n`,
  unknownHost: `[tcp @ 0x7518c380a0] Failed to resolve hostname printer.invalid: nodename nor servname provided, or not known\n[in#0 @ 0x7518c10000] Error opening input: Input/output error\nError opening input file ${URL_WITH_CODE}.\nError opening input files: Input/output error\n`,
  // Modelled on ffmpeg's rtsp.c ("method %s failed: %d%s"): no printer was asked for a wrong code.
  unauthorized: `[rtsp @ 0x1] method DESCRIBE failed: 401 Unauthorized\n[in#0 @ 0x2] Error opening input: Server returned 401 Unauthorized (authorization failed)\nError opening input file ${URL_WITH_CODE}.\nError opening input files: Server returned 401 Unauthorized (authorization failed)\n`,
  notFound: `[rtsp @ 0x1] method DESCRIBE failed: 404 Not Found\nError opening input file ${URL_WITH_CODE}.\nError opening input files: Server returned 404 Not Found\n`,
};

type Grab = (args: readonly string[]) => string | Error;

/** A Mac with ffmpeg where Homebrew puts it, the code in the Keychain, and a printer that answers `grab` per frame. */
function mac(
  options: {
    env?: Record<string, string>;
    keychain?: string | Error;
    grab?: Grab | Grab[];
    writes?: boolean;
  } = {},
) {
  let n = 0;
  const runner: FakeRunner = new FakeRunner({
    security: () => options.keychain ?? `${CODE}\n`,
    "/opt/homebrew/bin/ffmpeg": (_cmd, args) => {
      const grab = Array.isArray(options.grab) ? options.grab[n] : options.grab;
      n += 1;
      runner.clock += 1_500; // a connection, a frame, a close
      const answer = grab === undefined ? "" : grab(args);
      if (!(answer instanceof Error) && options.writes !== false) runner.existing.add(args.at(-1) as string);
      return answer;
    },
  });
  runner.existing.add("/opt/homebrew/bin/ffmpeg");
  Object.assign(runner.envs, { [CAMERA_HOST_ENV]: HOST }, options.env);
  runner.clock = new Date(2026, 11, 2, 18, 40, 12).getTime();
  return runner;
}

const failed =
  (stderr: string, code: number | string | null = 1) =>
  () =>
    new ExecError("/opt/homebrew/bin/ffmpeg", { code, stdout: "", stderr });

async function refusal(runner: FakeRunner, request = {}): Promise<BsmError> {
  const e = await grabFrames(runner, request).catch((x: unknown) => x);
  expect(e).toBeInstanceOf(BsmError);
  // The code is in no message or hint.
  expect(JSON.stringify((e as BsmError).toJSON())).not.toContain(CODE);
  return e as BsmError;
}

describe("the LAN camera's setup", () => {
  test("refuses without a host, naming both settings", async () => {
    const runner = mac();
    delete runner.envs[CAMERA_HOST_ENV];
    const e = await refusal(runner);
    expect(e.code).toBe("CAMERA_NOT_CONFIGURED");
    expect(e.message).toContain(CAMERA_HOST_ENV);
    expect(e.hint).toContain(ACCESS_CODE_KEYCHAIN_ENV);
    expect(e.hint).toContain(ACCESS_CODE_SERVICE);
    expect(runner.calls).toEqual([]);
  });

  test("refuses a port that isn't one, and a P1 or A1-class printer's camera port", async () => {
    expect((await refusal(mac({ env: { [CAMERA_PORT_ENV]: "rtsp" } }))).code).toBe("USAGE");
    expect((await refusal(mac({ env: { [CAMERA_PORT_ENV]: "70000" } }))).code).toBe("USAGE");
    const p1 = mac({ env: { [CAMERA_PORT_ENV]: "6000" } });
    const e = await refusal(p1);
    expect(e.code).toBe("CAMERA_UNSUPPORTED");
    expect(e.message).toContain("P1 or A1");
    expect(e.hint).toContain("X1, X2D and H2D");
    expect(p1.calls).toEqual([]);
  });

  test("takes its port, path and Keychain service from the environment", async () => {
    const runner = mac({
      env: {
        [CAMERA_PORT_ENV]: "8322",
        [CAMERA_PATH_ENV]: "streaming/live/2",
        [ACCESS_CODE_KEYCHAIN_ENV]: "my.code",
      },
    });
    await grabFrames(runner);
    expect(runner.calls[0]?.args).toEqual(["find-generic-password", "-s", "my.code", "-w"]);
    expect(runner.calls[1]?.args).toContain(`rtsps://bblp:${CODE}@${HOST}:8322/streaming/live/2`);
  });

  test.each([
    [{ frames: 0 }, "frames"],
    [{ frames: 11 }, "frames"],
    [{ frames: 1.5 }, "frames"],
    [{ seconds: -1 }, "seconds"],
    [{ seconds: 301 }, "seconds"],
    [{ seconds: Number.NaN }, "seconds"],
  ])("refuses %j before reading anything", async (request, what) => {
    const runner = mac();
    const e = await refusal(runner, request);
    expect(e).toMatchObject({ code: "USAGE", message: expect.stringContaining(what) });
    expect(runner.calls).toEqual([]);
  });
});

describe("the access code", () => {
  test("comes from the Keychain by its service, and goes only into ffmpeg's input URL", async () => {
    const runner = mac();
    const r = await grabFrames(runner);
    expect(runner.calls[0]).toEqual({
      cmd: "security",
      args: ["find-generic-password", "-s", ACCESS_CODE_SERVICE, "-w"],
      timeoutMs: 15_000,
    });
    expect(JSON.stringify(r)).not.toContain(CODE);
    // Of every program run and argument passed, only ffmpeg's -i URL holds it.
    const holding = runner.calls.flatMap((c) => c.args.filter((a) => a.includes(CODE)));
    expect(holding).toEqual([URL_WITH_CODE]);
    const ffmpeg = runner.calls[1]?.args ?? [];
    expect(ffmpeg[ffmpeg.indexOf("-i") + 1]).toBe(URL_WITH_CODE);
  });

  test("is URL-encoded in the URL, and redacted raw and encoded", async () => {
    const odd = "a/b@c:d";
    const runner = mac({
      keychain: `${odd}\n`,
      grab: failed(`weird a%2Fb%40c%3Ad and ${odd} and rtsps://bblp:x@h/`),
    });
    const e = await grabFrames(runner).catch((x: BsmError) => x);
    expect(runner.calls[1]?.args).toContain(
      `rtsps://bblp:${encodeURIComponent(odd)}@${HOST}:322/streaming/live/1`,
    );
    expect(JSON.stringify(e)).not.toContain(odd);
    expect(JSON.stringify(e)).not.toContain(encodeURIComponent(odd));
  });

  test.each([
    [
      new ExecError("security", {
        code: 44,
        stdout: "",
        stderr:
          "security: SecKeychainSearchCopyNext: The specified item could not be found in the keychain.\n",
      }),
      `the Keychain has no item for the service ${ACCESS_CODE_SERVICE}`,
    ],
    [
      new ExecError("security", { code: 36, stdout: "", stderr: "User interaction is not allowed.\nmore\n" }),
      `the Keychain didn't give the access code for ${ACCESS_CODE_SERVICE}: User interaction is not allowed.`,
    ],
    [new Error("spawn failed"), `the Keychain didn't give the access code for ${ACCESS_CODE_SERVICE}`],
    ["\n", `the Keychain item for the service ${ACCESS_CODE_SERVICE} is empty`],
  ])("missing, locked or empty in the Keychain, refuses: %s", async (keychain, message) => {
    const runner = mac({ keychain });
    const e = await refusal(runner);
    expect(e).toMatchObject({ code: "CAMERA_NO_ACCESS_CODE", message });
    expect(e.hint).toBe(
      `Store it with: security add-generic-password -s ${ACCESS_CODE_SERVICE} -a "$USER" -w (it asks for the code). The printer shows its access code in its network settings.`,
    );
    expect(runner.calls.map((c) => c.cmd)).toEqual(["security"]);
  });
});

describe("grabFrames", () => {
  test("takes one frame over TCP, with a short timeout, into a JPEG, and says when", async () => {
    const runner = mac();
    const r = await grabFrames(runner);
    expect(r).toEqual({
      host: HOST,
      frames: [{ capturedAt: "2026-12-02 18:40:13", image: "/tmp/bsm/t1.jpg" }],
      stopped: null,
      note: "Live from the printer's own camera, one frame, taken at the times given (this Mac's local time).",
    });
    expect(runner.calls[1]).toEqual({
      cmd: "/opt/homebrew/bin/ffmpeg",
      args: [
        "-hide_banner",
        "-loglevel",
        "error",
        "-nostdin",
        "-rtsp_transport",
        "tcp",
        "-timeout",
        "5000000",
        "-i",
        URL_WITH_CODE,
        "-frames:v",
        "1",
        "-q:v",
        "3",
        "-y",
        "/tmp/bsm/t1.jpg",
      ],
      timeoutMs: 20_000,
    });
    expect(runner.slept).toEqual([]);
  });

  test("runs the PATH's ffmpeg when none is where Homebrew or MacPorts put it", async () => {
    const runner = mac();
    runner.existing.delete("/opt/homebrew/bin/ffmpeg");
    const e = await refusal(runner);
    expect(runner.calls[1]?.cmd).toBe("ffmpeg");
    expect(e.code).toBe("CAMERA_FAILED"); // the fake machine has no such program
  });

  test("spreads frames over the seconds, one short connection each", async () => {
    const runner = mac();
    const r = await grabFrames(runner, { frames: 3, seconds: 60 });
    expect(r.frames.map((f) => f.capturedAt)).toEqual([
      "2026-12-02 18:40:13",
      "2026-12-02 18:40:43",
      "2026-12-02 18:41:13",
    ]);
    // Each grab took 1.5 s: the waits make up the rest.
    expect(runner.slept).toEqual([28_500, 28_500]);
    expect(runner.calls.filter((c) => c.cmd.endsWith("ffmpeg"))).toHaveLength(3);
    expect(r.note).toContain("3 frames");
  });

  test("takes frames one after another without seconds, and one frame ignores them", async () => {
    const a = mac();
    expect((await grabFrames(a, { frames: 2 })).frames).toHaveLength(2);
    expect(a.slept).toEqual([]);
    const b = mac();
    await grabFrames(b, { frames: 1, seconds: 30 });
    expect(b.slept).toEqual([]);
  });

  test("keeps the frames taken when a later one fails, and says why", async () => {
    const runner = mac({ grab: [() => "", failed(FFMPEG_SAID.timedOut)] });
    const r = await grabFrames(runner, { frames: 3, seconds: 10 });
    expect(r.frames).toHaveLength(1);
    expect(r.stopped).toBe(
      `CAMERA_UNREACHABLE: the printer's camera at ${HOST}:322 didn't answer: Error opening input files: Operation timed out`,
    );
    expect(r.note).toBe(
      "Live from the printer's own camera: 1 of 3 frames, then a frame failed (stopped says why).",
    );
    expect(JSON.stringify(r)).not.toContain(CODE);
  });

  test.each([
    ["refused", failed(FFMPEG_SAID.refused), "CAMERA_UNREACHABLE", "Connection refused"],
    ["timed out", failed(FFMPEG_SAID.timedOut), "CAMERA_UNREACHABLE", "Operation timed out"],
    ["an unknown host", failed(FFMPEG_SAID.unknownHost), "CAMERA_UNREACHABLE", "Input/output error"],
    ["killed after 20 s", failed("", null), "CAMERA_UNREACHABLE", "didn't answer in time"],
    ["a wrong code", failed(FFMPEG_SAID.unauthorized), "CAMERA_AUTH", "refused the access code"],
    ["no ffmpeg", failed("", "ENOENT"), "CAMERA_NO_FFMPEG", "isn't installed"],
    ["a wrong path", failed(FFMPEG_SAID.notFound), "CAMERA_FAILED", "404 Not Found"],
    ["nothing said", failed(""), "CAMERA_FAILED", `couldn't take a frame from ${HOST}:322`],
    ["no frame written", undefined, "CAMERA_FAILED", "it wrote no frame"],
    ["an error of its own", () => new Error(`boom ${URL_WITH_CODE}`), "CAMERA_FAILED", "boom rtsps://***@"],
  ])("maps ffmpeg's failure (%s) to %s, the code redacted", async (_what, grab, code, words) => {
    // Without a failure, ffmpeg exits 0 but writes no frame.
    const runner = grab === undefined ? mac({ writes: false }) : mac({ grab });
    const e = await refusal(runner);
    expect(e.code).toBe(code);
    expect(`${e.message} ${e.hint}`).toContain(words);
    if (code === "CAMERA_UNREACHABLE") expect(e.hint).toContain("P1 or A1");
    if (code === "CAMERA_NO_FFMPEG") expect(e.hint).toBe("Install it: brew install ffmpeg");
  });
});

describe("redact", () => {
  test("takes out a URL's credentials and the code, raw or encoded", () => {
    expect(redact(`x ${URL_WITH_CODE} y ${CODE}`, CODE)).toBe(
      `x rtsps://***@${HOST}:322/streaming/live/1 y ***`,
    );
    expect(redact("rtsp://user:pw@h/ and a%2Fb", "a/b")).toBe("rtsp://***@h/ and ***");
    expect(redact("nothing", "")).toBe("nothing");
  });
});

describe("localTime", () => {
  test("is this Mac's local time, to the second", () => {
    expect(localTime(new Date(2026, 0, 5, 7, 8, 9).getTime())).toBe("2026-01-05 07:08:09");
  });
});
