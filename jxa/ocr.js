// argv: path to a PNG. Text in the image by macOS's own Vision framework: one item per line, with its
// box normalized to the image (0..1, origin top-left). Read-only.
function run(argv) {
  let url = $.NSURL.fileURLWithPath(argv[0]);
  let req = $.VNRecognizeTextRequest.alloc.init;
  req.recognitionLevel = $.VNRequestTextRecognitionLevelAccurate;
  req.usesLanguageCorrection = false;
  let handler = $.VNImageRequestHandler.alloc.initWithURLOptions(url, $());
  if (!handler.performRequestsError($([req]), null)) throw new Error("BSM_OCR: text recognition failed");
  let res = req.results;
  let out = [];
  for (let i = 0; i < res.count; i++) {
    let o = res.objectAtIndex(i);
    let c = o.topCandidates(1).objectAtIndex(0);
    let b = o.boundingBox;
    out.push({
      t: c.string.js,
      x: b.origin.x,
      y: 1 - b.origin.y - b.size.height,
      w: b.size.width,
      h: b.size.height,
    });
  }
  return emit(out);
}
