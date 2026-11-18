// P7.10 trial (development time): grow and flatten the planes on a base, render clay before and
// after and the planes in colour. Usage: node planes-trial.ts <out png> <sex> [--body]
import { sheet, viewAt } from "../P7.1/render.ts";
import type { V3, Tile } from "../P7.1/render.ts";
import { renderTex } from "./render.ts";
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { flattenPlanes } from "../../../../../src/core3d/human/planes.ts";
import { landmarkAt, toRegionMesh } from "../../../../../src/core3d/soft/fixed/index.ts";
import { checkMesh } from "../../../../../src/core3d/kernel/mesh/validity.ts";

const [out, sex, flag] = process.argv.slice(2) as [string, "female" | "male", string?];
const f = loadBase(sex);
const t0 = performance.now();
const r = flattenPlanes(f);
console.log(r.lines.join("\n"), `${Math.round(performance.now() - t0)} ms`);
const rep = checkMesh(toRegionMesh(f, r.positions));
console.log("validity after:", rep.message, JSON.stringify(rep.counts));
const hue = (i: number): V3 => {
  const h = ((i * 0.61803) % 1) * 6;
  const c = [Math.abs(h - 3) - 1, 2 - Math.abs(h - 2), 2 - Math.abs(h - 4)].map((x) => 0.45 + 0.4 * Math.max(0, Math.min(1, x)));
  return c as V3;
};
const body = flag === "--body";
const nose = landmarkAt(f, "nose_tip") as V3;
const c: V3 = body ? [0, 0.88, 0] : [0, nose[1] + 0.01, nose[2] - 0.09];
const span = body ? 1.9 : 0.3;
const tile = body ? 700 : 840;
const views: [string, number, number][] = body
  ? [["front", 0, 0], ["3/4", 35, 6], ["side", 90, 0], ["back", 180, 0]]
  : [["front", 0, 0], ["3/4", 35, 6], ["profile", 90, 0]];
const rows: Tile[][] = [];
const labels: string[][] = [];
const row = (P: Float64Array, label: string, colour?: (t: number) => V3 | null, wire = false) => {
  rows.push(views.map(([, a, e]) => renderTex(P, f.triangles, null, null, viewAt(a, e), tile, tile, c, tile / span, { faceColour: colour, wire })));
  labels.push(views.map(([v]) => `${sex} ${label} ${v}`));
};
row(f.positions, "before");
row(r.positions, "planes flattened");
row(r.positions, "planes", (t) => (r.planes.planeOf[t] >= 0 ? hue(r.planes.planeOf[t]) : null), true);
await sheet(out, rows, labels, `${sex}: stated planes grown and flattened`);
console.log(out);
