// P7.2c proof (development time): close-ups of the bare geometry with its edges drawn, and the
// thin-triangle count by leaf. Usage: node geo.ts <folder with base-female.json> <out png> [sex]
import fs from "node:fs";
import path from "node:path";
import { sheet, viewAt } from "../P7.1/render.ts";
import type { V3, Tile, View } from "../P7.1/render.ts";
import { fixedFromJSON } from "../../../../../src/core3d/soft/fixed/json.ts";
import { landmarkAt } from "../../../../../src/core3d/soft/fixed/index.ts";
import type { FixedMesh } from "../../../../../src/core3d/soft/fixed/index.ts";
import type { JsonObject } from "../../../../../src/core3d/doc/types.ts";

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scl = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Flat-shaded render with the edges drawn dark and the triangles under 15 degrees red. */
export function wire(P: ArrayLike<number>, T: ArrayLike<number>, view: View, w: number, h: number, centre: V3, pxPerM: number): Tile {
  const f = norm(view.dir);
  const r = norm(cross(view.up, f));
  const u = cross(f, r);
  const lw = norm(add(add(scl(r, -0.5), scl(u, 0.55)), scl(f, 0.7)));
  const img = new Uint8Array(w * h * 3).fill(236);
  const zb = new Float64Array(w * h).fill(-Infinity);
  const pr: V3[] = [];
  for (let i = 0; i < P.length / 3; i++) {
    const q = sub([P[i * 3], P[i * 3 + 1], P[i * 3 + 2]], centre);
    pr.push([w / 2 + dot(q, r) * pxPerM, h / 2 - dot(q, u) * pxPerM, dot(q, f)]);
  }
  const pt = (i: number): V3 => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
  const ang = (a: V3, b: V3, c: V3) => {
    const x = norm(sub(b, a)), y = norm(sub(c, a));
    return (Math.acos(Math.max(-1, Math.min(1, dot(x, y)))) * 180) / Math.PI;
  };
  for (let t = 0; t < T.length; t += 3) {
    const [ia, ib, ic] = [T[t], T[t + 1], T[t + 2]];
    const A = pt(ia), B = pt(ib), C = pt(ic);
    const nn = norm(cross(sub(B, A), sub(C, A)));
    if (dot(nn, f) <= 0) continue;
    const sm = Math.min(ang(A, B, C), ang(B, C, A), ang(C, A, B));
    const s = 0.3 + 0.7 * Math.max(0, dot(nn, lw));
    const col: V3 = sm < 15 ? [0.95, 0.35, 0.3] : [0.86, 0.72, 0.62];
    const a = pr[ia], b = pr[ib], c = pr[ic];
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(area) < 1e-12) continue;
    for (let y = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))); y <= Math.min(h - 1, Math.ceil(Math.max(a[1], b[1], c[1]))); y++)
      for (let x = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))); x <= Math.min(w - 1, Math.ceil(Math.max(a[0], b[0], c[0]))); x++) {
        const px = x + 0.5, py = y + 0.5;
        const w0 = ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) / area;
        const w1 = ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const z = w0 * a[2] + w1 * b[2] + w2 * c[2];
        const k = y * w + x;
        if (z <= zb[k]) continue;
        zb[k] = z;
        const edge = Math.min(w0 * Math.hypot(b[0] - c[0], b[1] - c[1]), w1 * Math.hypot(c[0] - a[0], c[1] - a[1]), w2 * Math.hypot(a[0] - b[0], a[1] - b[1]));
        const e = edge < 0.8 ? 0.35 : 1;
        for (let ch = 0; ch < 3; ch++) img[k * 3 + ch] = Math.round(255 * Math.min(1, col[ch] * s * e));
      }
  }
  return { w, h, img };
}

export function loadFrom(dir: string, sex: string): FixedMesh {
  const doc = JSON.parse(fs.readFileSync(path.join(dir, `base-${sex}.json`), "utf8"));
  return fixedFromJSON(doc.frozen as JsonObject);
}

if (import.meta.url.endsWith(path.basename(process.argv[1]))) {
  const [dir, outFile, sex = "female"] = process.argv.slice(2);
  const f = loadFrom(dir, sex);
  const L = (n: string) => landmarkAt(f, n) as V3;
  const nose = L("nose_tip");
  const head: V3 = [0, nose[1] + 0.005, nose[2] - 0.06];
  const ear: V3 = [L("left_ear_top")[0], L("left_ear_top")[1] - 0.03, L("left_ear_top")[2]];
  const mouth = L("mouth");
  const ank = L("left_ankle"), toe = L("left_toe_3_tip");
  const foot: V3 = [(ank[0] + toe[0]) / 2, 0.05, (ank[2] + toe[2]) / 2];
  const k = L("left_knuckle_middle");
  const tiles: Tile[][] = [
    [wire(f.positions, f.triangles, viewAt(0, 0), 400, 400, head, 400 / 0.24), wire(f.positions, f.triangles, viewAt(35, 8), 400, 400, head, 400 / 0.24), wire(f.positions, f.triangles, viewAt(90, 0), 400, 400, head, 400 / 0.24)],
    [wire(f.positions, f.triangles, viewAt(90, 0), 400, 400, ear, 400 / 0.09), wire(f.positions, f.triangles, viewAt(20, 0), 400, 400, mouth, 400 / 0.07), wire(f.positions, f.triangles, viewAt(150, 0), 400, 400, ear, 400 / 0.1)],
    [wire(f.positions, f.triangles, viewAt(90, 0), 400, 400, foot, 400 / 0.3), wire(f.positions, f.triangles, viewAt(-90, 0), 400, 400, foot, 400 / 0.3), wire(f.positions, f.triangles, viewAt(30, -60), 400, 400, foot, 400 / 0.3)],
    [wire(f.positions, f.triangles, viewAt(80, 35), 400, 400, k, 400 / 0.2), wire(f.positions, f.triangles, viewAt(-80, -10), 400, 400, k, 400 / 0.2), wire(f.positions, f.triangles, viewAt(60, 0), 400, 400, [0.15, 1.2, 0], 400 / 0.3)],
  ];
  const labels = [["head front", "head 3/4", "head profile"], ["left ear side", "lips", "left ear from behind"], ["left foot outer side", "left foot inner side", "sole"], ["hand back", "hand palm", "armpit"]];
  await sheet(outFile, tiles, labels, `${sex} geometry ${f.hash} (red: under 15 degrees)`);
  console.log(outFile);
}
