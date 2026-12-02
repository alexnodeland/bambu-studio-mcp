import { join } from "node:path";
import { askToSend } from "./confirm.js";
import { BsmError } from "./errors.js";
import { Osa, type OsaLike } from "./osa.js";
import { clean, diffDialogs, parseDevice, parseSendDialog, unmet } from "./parse.js";
import { defaultStateDir, nodeRunner, type Runner } from "./runner.js";
import { isGreen, Screen, type ScreenLike } from "./screen.js";
import type {
  Box,
  DeviceStatus,
  Expect,
  Instance,
  OcrItem,
  PrinterState,
  Rect,
  SendDialog,
  Target,
  WindowInfo,
} from "./types.js";

export const SEND_DIALOG = "Send print job";
/**
 * The printer states in which nothing may be sent: a job is on the machine, or its state can't be read
 * (fail closed). A send is only ever prepared when the printer is idle, finished, canceled or failed.
 */
const BUSY: ReadonlySet<PrinterState> = new Set(["printing", "preparing", "paused", "unknown"]);
/** Windows that are dialogs over a project window, never the project window itself. */
const DIALOGS: ReadonlySet<string> = new Set([SEND_DIALOG, "Keyboard Shortcuts"]);
/** Height of the strip under the title bar that holds the tabs and the Slice and Print buttons, in points. */
const TOP_STRIP = 80;

/** The versions this was written and tested against. Others may work; `doctor` says so. */
export const TESTED = { studio: ["02.09.02.62"], macos: ["27.2.1"], printers: ["Bambu Lab X2D"] } as const;

export interface StudioOptions {
  /** How long slicing may take, in ms. */
  sliceTimeoutMs: number;
  /** How often to look while waiting, in ms. */
  pollMs: number;
  /** How long a preview stays valid for sending, in ms. */
  previewTtlMs: number;
  /** Let `send` skip the native confirmation dialog. Set by a person (CLI --yes, or the server's environment). */
  allowUnconfirmed: boolean;
  /** Where previews are kept between `preview` and `send`, which a CLI runs as two processes. */
  stateDir: string;
  studioApp: string;
}

export const DEFAULTS: StudioOptions = {
  sliceTimeoutMs: 600_000,
  pollMs: 2_000,
  previewTtlMs: 600_000,
  allowUnconfirmed: false,
  stateDir: defaultStateDir(),
  studioApp: "/Applications/BambuStudio.app",
};

export interface Located {
  pid: number;
  window: WindowInfo;
}

/** An opened project: `reused` when an instance already showed it, opened after its file last changed. */
export interface Opened extends Located {
  reused: boolean;
}

export interface Closed {
  pid: number;
  window: string;
  closed: true;
}

export interface Shot {
  pid: number;
  window: string;
  image: string;
}

export interface StatusResult {
  pid: number;
  status: DeviceStatus;
  image: string;
}

export interface SnapshotResult {
  pid: number;
  capturedAt: string | null;
  image: string;
}

export interface Preview {
  token: string;
  pid: number;
  dialog: SendDialog;
  image: string;
}

export interface SendRequest {
  token: string;
  expect?: Expect | undefined;
  /** False skips the native confirmation dialog, and only works with allowUnconfirmed. */
  confirm?: boolean | undefined;
}

export interface SendResult {
  result: "started" | "unconfirmed" | "not-sent";
  job: string | null;
  notices: string[];
  status: DeviceStatus | null;
  image: string;
}

export interface Doctor {
  macos: string;
  studio: { installed: boolean; version: string | null };
  permissions: { accessibility: boolean; screenRecording: boolean };
  instances: Array<{ pid: number; windows: string[] }>;
  tested: typeof TESTED;
  warnings: string[];
}

/** What the MCP server and the CLI need of a Studio, so their tests can stand in a fake. */
export interface StudioLike {
  doctor(): Promise<Doctor>;
  instances(): Promise<Instance[]>;
  open(file: string): Promise<Opened>;
  slice(target?: Target): Promise<Shot>;
  status(target?: Target): Promise<StatusResult>;
  snapshot(target?: Target): Promise<SnapshotResult>;
  preview(target?: Target): Promise<Preview>;
  send(request: SendRequest): Promise<SendResult>;
  cancel(target?: Target): Promise<{ closed: boolean }>;
  close(target?: Target): Promise<Closed>;
  base64(path: string): Promise<string>;
}

