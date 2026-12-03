import { BsmError } from "./errors.js";
import { LIBRESSL, startRelay } from "./relay.js";
import { ExecError, type Runner } from "./runner.js";

/**
 * Live frames from the printer's own camera stream on the LAN, read with ffmpeg. X1, X2D and H2D-class printers
 * serve it over RTSPS on port 322 when LAN Only Liveview is on, behind the user "bblp" and the printer's access
 * code. Nothing is clicked and nothing on the printer changes: each frame is one short connection, which takes one
 * picture and closes, so another viewer (Home Assistant, say) keeps its own.
 *
 * ffmpeg can't speak to the printer's TLS itself (src/relay.ts says why): it reads plain RTSP from a loopback relay,
 * opened for each frame and closed after it, whose TLS is macOS's own openssl.
 *
 * The access code is read from the macOS Keychain at the moment it is needed, never from an argument or the
 * environment, and goes nowhere but into ffmpeg's input URL, on the loopback. Everything ffmpeg says is redacted
 * before it is shown.
 */

/** The printer's IP address or host name. Set by a person, in the environment. */
export const CAMERA_HOST_ENV = "BAMBU_STUDIO_MCP_CAMERA_HOST";
/** The stream's port, 322 unless set. */
export const CAMERA_PORT_ENV = "BAMBU_STUDIO_MCP_CAMERA_PORT";
/** The stream's path, /streaming/live/1 unless set. */
export const CAMERA_PATH_ENV = "BAMBU_STUDIO_MCP_CAMERA_PATH";
/** The Keychain service under which the access code is stored. */
export const ACCESS_CODE_KEYCHAIN_ENV = "BAMBU_STUDIO_MCP_ACCESS_CODE_KEYCHAIN";
export const ACCESS_CODE_SERVICE = "bambu-studio-mcp.access-code";

const DEFAULT_PORT = 322;
const DEFAULT_PATH = "/streaming/live/1";
/** P1 and A1-class printers' camera port: their stream isn't RTSP, and isn't supported. */
const P1_A1_PORT = 6000;
export const MAX_FRAMES = 10;
export const MAX_SECONDS = 300;
/** ffmpeg's socket timeout, in microseconds, and how long one grab may take in all. */
const SOCKET_TIMEOUT_US = 5_000_000;
const GRAB_TIMEOUT_MS = 20_000;
/** Where ffmpeg usually is on a Mac: Homebrew on Apple silicon and on Intel, MacPorts. Else the PATH. */
const FFMPEG = ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/opt/local/bin/ffmpeg"];

export interface CameraRequest {
  /** How many frames, 1 to 10. */
  frames?: number | undefined;
  /** Spread the frames over this many seconds, the first now and the last then; 0 to 300. */
  seconds?: number | undefined;
}

export interface CameraFrame {
  /** When the frame was taken, by this Mac's clock, in its local time: "2026-12-02 18:40:12". */
  capturedAt: string;
  /** A JPEG of the frame. */
  image: string;
}

export interface CameraResult {
  /** The printer the frames came from, as configured. */
  host: string;
  frames: CameraFrame[];
  /** When a later frame failed: what went wrong, and the frames before it are still here. Null when all came. */
  stopped: string | null;
  note: string;
}

/** The camera's settings from the environment, or why there are none. */
export function cameraConfig(runner: Runner): { host: string; port: number; path: string; service: string } {
  const host = (runner.env(CAMERA_HOST_ENV) ?? "").trim();
  if (host === "") {
    throw new BsmError(
      "CAMERA_NOT_CONFIGURED",
      `the printer's camera isn't configured: ${CAMERA_HOST_ENV} is not set`,
      `Set ${CAMERA_HOST_ENV} to the printer's IP address or host name, and store its access code in the Keychain under the service ${ACCESS_CODE_SERVICE} (or the one ${ACCESS_CODE_KEYCHAIN_ENV} names). See docs/configuration.md.`,
    );
  }
  const portText = (runner.env(CAMERA_PORT_ENV) ?? "").trim();
  const port = portText === "" ? DEFAULT_PORT : Number(portText);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new BsmError("USAGE", `${CAMERA_PORT_ENV} must be a port number, not "${portText}"`);
  }
  if (port === P1_A1_PORT) {
    throw new BsmError(
      "CAMERA_UNSUPPORTED",
      "port 6000 is a P1 or A1-class printer's camera, which streams in Bambu Lab's own format, not RTSPS: it isn't supported",
      "Only X1, X2D and H2D-class printers' RTSPS stream (port 322, LAN Only Liveview on) is read. Use bambu_snapshot for the others.",
    );
  }
  const path = (runner.env(CAMERA_PATH_ENV) ?? "").trim() || DEFAULT_PATH;
  const service = (runner.env(ACCESS_CODE_KEYCHAIN_ENV) ?? "").trim() || ACCESS_CODE_SERVICE;
  return { host, port, path: path.startsWith("/") ? path : `/${path}`, service };
}

