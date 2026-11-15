// node silhouette.cjs <views.json> <view> <list> <v0> <v1> [threshold]: a flat picture's silhouette runs in metres.
// views.json (outside the repository): { view: { file, origin: [px, py], mpp } }. above: per z, runs of x;
// left, front, back: per value along the picture's horizontal axis, runs along its vertical axis.
const sharp = require("sharp");
const V = {
  above: { sx: 1, sy: 1 },
  left: { sx: -1, sy: -1 },
  front: { sx: 1, sy: -1 },
  back: { sx: -1, sy: -1 },
};
const [viewsFile, view, list, a0, a1, th] = process.argv.slice(2);
const vw = JSON.parse(require("fs").readFileSync(viewsFile, "utf8"))[view];
const v = { ...V[view], o: vw.origin, mpp: vw.mpp };
const thr = +(th ?? 30);
(async () => {
  const { data, info } = await sharp(
    JSON.parse(require("fs").readFileSync(viewsFile, "utf8"))[view].file,
  )
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const lum = (x, y) => {
    x = Math.round(x);
    y = Math.round(y);
    if (x < 0 || y < 0 || x >= info.width || y >= info.height) return 0;
    const i = (y * info.width + x) * 3;
    return (data[i] + data[i + 1] + data[i + 2]) / 3;
  };
  // above: the fixed value is z (picture row), runs along x; others: fixed is the horizontal axis value, runs along vertical
  for (const w of list.split(",").map(Number)) {
    const runs = [];
    let on = null;
    const st = v.mpp / 2;
    const lo = Math.min(+a0, +a1),
      hi = Math.max(+a0, +a1);
    for (let t = lo; t <= hi; t += st) {
      const px =
        view === "above" ? v.o[0] + t / v.mpp : v.o[0] + (v.sx * w) / v.mpp;
      const py =
        view === "above" ? v.o[1] + w / v.mpp : v.o[1] + (v.sy * t) / v.mpp;
      const l = lum(px, py) > thr;
      if (l && on === null) on = t;
      if (!l && on !== null) {
        if (t - on > 0.03) runs.push([on, t]);
        on = null;
      }
    }
    if (on !== null) runs.push([on, hi]);
    console.log(
      w.toFixed(2) +
        ": " +
        runs.map(([a, b]) => `${a.toFixed(2)}..${b.toFixed(2)}`).join("  "),
    );
  }
})();
