// argv: path to a PNG, then one or more boxes, each normalized to the image: x, y, w, h (origin top-left).
// The average colour of each box, 0..255 per channel, sampled on a 12 by 6 grid: a list, one per box. The image
// is read once for all of them. Read-only.
function run(argv) {
  let data = $.NSData.dataWithContentsOfFile(argv[0]);
  let rep = $.NSBitmapImageRep.imageRepWithData(data);
  if (!rep || rep.isNil()) throw new Error(`BSM_IMAGE: cannot read ${argv[0]}`);
  let W = rep.pixelsWide;
  let H = rep.pixelsHigh;
  let out = [];
  for (let k = 1; k + 3 < argv.length; k += 4) {
    let bx = parseFloat(argv[k]) * W;
    let by = parseFloat(argv[k + 1]) * H;
    let bw = parseFloat(argv[k + 2]) * W;
    let bh = parseFloat(argv[k + 3]) * H;
    let sum = [0, 0, 0];
    let n = 0;
    for (let i = 0; i < 12; i++) {
      for (let j = 0; j < 6; j++) {
        let px = Math.min(W - 1, Math.max(0, Math.round(bx + ((i + 0.5) * bw) / 12)));
        let py = Math.min(H - 1, Math.max(0, Math.round(by + ((j + 0.5) * bh) / 6)));
        let c = rep.colorAtXY(px, py).colorUsingColorSpace($.NSColorSpace.sRGBColorSpace);
        sum[0] += c.redComponent * 255;
        sum[1] += c.greenComponent * 255;
        sum[2] += c.blueComponent * 255;
        n++;
      }
    }
    out.push(sum.map((s) => Math.round(s / n)));
  }
  return emit(out);
}