/** How a person stores the access code: `security` asks for it, so it never sits on a command line. */
function storeHint(service: string): string {
  return `Store it with: security add-generic-password -s ${service} -a "$USER" -w (it asks for the code). The printer shows its access code in its network settings.`;
}

/** The printer's access code, from the Keychain. Its stderr never holds the code, only why it failed. */
async function accessCode(runner: Runner, service: string): Promise<string> {
  let out: string;
  try {
    out = await runner.exec("security", ["find-generic-password", "-s", service, "-w"], 15_000);
  } catch (e) {
    const why = e instanceof ExecError ? (e.failure.stderr.trim().split("\n")[0] as string) : "";
    throw new BsmError(
      "CAMERA_NO_ACCESS_CODE",
      /could not be found/i.test(why)
        ? `the Keychain has no item for the service ${service}`
        : `the Keychain didn't give the access code for ${service}${why ? `: ${why}` : ""}`,
      storeHint(service),
    );
  }
  const code = out.replace(/\r?\n$/, "");
  if (code.trim() === "") {
    throw new BsmError(
      "CAMERA_NO_ACCESS_CODE",
      `the Keychain item for the service ${service} is empty`,
      storeHint(service),
    );
  }
  return code;
}

/** Text with the access code taken out: every URL's credentials, and the code itself, raw or encoded. */
export function redact(text: string, code: string): string {
  let out = text.replace(/(rtsps?:\/\/)[^\s/@]*@/gi, "$1***@");
  for (const secret of new Set([code, encodeURIComponent(code)])) {
    if (secret !== "") out = out.split(secret).join("***");
  }
  return out;
}

/** The local time as "2026-12-02 18:40:12". */
export function localTime(ms: number): string {
  const d = new Date(ms);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}

/**
 * macOS's own openssl, which must be LibreSSL: the printer's TLS doesn't answer current OpenSSL. A Mac always has
 * it; its absence, or another openssl in its place, is refused rather than tried.
 */
async function checkLibreSsl(runner: Runner): Promise<void> {
  const hint =
    "The camera needs macOS's own /usr/bin/openssl (LibreSSL): the printer's TLS doesn't answer OpenSSL's.";
  if (!runner.exists(LIBRESSL)) {
    throw new BsmError("CAMERA_NO_LIBRESSL", `${LIBRESSL} isn't there`, hint);
  }
  const version = (await runner.exec(LIBRESSL, ["version"], 10_000).catch(() => "")).trim();
  if (!/^LibreSSL\b/.test(version)) {
    throw new BsmError(
      "CAMERA_NO_LIBRESSL",
      `${LIBRESSL} isn't macOS's LibreSSL (it says "${version || "nothing"}")`,
      hint,
    );
  }
}

