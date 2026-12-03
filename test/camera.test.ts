import { connect } from "node:net";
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
import { type FakeChild, FakeRunner } from "./helpers.js";

/** A made-up access code: it must never come out of the tool, anywhere but ffmpeg's input URL. */
const CODE = "Zq7Kx9Wm";
const HOST = "192.0.2.10";
/** ffmpeg's input: the loopback relay of the moment, which forwards to the printer. */
const LOOPBACK = new RegExp(`^rtsp://bblp:${CODE}@127\\.0\\.0\\.1:(\\d+)/streaming/live/1$`);
const SOME_URL = `rtsp://bblp:${CODE}@127.0.0.1:50123/streaming/live/1`;

/** ffmpeg 8.1's own words, from runs against closed and unroutable addresses (no printer), the URL swapped. */
const FFMPEG_SAID = {
  refused: `[tcp @ 0x77370480a0] Connection to tcp://127.0.0.1:50123?timeout=5000000 failed: Connection refused\n[in#0 @ 0x773701c000] Error opening input: Connection refused\nError opening input file ${SOME_URL}.\nError opening input files: Connection refused\n`,
  timedOut: `[tcp @ 0x7b770480a0] Connection to tcp://127.0.0.1:50123?timeout=5000000 failed: Operation timed out\n[in#0 @ 0x7b76c14000] Error opening input: Operation timed out\nError opening input file ${SOME_URL}.\nError opening input files: Operation timed out\n`,
  unknownHost: `[tcp @ 0x7518c380a0] Failed to resolve hostname printer.invalid: nodename nor servname provided, or not known\n[in#0 @ 0x7518c10000] Error opening input: Input/output error\nError opening input file ${SOME_URL}.\nError opening input files: Input/output error\n`,
  // Modelled on ffmpeg's rtsp.c ("method %s failed: %d%s"): no printer was asked for a wrong code.
  unauthorized: `[rtsp @ 0x1] method DESCRIBE failed: 401 Unauthorized\n[in#0 @ 0x2] Error opening input: Server returned 401 Unauthorized (authorization failed)\nError opening input file ${SOME_URL}.\nError opening input files: Server returned 401 Unauthorized (authorization failed)\n`,
  notFound: `[rtsp @ 0x1] method DESCRIBE failed: 404 Not Found\nError opening input file ${SOME_URL}.\nError opening input files: Server returned 404 Not Found\n`,
};

type Grab = (args: readonly string[]) => string | Error;

/**
 * A Mac with macOS's LibreSSL, ffmpeg where Homebrew puts it, the code in the Keychain, and a printer that
 * answers `grab` per frame. ffmpeg doesn't connect to the relay here: see "through the relay" for that.
 */
