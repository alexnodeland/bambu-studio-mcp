// argv: pid, window name. Makes sure that window is shown on screen, at its own size and place, with no
// other app's window over it, and raises it if it isn't. Every screenshot the tool reads starts here: a
// window in Stage Manager's side strip, on a display that's asleep, or under another app would otherwise
// give a picture of something else. Changes only which window is in front.

// The window server's view of every window, as plain objects.
function serverWindows(option, relativeTo) {
  let list = ObjC.castRefToObject($.CGWindowListCopyWindowInfo(option, relativeTo));
  let out = [];
  for (let i = 0; i < list.count; i++) {
    let w = list.objectAtIndex(i);
    let b = ObjC.deepUnwrap(w.objectForKey("kCGWindowBounds")) || {};
    out.push({
      id: ObjC.unwrap(w.objectForKey("kCGWindowNumber")),
      pid: ObjC.unwrap(w.objectForKey("kCGWindowOwnerPID")),
      name: ObjC.unwrap(w.objectForKey("kCGWindowName")) || "",
      layer: ObjC.unwrap(w.objectForKey("kCGWindowLayer")),
      alpha: ObjC.unwrap(w.objectForKey("kCGWindowAlpha")),
      onscreen: ObjC.unwrap(w.objectForKey("kCGWindowIsOnscreen")) === true,
      x: b.X,
      y: b.Y,
      w: b.Width,
      h: b.Height,
    });
  }
  return out;
}

function near(a, b) {
  return Math.abs(a - b) <= 2;
}

function overlaps(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

// Shown: the window server draws it where and as large as System Events says it is (in Stage Manager's
// strip it is a small thumbnail), and no other app's window at or below its own layer lies over any part of it.
// Any layer: a modal dialog such as "Send print job" is on layer 8, not the normal windows' 0 (found
// 2026-12-01: matching only layer 0 called that dialog hidden). Menus, the Dock and the menu bar sit on higher
// layers and don't count as covering it.
function shown(pid, ax) {
  let all = serverWindows($.kCGWindowListOptionAll, 0);
  let mine = all.find(
    (w) =>
      w.pid === pid &&
      w.name === ax.name &&
      w.layer >= 0 &&
      w.onscreen &&
      near(w.x, ax.x) &&
      near(w.y, ax.y) &&
      near(w.w, ax.w) &&
      near(w.h, ax.h),
  );
  if (!mine) return false;
  let above = serverWindows($.kCGWindowListOptionOnScreenAboveWindow, mine.id);
  return !above.some(
    (w) => w.pid !== pid && w.layer >= 0 && w.layer <= mine.layer && w.alpha > 0 && overlaps(w, mine),
  );
}

function axWindow(proc, name) {
  return windowList(proc).find((w) => w.name === name) || null;
}

function run(argv) {
  let pid = Number(argv[0]);
  let name = argv[1];
  let proc = studioProcess(pid);
  let ax = axWindow(proc, name);
  let win = findWindow(proc, name);
  if (ax === null || win === null) throw new Error(`BSM_WINDOWS: Bambu Studio shows no window '${name}'`);
  if (shown(pid, ax)) return emit({ raised: false, shown: true });
  proc.frontmost = true;
  try {
    win.actions.byName("AXRaise").perform();
  } catch (e) {}
  for (let i = 0; i < 30; i++) {
    delay(0.1);
    ax = axWindow(proc, name) || ax;
    if (shown(pid, ax)) return emit({ raised: true, shown: true });
  }
  return emit({ raised: true, shown: false });
}