/** A failed grab as one of the camera's error codes, with ffmpeg's own words, redacted, or the relay's. */
function grabError(e: unknown, code: string, where: string, relay: string | null): BsmError {
  const failure = e instanceof ExecError ? e.failure : { code: "error", stderr: String(e) };
  if (failure.code === "ENOENT") {
    return new BsmError(
      "CAMERA_NO_FFMPEG",
      "ffmpeg isn't installed (looked in /opt/homebrew/bin, /usr/local/bin, /opt/local/bin and the PATH)",
      "Install it: brew install ffmpeg",
    );
  }
  const said = redact(failure.stderr, code);
  const last =
    said
      .split("\n")
      .map((l) => l.replace(/^\[[^\]]*\]\s*/, "").trim())
      .filter((l) => l !== "")
      .at(-1) ?? "";
  const detail = last === "" ? "" : `: ${last}`;
  if (/\b401\b|unauthori[sz]ed|authori[sz]ation failed/i.test(said)) {
    return new BsmError(
      "CAMERA_AUTH",
      `the printer refused the access code${detail}`,
      "The access code in the Keychain is wrong, or the printer made a new one: store the one its screen shows now.",
    );
  }
  if (
    relay !== null ||
    failure.code === null ||
    /timed out|refused|unreachable|no route|host is down|resolve|not known/i.test(said)
  ) {
    return new BsmError(
      "CAMERA_UNREACHABLE",
      `the printer's camera at ${where} didn't answer${relay === null ? detail || " in time" : `: ${relay}`}`,
      "Check the printer is on and on this network, and LAN Only Liveview is on in its settings. A P1 or A1-class printer has no RTSPS stream on port 322: those aren't supported.",
    );
  }
  return new BsmError(
    "CAMERA_FAILED",
    `ffmpeg couldn't take a frame from ${where}${detail}`,
    "Check LAN Only Liveview is on, and the stream's path (BAMBU_STUDIO_MCP_CAMERA_PATH).",
  );
}

/** Which ffmpeg to run: the first found where Homebrew or MacPorts put it, else the PATH's. */
function ffmpegPath(runner: Runner): string {
  return FFMPEG.find((p) => runner.exists(p)) ?? "ffmpeg";
}

/**
 * Frames from the printer's camera: one connection per frame, each taking a single frame and closing. With
 * several, the first is taken now and the rest spread evenly to `seconds`; a later frame that fails ends the
 * series, and the frames taken are kept.
 */
export async function grabFrames(runner: Runner, request: CameraRequest = {}): Promise<CameraResult> {
  const frames = request.frames ?? 1;
  const seconds = request.seconds ?? 0;
  if (!Number.isInteger(frames) || frames < 1 || frames > MAX_FRAMES) {
    throw new BsmError("USAGE", `frames must be a whole number from 1 to ${MAX_FRAMES}, not ${frames}`);
  }
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > MAX_SECONDS) {
    throw new BsmError("USAGE", `seconds must be from 0 to ${MAX_SECONDS}, not ${seconds}`);
  }
  const config = cameraConfig(runner);
  const code = await accessCode(runner, config.service);
  await checkLibreSsl(runner);
  const where = `${config.host}:${config.port}`;
  const ffmpeg = ffmpegPath(runner);
  const start = runner.now();
  const taken: CameraFrame[] = [];
  let stopped: string | null = null;
  for (let k = 0; k < frames; k++) {
    const due = frames === 1 ? start : start + (k * seconds * 1000) / (frames - 1);
    if (due > runner.now()) await runner.sleep(due - runner.now());
    const out = runner.tempFile(".jpg");
    // A relay for this frame alone, closed after it with its s_client.
    const relay = await startRelay(runner, { host: config.host, port: config.port });
    const url = `rtsp://bblp:${encodeURIComponent(code)}@127.0.0.1:${relay.port}${config.path}`;
    try {
      await runner.exec(
        ffmpeg,
        [
          "-hide_banner",
          "-loglevel",
          "error",
          "-nostdin",
          "-rtsp_transport",
          "tcp",
          "-timeout",
          String(SOCKET_TIMEOUT_US),
          "-i",
          url,
          "-frames:v",
          "1",
          "-q:v",
          "3",
          "-y",
          out,
        ],
        GRAB_TIMEOUT_MS,
      );
      if (!runner.exists(out))
        throw new ExecError("ffmpeg", { code: 0, stdout: "", stderr: "it wrote no frame" });
    } catch (e) {
      const error = grabError(e, code, where, relay.failure());
      await relay.close();
      if (taken.length === 0) throw error;
      stopped = `${error.code}: ${error.message}`;
      break;
    }
    await relay.close();
    taken.push({ capturedAt: localTime(runner.now()), image: out });
  }
  return {
    host: config.host,
    frames: taken,
    stopped,
    note:
      stopped === null
        ? `Live from the printer's own camera, ${taken.length === 1 ? "one frame" : `${taken.length} frames`}, taken at the times given (this Mac's local time).`
        : `Live from the printer's own camera: ${taken.length} of ${frames} frames, then a frame failed (stopped says why).`,
  };
}