function mac(
  options: {
    env?: Record<string, string>;
    keychain?: string | Error;
    grab?: Grab | Grab[];
    writes?: boolean;
    openssl?: string | Error;
  } = {},
) {
  let n = 0;
  const runner: FakeRunner = new FakeRunner({
    security: () => options.keychain ?? `${CODE}\n`,
    "/usr/bin/openssl": () => options.openssl ?? "LibreSSL 3.3.6\n",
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
  runner.existing.add("/usr/bin/openssl");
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

/** The input URL of each ffmpeg run. */
const inputs = (runner: FakeRunner) =>
  runner.calls.filter((c) => c.cmd.endsWith("ffmpeg")).map((c) => c.args[c.args.indexOf("-i") + 1] as string);

/** Whether something listens on this loopback port. */
const listening = (port: number) =>
  new Promise<boolean>((resolve) => {
    const s = connect(port, "127.0.0.1");
    s.once("connect", () => {
      s.destroy();
      resolve(true);
    });
    s.once("error", () => resolve(false));
  });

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
    runner.onSpawn = (child) => child.stdout.write("RTSP/1.0 200 OK\r\nCSeq: 1\r\n\r\n");
    runner.exec = viaRelay(runner, "OPTIONS");
    await grabFrames(runner);
    expect(runner.calls[0]?.args).toEqual(["find-generic-password", "-s", "my.code", "-w"]);
    expect(inputs(runner)[0]).toMatch(/\/streaming\/live\/2$/);
    expect(runner.spawned[0]?.args).toEqual(["s_client", "-quiet", "-connect", `${HOST}:8322`]);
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

  test("refuses without macOS's own LibreSSL, whose TLS the printer answers", async () => {
    const gone = mac();
    gone.existing.delete("/usr/bin/openssl");
    expect(await refusal(gone)).toMatchObject({
      code: "CAMERA_NO_LIBRESSL",
      message: "/usr/bin/openssl isn't there",
      hint: expect.stringContaining("LibreSSL"),
    });
    expect((await refusal(mac({ openssl: "OpenSSL 3.6.4 1 Oct 2026\n" }))).message).toBe(
      `/usr/bin/openssl isn't macOS's LibreSSL (it says "OpenSSL 3.6.4 1 Oct 2026")`,
    );
    const broken = new ExecError("/usr/bin/openssl", { code: 1, stdout: "", stderr: "" });
    expect((await refusal(mac({ openssl: broken }))).message).toContain(`(it says "nothing")`);
  });
});

describe("the access code", () => {
  test("comes from the Keychain by its service, and goes only into ffmpeg's input URL, on the loopback", async () => {
    const runner = mac();
    const r = await grabFrames(runner);
    expect(runner.calls[0]).toEqual({
      cmd: "security",
      args: ["find-generic-password", "-s", ACCESS_CODE_SERVICE, "-w"],
      timeoutMs: 15_000,
    });
    expect(JSON.stringify(r)).not.toContain(CODE);
    // Of every program run and argument passed, only ffmpeg's -i URL holds it: never s_client's.
    const holding = runner.calls.flatMap((c) => c.args.filter((a) => a.includes(CODE)));
    expect(holding).toHaveLength(1);
    expect(holding[0]).toMatch(LOOPBACK);
    expect(inputs(runner)).toEqual(holding);
  });

  test("is URL-encoded in the URL, and redacted raw and encoded", async () => {
    const odd = "a/b@c:d";
    const runner = mac({
      keychain: `${odd}\n`,
      grab: failed(`weird a%2Fb%40c%3Ad and ${odd} and rtsps://bblp:x@h/`),
    });
    const e = await grabFrames(runner).catch((x: BsmError) => x);
    expect(inputs(runner)[0]).toContain(`rtsp://bblp:${encodeURIComponent(odd)}@127.0.0.1:`);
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
  test("takes one frame from the relay over TCP, with a short timeout, into a JPEG, and says when", async () => {
    const runner = mac();
    const r = await grabFrames(runner);
    expect(r).toEqual({
      host: HOST,
      frames: [{ capturedAt: "2026-12-02 18:40:13", image: "/tmp/bsm/t1.jpg" }],
      stopped: null,
      note: "Live from the printer's own camera, one frame, taken at the times given (this Mac's local time).",
    });
    const ffmpeg = runner.calls.find((c) => c.cmd === "/opt/homebrew/bin/ffmpeg");
    expect(ffmpeg?.args).toEqual([
      "-hide_banner",
      "-loglevel",
      "error",
      "-nostdin",
      "-rtsp_transport",
      "tcp",
      "-timeout",
      "5000000",
      "-i",
      expect.stringMatching(LOOPBACK),
      "-frames:v",
      "1",
      "-q:v",
      "3",
      "-y",
      "/tmp/bsm/t1.jpg",
    ]);
    expect(ffmpeg?.timeoutMs).toBe(20_000);
    expect(runner.calls.find((c) => c.cmd === "/usr/bin/openssl")?.args).toEqual(["version"]);
    expect(runner.slept).toEqual([]);
  });

  test("closes each frame's relay after it", async () => {
    const runner = mac();
    await grabFrames(runner, { frames: 2 });
    const ports = inputs(runner).map((u) => Number(LOOPBACK.exec(u)?.[1]));
    expect(ports).toHaveLength(2);
    for (const port of ports) expect(await listening(port)).toBe(false);
  });

  test("runs the PATH's ffmpeg when none is where Homebrew or MacPorts put it", async () => {
    const runner = mac();
    runner.existing.delete("/opt/homebrew/bin/ffmpeg");
    const e = await refusal(runner);
    expect(runner.calls.at(-1)?.cmd).toBe("ffmpeg");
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
    expect(inputs(runner)).toHaveLength(3);
    expect(new Set(inputs(runner)).size).toBe(3); // a relay, and a port, for each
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
    ["an error of its own", () => new Error(`boom ${SOME_URL}`), "CAMERA_FAILED", "boom rtsp://***@"],
  ])("maps ffmpeg's failure (%s) to its code, the code redacted", async (_what, grab, code, words) => {
    // Without a failure, ffmpeg exits 0 but writes no frame.
    const runner = grab === undefined ? mac({ writes: false }) : mac({ grab });
    const e = await refusal(runner);
    expect(e.code).toBe(code);
    expect(`${e.message} ${e.hint}`).toContain(words);
    if (code === "CAMERA_UNREACHABLE") expect(e.hint).toContain("P1 or A1");
    if (code === "CAMERA_NO_FFMPEG") expect(e.hint).toBe("Install it: brew install ffmpeg");
  });
});

/**
 * ffmpeg played by the test: it connects to the relay named in its -i URL and sends one request, as ffmpeg does,
 * then waits for an answer and exits (0 with a frame written when the relay answered, 1 otherwise).
 */
function viaRelay(runner: FakeRunner, method: string) {
  const exec = runner.exec.bind(runner);
  return async (cmd: string, args: readonly string[], timeoutMs?: number): Promise<string> => {
    if (!cmd.endsWith("ffmpeg")) return exec(cmd, args, timeoutMs);
    runner.calls.push({ cmd, args, timeoutMs });
    const url = args[args.indexOf("-i") + 1] as string;
    const port = Number(LOOPBACK.exec(url)?.[1] ?? /127\.0\.0\.1:(\d+)/.exec(url)?.[1]);
    const answer = await new Promise<string>((resolve) => {
      const s = connect(port, "127.0.0.1", () =>
        s.write(`${method} rtsp://127.0.0.1:${port}/streaming/live/1 RTSP/1.0\r\nCSeq: 1\r\n\r\n`),
      );
      let got = "";
      s.on("data", (b) => {
        got += b.toString("latin1");
        if (got.includes("\r\n\r\n")) s.end();
      });
      s.on("close", () => resolve(got));
      s.on("error", () => resolve(got));
    });
    if (answer === "")
      throw new ExecError(cmd, { code: 1, stdout: "", stderr: "Error opening input files: End of file\n" });
    runner.existing.add(args.at(-1) as string);
    return "";
  };
}

describe("through the relay", () => {
  test("ffmpeg's requests reach the printer rewritten to rtsps://, through macOS's s_client, and back", async () => {
    const runner = mac();
    let printer: FakeChild | undefined;
    let heard = "";
    runner.onSpawn = (child) => {
      printer = child;
      child.stdin.on("data", (b: Buffer) => {
        heard += b.toString("latin1");
        child.stdout.write("RTSP/1.0 200 OK\r\nCSeq: 1\r\nPublic: OPTIONS, DESCRIBE\r\n\r\n");
      });
    };
    runner.exec = viaRelay(runner, "OPTIONS");
    const r = await grabFrames(runner);
    expect(r.frames).toHaveLength(1);
    expect(runner.spawned.map((s) => [s.cmd, ...s.args])).toEqual([
      ["/usr/bin/openssl", "s_client", "-quiet", "-connect", `${HOST}:322`],
    ]);
    expect(heard).toBe(`OPTIONS rtsps://${HOST}:322/streaming/live/1 RTSP/1.0\r\nCSeq: 1\r\n\r\n`);
    expect(heard).not.toContain(CODE);
    // Torn down after the frame: its s_client killed.
    expect(printer?.killed).toBe(true);
  });

  test("a printer that never answers TLS is unreachable, in s_client's words", async () => {
    const runner = mac();
    runner.onSpawn = (child) => {
      child.stderr.write("connect: Operation timed out\nconnect:errno=60\n");
      setTimeout(() => child.exit(1), 5);
    };
    runner.exec = viaRelay(runner, "OPTIONS");
    const e = await refusal(runner);
    expect(e).toMatchObject({
      code: "CAMERA_UNREACHABLE",
      message: `the printer's camera at ${HOST}:322 didn't answer: no TLS answer from ${HOST}:322 (connect:errno=60)`,
    });
  });
});

describe("redact", () => {
  test("takes out a URL's credentials and the code, raw or encoded", () => {
    expect(redact(`x ${SOME_URL} y ${CODE}`, CODE)).toBe(
      "x rtsp://***@127.0.0.1:50123/streaming/live/1 y ***",
    );
    expect(redact("rtsps://user:pw@h/ and a%2Fb", "a/b")).toBe("rtsps://***@h/ and ***");
    expect(redact("nothing", "")).toBe("nothing");
  });
});

describe("localTime", () => {
  test("is this Mac's local time, to the second", () => {
    expect(localTime(new Date(2026, 0, 5, 7, 8, 9).getTime())).toBe("2026-01-05 07:08:09");
  });
});
