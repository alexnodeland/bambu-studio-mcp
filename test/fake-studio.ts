import type { CameraRequest, CameraResult } from "../src/camera.js";
import type { ProjectMatches, ProjectQuery } from "../src/projects.js";
import type {
  Closed,
  DownloadRequest,
  DownloadResult,
  HistoryQuery,
  HistoryResult,
  MakerWorldRead,
  Opened,
  Preview,
  PreviewOptions,
  SendRequest,
  SendResult,
  SlotColour,
  StatusResult,
  StudioLike,
} from "../src/studio.js";
import { TESTED } from "../src/studio.js";
import type { DeviceStatus, Instance, StatusSources, Target } from "../src/types.js";

const status: DeviceStatus = {
  printer: "Workshop X2D",
  state: "idle",
  job: null,
  stage: null,
  percent: null,
  layer: null,
  remaining: null,
  finish: null,
  pauseReason: null,
  cameraLive: null,
  cameraCapturedAt: null,
};

const camera = { live: null, capturedAt: null, ageSeconds: null, note: "" };

const sources: StatusSources = {
  status: {
    printer: "ocr",
    state: "ax",
    job: "ax",
    stage: "ax",
    percent: "ax",
    layer: "ax",
    remaining: "ax",
    finish: "ax",
    pauseReason: "ax",
    cameraLive: "none",
    cameraCapturedAt: "none",
  },
  ams: { slots: "none", colours: "none", humidity: "none", feeding: "none" },
  temperatures: "none",
};

/** A Studio that records what it was asked and answers fixed values, or throws `failWith` for any method. */
export class FakeStudio implements StudioLike {
  readonly calls: Array<{ method: string; arg: unknown }> = [];
  failWith: unknown = null;

  private note(method: string, arg?: unknown): void {
    this.calls.push({ method, arg });
    if (this.failWith !== null) throw this.failWith;
  }

  async doctor() {
    this.note("doctor");
    return {
      macos: "27.2.1",
      studio: { installed: true, version: "02.09.02.62" },
      permissions: { accessibility: true, screenRecording: true },
      instances: [],
      tested: TESTED,
      warnings: [],
    };
  }

  async instances(): Promise<Instance[]> {
    this.note("instances");
    return [{ pid: 11, frontmost: false, windows: [{ name: "plate", x: 0, y: 0, w: 10, h: 10 }] }];
  }

  async open(file: string): Promise<Opened> {
    this.note("open", file);
    return { pid: 11, window: { name: "plate", x: 0, y: 0, w: 10, h: 10 }, reused: false };
  }

  async slice(target?: Target) {
    this.note("slice", target);
    return { pid: 11, window: "plate", image: "/shot/slice.png" };
  }

  async status(target?: Target): Promise<StatusResult> {
    this.note("status", target);
    return { pid: 11, status, ams: null, temperatures: [], camera, sources, image: "/shot/status.png" };
  }

  async snapshot(target?: Target) {
    this.note("snapshot", target);
    return {
      pid: 11,
      capturedAt: null,
      camera,
      play: { pressed: false, why: "" },
      image: "/shot/camera.png",
    };
  }

  async preview(target?: Target, options?: PreviewOptions): Promise<Preview> {
    this.note("preview", options === undefined ? target : { target, options });
    return {
      token: "11-abc",
      pid: 11,
      image: "/shot/dialog.png",
      dialog: {
        job: "plate",
        duration: "1h",
        seconds: 3600,
        grams: 10,
        printer: "Workshop X2D",
        model: null,
        plate: null,
        filaments: [],
        notices: [],
        messages: [],
        send: null,
      },
    };
  }

  async slotColour(slot: string, target?: Target): Promise<SlotColour> {
    this.note("slotColour", { slot, target });
    return { pid: 11, slot, material: "PLA", colour: "#F8F5F3", near: [], note: "" };
  }

  async camera(request?: CameraRequest): Promise<CameraResult> {
    this.note("camera", request);
    return {
      host: "192.0.2.10",
      frames: [
        { capturedAt: "2026-12-02 18:40:12", image: "/frames/1.jpg" },
        { capturedAt: "2026-12-02 18:40:42", image: "/frames/2.jpg" },
      ],
      stopped: null,
      note: "",
    };
  }

  async send(request: SendRequest): Promise<SendResult> {
    this.note("send", request);
    return { result: "started", job: "plate", notices: [], status, image: "/shot/after.png" };
  }

  async cancel(target?: Target) {
    this.note("cancel", target);
    return { closed: true };
  }

  async history(target?: Target, query?: HistoryQuery): Promise<HistoryResult> {
    this.note("history", { target, query });
    return { pid: 11, total: 0, complete: true, matched: 0, entries: [] };
  }

  async findProject(query: ProjectQuery): Promise<ProjectMatches> {
    this.note("findProject", query);
    return {
      job: query.job,
      candidates: [
        { file: "/p/plate.3mf", match: "exact", modified: "2026-12-01T10:00:00.000Z", recent: true },
      ],
      missing: [],
      searched: { recent: "/conf", folders: [] },
    };
  }

  async makerWorld(target?: Target): Promise<MakerWorldRead> {
    this.note("makerWorld", target);
    return { pid: 11, model: null, note: "No model's page is open.", image: "/shot/makerworld.png" };
  }

  async download(request: DownloadRequest): Promise<DownloadResult> {
    this.note("download", request);
    return {
      pid: 11,
      result: "opened",
      file: "/dl/reel.3mf",
      window: "reel",
      dialogs: [],
      seen: ["reel"],
      newInstances: [],
      image: "/shot/downloaded.png",
    };
  }

  async close(target?: Target): Promise<Closed> {
    this.note("close", target);
    return { pid: 11, window: "plate", closed: true };
  }

  async base64(path: string): Promise<string> {
    return Buffer.from(path).toString("base64");
  }
}
