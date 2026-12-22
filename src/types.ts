/** A rectangle on screen, in points, origin at the top-left of the main display (macOS's global space). */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A box inside an image, normalized to 0..1, origin top-left. */
export type Box = Rect;

/** One line of recognized text and its box in the image. */
export interface OcrItem extends Box {
  t: string;
}

export interface WindowInfo extends Rect {
  name: string;
}

/** One Bambu Studio process. Bambu Studio runs one per open project. */
export interface Instance {
  pid: number;
  frontmost: boolean;
  windows: WindowInfo[];
}

/** Which instance to act on: by pid, or by its project's window title. Neither, when only one is running. */
export interface Target {
  pid?: number | undefined;
  project?: string | undefined;
}

export interface Filament {
  nozzle: "main" | "auxiliary";
  material: string;
  slot: string;
}

/** What the "Send print job" dialog says, read from a screenshot of it. */
export interface SendDialog {
  job: string | null;
  duration: string | null;
  seconds: number | null;
  grams: number | null;
  printer: string | null;
  model: string | null;
  plate: string | null;
  filaments: Filament[];
  notices: string[];
  /** What it says between its print options and its Send button (its orange notes), each note whole. */
  messages: string[];
  /** Where its Send button is, in the dialog's own normalized box; null when it can't be seen. */
  send: Box | null;
}

export type PrinterState =
  | "printing"
  | "preparing"
  | "paused"
  | "finished"
  | "canceled"
  | "failed"
  | "idle"
  | "unknown";

/** What the Device tab says, read from a screenshot of it. */
export interface DeviceStatus {
  printer: string | null;
  state: PrinterState;
  job: string | null;
  stage: string | null;
  percent: number | null;
  layer: { current: number; total: number } | null;
  remaining: string | null;
  /** As shown, "00:34"; "00:34 +1" when Bambu Studio's badge says it falls on the next day. */
  finish: string | null;
  /** What the Device tab says paused the print ("Paused (filament ran out)"), when it says; null otherwise. */
  pauseReason: string | null;
  /** True when the camera shows live video, false when it shows an older still or its view is closed. */
  cameraLive: boolean | null;
  /** When the camera's still was taken, "2026-12-02 17:36:22", in the app's local time. */
  cameraCapturedAt: string | null;
}

/** One AMS slot as the Device tab draws it. */
export interface AmsSlot {
  /** "A1" to "A4" (another unit's letter when the panel shows another), a lone letter for a one-slot AMS HT's slot
   * ("A": an X2D's auxiliary nozzle), or "Ext". */
  slot: string;
  /** The material as written on the slot, "PLA", "PETG"; "?" when Bambu Studio doesn't know it; "EMPTY" when nothing
   * is loaded. */
  material: string;
  /** The slot's colour, "#F8F5F3", sampled from its swatch. A transparent filament's checkerboard reads as grey; an
   * empty slot's blank swatch reads as its own colour, which is no filament's. */
  colour: string;
}

/** The AMS panel of the Device tab. */
export interface Ams {
  slots: AmsSlot[];
  /** The AMS's humidity, in percent, when it reads cleanly. */
  humidity: number | null;
  /** The slots whose path to a nozzle is drawn bold: the filament in that nozzle. Empty when none is. */
  feeding: string[];
}

/** One heater's temperature on the Device tab's Control panel, in °C. */
export interface Temperature {
  /** "nozzle L", "nozzle R", "bed", "chamber"; "heater 1" and so on in a layout not known. */
  name: string;
  current: number;
  target: number;
}

/**
 * Where a field of `status` came from: Bambu Studio's accessibility tree ("ax"), text recognition of the window
 * ("ocr"), sampled pixels ("pixels"), two of them together ("ax+ocr", "ax+pixels"), or nothing ("none").
 */
export type Source = "ax" | "ocr" | "pixels" | "ax+ocr" | "ax+pixels" | "none";

/** Each field's source in a status. */
export interface StatusSources {
  status: Record<keyof DeviceStatus, Source>;
  /** The slots' names and materials, their colours (always sampled), the humidity and the feeding slots. */
  ams: { slots: Source; colours: Source; humidity: Source; feeding: Source };
  temperatures: Source;
}

/** What a send must find in the dialog. Strings match case-insensitively as substrings; lists exactly. */
export interface Expect {
  job?: string | undefined;
  printer?: string | undefined;
  plate?: string | undefined;
  /** As the dialog shows it, e.g. "3h37m"; spaces don't count. */
  duration?: string | undefined;
  /** Within half a gram of the dialog's. */
  grams?: number | undefined;
  slots?: string[] | undefined;
  materials?: string[] | undefined;
}

/** A static text or button in one of Bambu Studio's web pages, read from accessibility: exact text, global points. */
export interface WebItem extends Rect {
  role: "text" | "button";
  t: string;
}

/** One web page in a window (the Home tab's menu is named "homepage"), with what it shows in document order. */
export interface WebArea extends Rect {
  name: string;
  items: WebItem[];
}

/** One print in Bambu Studio's Print History, as its card shows it. */
export interface HistoryEntry {
  title: string;
  /** Sliced from a project of your own (the card's "Gcode" badge); false for a MakerWorld model's profile. */
  own: boolean;
  /** The print time as shown: "1.1h", "30min", "16s". */
  duration: string;
  printer: string;
  /** "Plate 1", or "Plate 2 - 1x2" with the plate's name. */
  plate: string;
  /** When it started, as shown, "2026-12-02 10:12" (the app's local time). */
  started: string;
  /** "success", "canceled", "printing" or "failed"; null when the card shows none. */
  result: string | null;
}
