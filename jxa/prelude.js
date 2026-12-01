// Shared by every script in jxa/: src/osa.ts prepends this file to the script it runs.
// This is JavaScript for Automation, run by `osascript -l JavaScript`, not Node. Each script ends in
// a `run(argv)` that returns one JSON string. Errors are thrown as "BSM_<CODE>: message"; src/errors.ts
// turns them into BsmError.
ObjC.import("CoreGraphics");
ObjC.import("AppKit");
ObjC.import("Vision");
ObjC.bindFunction("CGPreflightScreenCaptureAccess", ["bool", []]);

let SE = Application("System Events");

// The pids of every Bambu Studio process. Read as one property of the whole collection: a list of
// the processes themselves would come back as references by name, and with several instances open
// (one per project, all named BambuStudio) every reference resolves to the first.
function studioPids() {
  return SE.processes.whose({ name: "BambuStudio" }).unixId();
}

// One process by its pid, as a reference that stays on that pid.
function studioProcess(pid) {
  let proc = SE.processes.whose({ unixId: pid })[0];
  let ok = false;
  try {
    ok = proc.exists() && proc.name() === "BambuStudio";
  } catch (e) {}
  if (!ok) throw new Error(`BSM_NO_PROCESS: Bambu Studio process ${pid} is not running`);
  return proc;
}

function windowInfo(w) {
  let info = { name: "", x: 0, y: 0, w: 0, h: 0 };
  try {
    info.name = w.name() || "";
  } catch (e) {}
  try {
    let p = w.position();
    let s = w.size();
    info.x = p[0];
    info.y = p[1];
    info.w = s[0];
    info.h = s[1];
  } catch (e) {}
  return info;
}

// Windows are read as properties of the whole collection (proc.windows.name()) and reached by index
// (proc.windows[i]): a list from proc.windows() holds references by name, which land in whichever
// Bambu Studio instance comes first.
function windowList(proc) {
  let names = [];
  let pos = [];
  let size = [];
  try {
    names = proc.windows.name();
    pos = proc.windows.position();
    size = proc.windows.size();
  } catch (e) {}
  return names.map((n, i) => {
    let p = pos[i] || [0, 0];
    let s = size[i] || [0, 0];
    return { name: n || "", x: p[0], y: p[1], w: s[0], h: s[1] };
  });
}

function findWindow(proc, name) {
  let names = [];
  try {
    names = proc.windows.name();
  } catch (e) {}
  let i = names.indexOf(name);
  return i < 0 ? null : proc.windows[i];
}

// Keystrokes go to whatever is frontmost, so nothing is typed until this process is.
function bringToFront(proc) {
  proc.frontmost = true;
  for (let i = 0; i < 30; i++) {
    if (proc.frontmost()) return;
    delay(0.1);
  }
  throw new Error("BSM_FOCUS: could not bring Bambu Studio to the front");
}

function expectOnly(proc, name) {
  let ws = windowList(proc);
  if (ws.length !== 1 || ws[0].name !== name) {
    let names = ws.map((w) => w.name);
    throw new Error(`BSM_WINDOWS: expected only the window '${name}', found ${JSON.stringify(names)}`);
  }
  return ws[0];
}

// A real mouse click, through Quartz: Bambu Studio draws its own controls, which take no AXPress.
function postClick(x, y) {
  let pt = $.CGPointMake(x, y);
  $.CGEventPost(
    $.kCGHIDEventTap,
    $.CGEventCreateMouseEvent(null, $.kCGEventMouseMoved, pt, $.kCGMouseButtonLeft),
  );
  delay(0.1);
  $.CGEventPost(
    $.kCGHIDEventTap,
    $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseDown, pt, $.kCGMouseButtonLeft),
  );
  delay(0.08);
  $.CGEventPost(
    $.kCGHIDEventTap,
    $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseUp, pt, $.kCGMouseButtonLeft),
  );
}

function emit(value) {
  return JSON.stringify(value);
}