interface StoredPreview {
  token: string;
  pid: number;
  rect: Rect;
  dialog: SendDialog;
  at: number;
  /** The printer's state when the preview checked it: never a BUSY one. */
  printer: PrinterState;
}

function busyError(status: DeviceStatus): BsmError {
  // A known busy state is only ever read with its percentage (see parseDevice), so it is always there.
  const what =
    status.state === "unknown"
      ? "can't confirm the printer is free: its Device tab shows no state"
      : `the printer is ${status.state} (${status.job ?? "a job"}, ${status.percent} %)`;
  return new BsmError(
    "PRINTER_BUSY",
    what,
    "Nothing is sent while a print runs. Wait until it finishes (status), then preview again.",
  );
}

/** ps's elapsed time, "[[dd-]hh:]mm:ss", in milliseconds; null when it doesn't read as one. */
function elapsedMs(etime: string): number | null {
  const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/.exec(etime.trim());
  if (m === null) return null;
  const [, days, hours, minutes, seconds] = m;
  return (
    (((Number(days ?? 0) * 24 + Number(hours ?? 0)) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000
  );
}

/**
 * A tab's label in the strip. Text recognition sometimes reads neighbouring tabs as one item, such as
 * "• Preview Pà Device E Profect Calibratio" (found 2026-12-02): the label's box is then cut out of that
 * item in proportion to where the word sits in its text. Tabs are wide, so that lands on the right one.
 */
function labelIn(items: readonly OcrItem[], name: string): OcrItem | undefined {
  const whole = items.find((i) => clean(i.t).endsWith(name));
  if (whole !== undefined) return whole;
  for (const i of items) {
    const t = clean(i.t);
    const m = new RegExp(`(^|\\s)${name}(?=\\s|$)`).exec(t);
    if (m === null) continue;
    const start = m.index + (m[1] as string).length;
    return { t: name, x: i.x + (i.w * start) / t.length, y: i.y, w: (i.w * name.length) / t.length, h: i.h };
  }
  return undefined;
}

/**
 * Whether the Device tab's job is the dialog's. Text recognition misreads both: the dialog's edit pencil after the
 * name as a word of its own ("...-x2 2"), and a letter ("ocie-box-plate-3" for "pcie-box-plate-3"), both 2026-12-02.
 * So the names match when one of them, never both, loses a trailing word, or when they are one letter apart. Never
 * one digit apart: "plate-2" isn't "plate-3", nor "bin 2" "bin 3". This only reports whether a sent job started; it
 * guards nothing, and a send only goes to a free printer.
 */
function sameJob(device: string | null, dialog: string | null): boolean {
  if (device === null || dialog === null) return false;
  const bare = (s: string) => s.replace(/ \S+$/, "");
  const pairs = [
    [device, dialog],
    [bare(device), dialog],
    [device, bare(dialog)],
  ];
  return pairs.some(([n, d]) => n === d || oneLetterApart(n as string, d as string));
}

/** Two strings one letter apart (a letter changed, added or dropped), where that letter isn't a digit. */
function oneLetterApart(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1 || a === b) return false;
  let i = 0;
  while (i < Math.min(a.length, b.length) && a[i] === b[i]) i++;
  const tail = (s: string, n: number) => s.slice(i + n);
  const changed = [a[i], b[i]].filter((c): c is string => c !== undefined);
  if (changed.some((c) => /\d/.test(c))) return false;
  if (a.length === b.length) return tail(a, 1) === tail(b, 1);
  return a.length > b.length ? tail(a, 1) === tail(b, 0) : tail(a, 0) === tail(b, 1);
}

function centre(rect: Rect, box: Box): { x: number; y: number } {
  return { x: rect.x + (box.x + box.w / 2) * rect.w, y: rect.y + (box.y + box.h / 2) * rect.h };
}

function sameRect(a: Rect, b: Rect): boolean {
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
}

export class Studio implements StudioLike {
  private readonly opts: StudioOptions;

  constructor(
    private readonly runner: Runner,
    private readonly osa: OsaLike,
    private readonly screen: ScreenLike,
    options: Partial<StudioOptions> = {},
  ) {
    this.opts = { ...DEFAULTS, ...options };
  }

  static create(options: Partial<StudioOptions> = {}, runner: Runner = nodeRunner()): Studio {
    const osa = new Osa(runner);
    return new Studio(runner, osa, new Screen(runner, osa), options);
  }

  base64(path: string): Promise<string> {
    return this.screen.base64(path);
  }

  instances(): Promise<Instance[]> {
    return this.osa.call<Instance[]>("instances");
  }

  /** The one instance meant, and its project window. */
  async locate(target: Target = {}): Promise<Located> {
    const all = await this.instances();
    const { pid, project } = target;
    const matches = all.filter(
      (i) =>
        (pid === undefined || i.pid === pid) &&
        (project === undefined || i.windows.some((w) => w.name === project)),
    );
    const [only] = matches;
    if (only === undefined) {
      throw new BsmError(
        "NO_INSTANCE",
        all.length === 0 ? "Bambu Studio is not running" : "no Bambu Studio instance matches",
        "Open a project first (open), or pass the pid or project from instances.",
      );
    }
    if (matches.length > 1) {
      const list = matches.map((i) => `${i.pid} (${i.windows.map((w) => w.name).join(", ")})`).join("; ");
      throw new BsmError(
        "AMBIGUOUS",
        `several Bambu Studio instances are open: ${list}`,
        "Pass pid or project.",
      );
    }
    const window =
      only.windows.find((w) => (project === undefined ? !DIALOGS.has(w.name) : w.name === project)) ?? null;
    if (window === null) throw new BsmError("NOT_FOUND", `instance ${only.pid} shows no project window`);
    return { pid: only.pid, window };
  }

  async open(file: string, timeoutMs = 120_000): Promise<Opened> {
    if (!this.runner.exists(file)) throw new BsmError("NOT_FOUND", `no such file: ${file}`);
    const project = (file.split("/").pop() as string).replace(/\.3mf$/i, "");
    // Bambu Studio starts a process for each project opened, and nothing closed them, so they piled up
    // (found 2026-12-02). An instance that already shows this project is used again when it started after the
    // file last changed. One older than the file shows an earlier version of it, so it is closed first.
    const shown = (await this.instances()).find((i) => i.windows.some((w) => w.name === project));
    if (shown !== undefined) {
      if (await this.startedAfterChange(shown.pid, file)) {
        return { ...(await this.locate({ pid: shown.pid, project })), reused: true };
      }
      await this.close({ pid: shown.pid, project });
    }
    await this.runner.exec("open", ["-a", this.opts.studioApp, file]);
    const deadline = this.runner.now() + timeoutMs;
    for (;;) {
      const found = (await this.instances()).find((i) => i.windows.some((w) => w.name === project));
      if (found !== undefined) return { ...(await this.locate({ pid: found.pid, project })), reused: false };
      if (this.runner.now() >= deadline) {
        throw new BsmError(
          "TIMEOUT",
          `no window named "${project}" appeared`,
          "Bambu Studio may be showing a question about the file; look at it.",
        );
      }
      await this.runner.sleep(this.opts.pollMs);
    }
  }

  /**
   * Whether a Bambu Studio process started after the file last changed, so that it loaded what is on disk now.
   * A reading that can't be parsed counts as no: the project is then opened again.
   */
  private async startedAfterChange(pid: number, file: string): Promise<boolean> {
    const changed = Number((await this.runner.exec("stat", ["-f", "%m", file])).trim()) * 1000;
    const elapsed = elapsedMs(await this.runner.exec("ps", ["-o", "etime=", "-p", String(pid)]));
    // ps counts whole seconds: allow two either way.
    return elapsed !== null && Number.isFinite(changed) && this.runner.now() - elapsed - 2_000 > changed;
  }

  /** Before a keystroke or click in the project window: no other window of its instance may be open. */
  private async alone(at: Located, then: string): Promise<void> {
    const others = (await this.instances())
      .find((i) => i.pid === at.pid)
      ?.windows.map((w) => w.name)
      .filter((name) => name !== at.window.name);
    if (others !== undefined && others.length > 0) {
      throw new BsmError(
        "WINDOWS",
        `expected only the window '${at.window.name}', found ${JSON.stringify([at.window.name, ...others])}`,
        `Close the dialog (cancel closes the send dialog), then ${then} again.`,
      );
    }
  }

  /**
   * Close a project: its window's own close button, which ends that Bambu Studio process. Nothing on the
   * printer changes. A question on the way out, such as whether to save the project, is the person's: it is
   * reported and never answered.
   */
  async close(target: Target = {}, timeoutMs = 15_000): Promise<Closed> {
    const at = await this.locate(target);
    const name = at.window.name;
    await this.alone(at, "close");
    await this.osa.call("close-window", [at.pid, name]);
    const deadline = this.runner.now() + timeoutMs;
    for (;;) {
      await this.runner.sleep(this.opts.pollMs);
      const still = (await this.instances()).find((i) => i.pid === at.pid);
      if (still === undefined || still.windows.length === 0)
        return { pid: at.pid, window: name, closed: true };
      const asking = still.windows.map((w) => w.name).filter((n) => n !== name);
      if (asking.length > 0) {
        throw new BsmError(
          "DIALOG",
          `Bambu Studio asks something before closing "${name}": ${JSON.stringify(asking)}`,
          "That question is the person's: ask them to answer it in Bambu Studio.",
        );
      }
      if (this.runner.now() >= deadline) {
        throw new BsmError(
          "TIMEOUT",
          `the window "${name}" did not close`,
          "Bambu Studio may be asking something, such as whether to save the project: look at its window.",
        );
      }
    }
  }

  /**
   * A screenshot of (part of) one of Bambu Studio's windows. A screenshot reads the screen, so the window
   * is brought forward first when it isn't shown whole: in Stage Manager's side strip, hidden, or under
   * another app.
   */
  private async shot(pid: number, window: string, rect: Rect): Promise<string> {
    const { shown } = await this.osa.call<{ raised: boolean; shown: boolean }>("reveal", [pid, window]);
    if (!shown) {
      throw new BsmError(
        "HIDDEN",
        `Bambu Studio's window "${window}" is not on screen`,
        "Bring it forward: it may be minimized, or on a display that is off or asleep.",
      );
    }
    return this.screen.capture(rect);
  }

  private async topStrip(at: Located): Promise<{ path: string; items: OcrItem[] }> {
    const { window } = at;
    const path = await this.shot(at.pid, window.name, {
      x: window.x,
      y: window.y,
      w: window.w,
      h: TOP_STRIP,
    });
    return { path, items: await this.screen.ocr(path) };
  }

  /**
   * The Print plate button's label in the top strip, if it's enabled, which it is once the plate is sliced.
   * Its colour is read just right of the label, inside the button: over the label itself the white letters
   * wash it out. A disabled button's grey label isn't recognized at all.
   */
  private async printButton(at: Located): Promise<OcrItem | null> {
    const strip = await this.topStrip(at);
    const label = strip.items.find((i) => clean(i.t) === "Print plate");
    if (label === undefined) return null;
    const beside = { x: label.x + label.w + 0.002, y: label.y, w: 0.005, h: label.h };
    return isGreen(await this.screen.colour(strip.path, beside)) ? label : null;
  }

  private async sliced(at: Located): Promise<boolean> {
    return (await this.printButton(at)) !== null;
  }

  async slice(target: Target = {}): Promise<Shot> {
    const at = await this.locate(target);
    // ⌘R slices from the Prepare or Preview tab. The Device tab, where status, snapshot and preview leave the
    // window, has no Print plate button to wait for, so slicing from it timed out (found 2026-12-02). Unless
    // the strip shows Slice plate, the Prepare tab is shown first, and before that click any dialog refuses.
    await this.alone(at, "slice");
    const strip = await this.topStrip(at);
    if (!strip.items.some((i) => clean(i.t) === "Slice plate")) await this.showTab(at, "Prepare", strip);
    await this.osa.call("keystroke", [at.pid, at.window.name, "r", "command"]);
    const deadline = this.runner.now() + this.opts.sliceTimeoutMs;
    for (;;) {
      await this.runner.sleep(this.opts.pollMs);
      if (await this.sliced(at)) break;
      if (this.runner.now() >= deadline) {
        throw new BsmError(
          "TIMEOUT",
          "the plate did not finish slicing",
          "Look at the window: slicing may have failed.",
        );
      }
    }
    return { pid: at.pid, window: at.window.name, image: await this.shot(at.pid, at.window.name, at.window) };
  }

  /** The Device tab, shown if it isn't already: by its label in the tab strip, so nothing else is clicked. */
  private async deviceView(at: Located): Promise<{ path: string; items: OcrItem[] }> {
    const look = async () => {
      const path = await this.shot(at.pid, at.window.name, at.window);
      return { path, items: await this.screen.ocr(path) };
    };
    const first = await look();
    if (first.items.some((i) => clean(i.t) === "Printing Progress" || clean(i.t) === "Camera")) return first;
    await this.showTab(at, "Device");
    return look();
  }

  /** One click on something read in the window's top strip, at its centre. */
  private async clickInStrip(at: Located, item: OcrItem): Promise<void> {
    const { window } = at;
    const point = centre({ x: window.x, y: window.y, w: window.w, h: TOP_STRIP }, item);
    await this.osa.call("click", [
      at.pid,
      window.name,
      window.x,
      window.y,
      window.w,
      window.h,
      point.x,
      point.y,
    ]);
  }

  /** A tab of the window, shown by clicking its label in the tab strip (read now, or just read), so nothing
   * else is clicked. */
  private async showTab(at: Located, name: string, read?: { items: OcrItem[] }): Promise<void> {
    const strip = read ?? (await this.topStrip(at));
    const tab = labelIn(strip.items, name);
    if (tab === undefined) {
      throw new BsmError(
        "NOT_FOUND",
        `cannot find the ${name} tab`,
        "Bambu Studio must be in English (see doctor), and its window must show the project with its tabs.",
      );
    }
    await this.clickInStrip(at, tab);
    await this.runner.sleep(1_500);
  }

  async status(target: Target = {}): Promise<StatusResult> {
    const at = await this.locate(target);
    const view = await this.deviceView(at);
    return { pid: at.pid, status: parseDevice(view.items), image: view.path };
  }

  /** The camera view's box on the Device tab: between its label, the Control panel and the progress panel. */
  private cameraBox(items: readonly OcrItem[]): Box {
    const camera = items.find((i) => clean(i.t) === "Camera");
    if (camera === undefined)
      throw new BsmError("NOT_FOUND", "cannot find the camera view on the Device tab");
    const control = items.find((i) => clean(i.t) === "Control");
    const progress = items.find((i) => clean(i.t) === "Printing Progress");
    const top = camera.y + camera.h + 0.005;
    return {
      x: camera.x,
      y: top,
      w: (control?.x ?? 0.66) - camera.x - 0.01,
      h: (progress?.y ?? 0.56) - top - 0.02,
    };
  }

  async snapshot(target: Target = {}): Promise<SnapshotResult> {
    const at = await this.locate(target);
    let view = await this.deviceView(at);
    let box = this.cameraBox(view.items);
    // Bambu Studio closes the live view after a while, and otherwise shows an old still: press its play
    // button, in the middle of the camera view, and give the stream a moment.
    if (view.items.some((i) => /Temporarily closed|Non-live image/i.test(i.t))) {
      const { window } = at;
      const point = centre(window, box);
      await this.osa.call("click", [
        at.pid,
        window.name,
        window.x,
        window.y,
        window.w,
        window.h,
        point.x,
        point.y,
      ]);
      await this.runner.sleep(6_000);
      view = await this.deviceView(at);
      box = this.cameraBox(view.items);
    }
    return {
      pid: at.pid,
      capturedAt: parseDevice(view.items).cameraCapturedAt,
      image: await this.screen.crop(view.path, box),
    };
  }

  private statePath(token: string): string {
    return join(this.opts.stateDir, `preview-${token}.json`);
  }

  async preview(target: Target = {}): Promise<Preview> {
    const at = await this.locate(target);
    // The printer first, before anything that could lead to a send. The send dialog is modal and would
    // hide the Device tab, so an open one is closed (nothing is sent by closing it) and opened again below.
    const open = (await this.instances())
      .find((i) => i.pid === at.pid)
      ?.windows.some((w) => w.name === SEND_DIALOG);
    if (open === true) await this.osa.call("close-window", [at.pid, SEND_DIALOG]);
    const printer = parseDevice((await this.deviceView(at)).items);
    if (BUSY.has(printer.state)) throw busyError(printer);

    // The button, not its shortcut: in the Preview tab ⌘⇧G also reaches Bambu Studio's ⇧G, "Jump to
    // Layer", whose box then stays open over the plate (found 2026-12-01).
    let label = await this.printButton(at);
    if (label === null) {
      // The Device tab, which the check above just showed, has no Print plate button.
      await this.showTab(at, "Preview");
      label = await this.printButton(at);
    }
    if (label === null) {
      throw new BsmError(
        "NOT_READY",
        "the Print plate button is not enabled",
        "Slice the plate first (slice).",
      );
    }
    await this.clickInStrip(at, label);
    const waited = await this.osa.call<{ done: boolean; window: WindowInfo | null }>("wait-window", [
      at.pid,
      SEND_DIALOG,
      "appear",
      15,
    ]);
    if (!waited.done || waited.window === null) {
      throw new BsmError(
        "TIMEOUT",
        "the Send print job dialog did not open",
        "Slice the plate first (slice).",
      );
    }
    const rect: Rect = { x: waited.window.x, y: waited.window.y, w: waited.window.w, h: waited.window.h };
    const image = await this.shot(at.pid, SEND_DIALOG, rect);
    const dialog = parseSendDialog(await this.screen.ocr(image));
    const token = `${at.pid}-${this.runner.now().toString(36)}`;
    const stored: StoredPreview = {
      token,
      pid: at.pid,
      rect,
      dialog,
      at: this.runner.now(),
      printer: printer.state,
    };
    await this.runner.writeText(this.statePath(token), JSON.stringify(stored));
    return { token, pid: at.pid, dialog, image };
  }

  async cancel(target: Target = {}): Promise<{ closed: boolean }> {
    const at = await this.locate(target);
    return this.osa.call<{ closed: boolean }>("close-window", [at.pid, SEND_DIALOG]);
  }

  private async loadPreview(token: string): Promise<StoredPreview> {
    const path = this.statePath(token);
    if (!/^[\w-]+$/.test(token) || !this.runner.exists(path)) {
      throw new BsmError("STALE", "unknown or used preview token", "Run preview again.");
    }
    const stored = JSON.parse(await this.runner.readText(path)) as StoredPreview;
    if (this.runner.now() - stored.at > this.opts.previewTtlMs) {
      await this.runner.remove(path);
      throw new BsmError("STALE", "the preview is too old", "Run preview again.");
    }
    // Only a preview that found the printer free can lead to a send. Preview refuses otherwise, so this
    // catches a state file from an older version or written by hand.
    if (stored.printer === undefined || BUSY.has(stored.printer)) {
      await this.runner.remove(path);
      throw new BsmError(
        "PRINTER_BUSY",
        "this preview didn't find the printer free",
        "Nothing is sent while a print runs. Wait until it finishes (status), then preview again.",
      );
    }
    return stored;
  }

  async send(request: SendRequest): Promise<SendResult> {
    const stored = await this.loadPreview(request.token);
    const pid = stored.pid;
    const dialogWindow = (await this.instances())
      .find((i) => i.pid === pid)
      ?.windows.find((w) => w.name === SEND_DIALOG);
    if (dialogWindow === undefined || !sameRect(dialogWindow, stored.rect)) {
      throw new BsmError(
        "STALE",
        "the Send print job dialog closed or moved since the preview",
        "Run preview again.",
      );
    }

    // Read the dialog again, now, and send only what was previewed and expected.
    const image = await this.shot(pid, SEND_DIALOG, stored.rect);
    const dialog = parseSendDialog(await this.screen.ocr(image));
    const changed = diffDialogs(stored.dialog, dialog);
    if (changed.length > 0)
      throw new BsmError("MISMATCH", `the dialog changed since the preview: ${changed.join("; ")}`);
    const failed = unmet(dialog, request.expect ?? {});
    if (failed.length > 0)
      throw new BsmError("MISMATCH", `the dialog is not what was expected: ${failed.join("; ")}`);
    if (dialog.notices.length > 0) {
      throw new BsmError("NOT_READY", `the dialog shows a problem: ${dialog.notices.join(" / ")}`);
    }
    if (dialog.send === null) throw new BsmError("NOT_FOUND", "cannot find the Send button");
    if (!isGreen(await this.screen.colour(image, dialog.send))) {
      throw new BsmError(
        "NOT_READY",
        "the Send button is disabled",
        "Bambu Studio says the printer can't take this job now.",
      );
    }

    if (request.confirm === false) {
      if (!this.opts.allowUnconfirmed) {
        throw new BsmError(
          "USAGE",
          "sending without the confirmation dialog is turned off",
          "A person can allow it: the CLI's --yes, or BAMBU_STUDIO_MCP_ALLOW_UNCONFIRMED=1 in the server's environment.",
        );
      }
    } else {
      const fil = dialog.filaments.map((f) => `${f.material} from ${f.slot}`).join(", ");
      const question = `Send "${dialog.job}" to ${dialog.printer}?\n\n${dialog.duration}, ${dialog.grams} g, ${fil}, ${dialog.plate}.\n\nOnly if the bed is clear.`;
      if (!(await askToSend(this.runner, question)))
        throw new BsmError("DECLINED", "not sent: the person at the Mac said no");
    }

    // One click, never retried: a second click could send a second job.
    await this.runner.remove(this.statePath(request.token));
    const point = centre(stored.rect, dialog.send);
    const r = stored.rect;
    await this.osa.call("click", [pid, SEND_DIALOG, r.x, r.y, r.w, r.h, point.x, point.y]);

    const closed = await this.osa.call<{ done: boolean }>("wait-window", [pid, SEND_DIALOG, "vanish", 90]);
    if (!closed.done) {
      const after = await this.shot(pid, SEND_DIALOG, stored.rect);
      const notices = (await this.screen.ocr(after)).map((i) => clean(i.t)).filter((t) => t !== "");
      return { result: "not-sent", job: dialog.job, notices, status: null, image: after };
    }
    await this.runner.sleep(3_000);
    const { status, image: shot } = await this.status({ pid });
    const started =
      sameJob(status.job, dialog.job) && (status.state === "printing" || status.state === "preparing");
    return { result: started ? "started" : "unconfirmed", job: dialog.job, notices: [], status, image: shot };
  }

  async doctor(): Promise<Doctor> {
    const warnings: string[] = [];
    const macos = (await this.runner.exec("sw_vers", ["-productVersion"])).trim();
    const installed = this.runner.exists(this.opts.studioApp);
    const version = installed
      ? (
          await this.runner.exec("defaults", [
            "read",
            `${this.opts.studioApp}/Contents/Info.plist`,
            "CFBundleShortVersionString",
          ])
        ).trim()
      : null;
    if (!installed) warnings.push(`Bambu Studio is not at ${this.opts.studioApp}.`);
    else if (!(TESTED.studio as readonly string[]).includes(version as string)) {
      warnings.push(`Bambu Studio ${version} is untested (tested: ${TESTED.studio.join(", ")}).`);
    }
    if (!(TESTED.macos as readonly string[]).includes(macos)) {
      warnings.push(`macOS ${macos} is untested (tested: ${TESTED.macos.join(", ")}).`);
    }
    const permissions = await this.osa.call<{ accessibility: boolean; screenRecording: boolean }>(
      "permissions",
    );
    if (!permissions.accessibility)
      warnings.push("Accessibility is not allowed for this app: it cannot drive Bambu Studio.");
    if (!permissions.screenRecording)
      warnings.push("Screen Recording is not allowed for this app: it cannot read Bambu Studio.");
    const instances = permissions.accessibility ? await this.instances() : [];
    if (instances.length > 1)
      warnings.push(
        "Several instances are open: pass pid or project to each command, and close the projects you're done with (close).",
      );
    return {
      macos,
      studio: { installed, version },
      permissions,
      instances: instances.map((i) => ({ pid: i.pid, windows: i.windows.map((w) => w.name) })),
      tested: TESTED,
      warnings,
    };
  }
}
