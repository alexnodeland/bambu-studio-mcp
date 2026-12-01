// argv: pid, window name. Closes that window with its own close button, which in a dialog means
// "dismiss without acting".
function run(argv) {
  let proc = studioProcess(parseInt(argv[0], 10));
  let w = findWindow(proc, argv[1]);
  if (!w) return emit({ closed: false, reason: "not open" });
  w.buttons.whose({ subrole: "AXCloseButton" })[0].click();
  return emit({ closed: true });
}
