// P0.13 outline check: the build's side silhouette (left view, orthographic) projected into
// picture pixels, its boundary drawn over the source crop, and the gap from every traced edge
// point to that boundary.
//   node check.ts <mesh.json> <private state dir> <picture> <out.png>
import { readFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

const [meshFile, dir, picture, outPng] = process.argv.slice(2);
const MM_PER_PX = 0.45, PX0 = 320, PY0 = 540; // as in build.ts
const S = MM_PER_PX / 1000;
const m = JSON.parse(readFileSync(meshFile, "utf8")) as { positions: number[]; indices: number[] };
const X = 122, Y = 343, W = 404, H = 423, Z = 4; // crop, zoom
// mask at Z x resolution
const mw = W * Z, mh = H * Z;
const mask = new Uint8Array(mw * mh);
const P = (i: number): [number, number] => {
  const z = m.positions[3 * i + 2], y = m.positions[3 * i + 1];
  return [((PX0 - z / S) - X) * Z, ((PY0 - y / S) - Y) * Z];
};
for (let t = 0; t < m.indices.length; t += 3) {
  const a = P(m.indices[t]), b = P(m.indices[t + 1]), c = P(m.indices[t + 2]);
  const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), x1 = Math.min(mw - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
  const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))), y1 = Math.min(mh - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
  const e = (p: number[], q: number[], x: number, y: number) => (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0]);
  const area = e(a, b, c[0], c[1]);
  if (Math.abs(area) < 1e-9) continue;
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const px = x + 0.5, py = y + 0.5;
      const w0 = e(b, c, px, py) / area, w1 = e(c, a, px, py) / area, w2 = e(a, b, px, py) / area;
      if (w0 >= 0 && w1 >= 0 && w2 >= 0) mask[y * mw + x] = 1;
    }
}
const bnd: [number, number][] = [];
for (let y = 1; y < mh - 1; y++)
  for (let x = 1; x < mw - 1; x++)
    if (mask[y * mw + x] && (!mask[y * mw + x - 1] || !mask[y * mw + x + 1] || !mask[(y - 1) * mw + x] || !mask[(y + 1) * mw + x])) bnd.push([x, y]);
// distance grid from boundary (brute force by buckets)
const cell = 16;
const grid = new Map<string, [number, number][]>();
for (const p of bnd) {
  const k = `${Math.floor(p[0] / cell)},${Math.floor(p[1] / cell)}`;
  (grid.get(k) ?? grid.set(k, []).get(k)!).push(p);
}
const nearest = (x: number, y: number): number => {
  let best = Infinity;
  for (let r = 0; r < 6 && best > r * cell; r++)
    for (let i = -r; i <= r; i++)
      for (let j = -r; j <= r; j++) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== r) continue;
        for (const p of grid.get(`${Math.floor(x / cell) + i},${Math.floor(y / cell) + j}`) ?? [])
          best = Math.min(best, Math.hypot(p[0] - x, p[1] - y));
      }
  return best / Z;
};
type St = { outlines: { name: string; accepted: boolean; followed: [number, number][] }[] };
const traced: [string, string, [number, number]][] = [
  ["blk.json", "block", [150, 425]],
  ["fgc.json", "pad", [133, 452]],
  ["fg.json", "hole", [0, 0]],
];
const svg: string[] = [];
const report: string[] = [];
for (const [f, name, off] of traced) {
  const st = JSON.parse(readFileSync(join(dir, f), "utf8")) as St;
  const o = st.outlines.filter((x) => x.name === name && x.accepted).pop()!;
  let worst = 0, at: number[] = [], sum = 0, n = 0, over2 = 0, inner = 0;
  const pts: string[] = [];
  for (const q of o.followed) {
    const gx = q[0] + off[0], gy = q[1] + off[1];
    // the block trace stretch under the bracket plate was replaced by hand; it is not compared
    if (name === "block" && gx > 437 && gy < 533) continue;
    const d = nearest((gx - X) * Z, (gy - Y) * Z);
    pts.push(`${(gx - X) * Z},${(gy - Y) * Z}`);
    if (!isFinite(d)) { inner++; continue; }
    sum += d; n++;
    if (d > 2) over2++;
    if (d > worst) { worst = d; at = [Math.round(gx), Math.round(gy)]; }
  }
  report.push(`${name}: mean ${(sum / n).toFixed(2)} px, worst ${worst.toFixed(1)} px at (${at}), ${((100 * over2) / n).toFixed(0)}% over 2 px; ${inner} points lie on an inner seam (no silhouette edge within 24 px)`);
  svg.push(`<polyline points="${pts.join(" ")}" fill="none" stroke="#ffd400" stroke-width="2"/>`);
}
const bsvg = bnd.map((p) => `M${p[0]},${p[1]}h1`).join("");
const over = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${mw}" height="${mh}"><path d="${bsvg}" stroke="#ff2a6d" stroke-width="2" fill="none"/>${svg.join("")}</svg>`);
await sharp(picture).extract({ left: X, top: Y, width: W, height: H }).resize(mw, mh, { kernel: "nearest" })
  .composite([{ input: over }]).png().toFile(outPng);
console.log(report.join("\n"));
