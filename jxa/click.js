// argv: pid, window name, its expected x, y, w, h, then the point px, py (global, in points).
// One mouse click inside a window, and only if the window is still exactly where the caller saw it,
// so a moved or resized window cannot turn the click into a click on something else.
function run(argv) {
  let proc = studioProcess(parseInt(argv[0], 10));
  let w = findWindow(proc, argv[1]);
  if (!w) throw new Error(`BSM_WINDOWS: the window '${argv[1]}' is not open`);
  let info = windowInfo(w);
  let want = [argv[2], argv[3], argv[4], argv[5]].map(parseFloat);
  if (info.x !== want[0] || info.y !== want[1] || info.w !== want[2] || info.h !== want[3]) {
    throw new Error("BSM_MOVED: the window moved since it was read; read it again");
  }
  let px = parseFloat(argv[6]);
  let py = parseFloat(argv[7]);
  if (px < info.x || px > info.x + info.w || py < info.y || py > info.y + info.h) {
    throw new Error("BSM_OUTSIDE: the point is outside the window");
  }
  bringToFront(proc);
  postClick(px, py);
  return emit({ clicked: true });
}
