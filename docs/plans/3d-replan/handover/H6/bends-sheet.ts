// H6 proof: the deep bends as a file plays them (linear blend + correctives), close up on the
// joint from the front, the outer side and the inner side; crossings red.
// node bends-sheet.ts <sex> <out.png> [label] [bend,...]
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import type { Sex } from "../../../../../src/core3d/human/base.ts";
import { DEEP_BENDS, baseRig } from "../../../../../src/core3d/human/rig.ts";
import { forward, skinWithCorrectives, solvePose } from "../../../../../src/core3d/rig/index.ts";
import { crossings, thicknessKept } from "../../../../../src/core3d/rig/measure.ts";
import { tile } from "../H3/common.ts";
import { sheet, viewAt } from "../P7.1/render.ts";
import type { Tile, V3 } from "../P7.1/render.ts";

const [sex, out, label, names] = process.argv.slice(2) as [Sex, string, string?, string?];
const f = loadBase(sex);
const r = baseRig(f);
const mesh = { positions: f.positions, triangles: f.triangles };
const rows: Tile[][] = [];
const labels: string[][] = [];
for (const b of DEEP_BENDS) {
  if (names && !names.split(",").includes(b.name)) continue;
  const p = solvePose(r.skeleton, b.pose).pose;
  const posed = forward(r.skeleton, p);
  const P = skinWithCorrectives(mesh, r.skeleton, r.weights, p, r.correctives).positions;
  const c = crossings(P, f.triangles);
  const t = thicknessKept(mesh, r.skeleton, r.weights, posed, P, b.joint);
  const j = posed.world[r.skeleton.byName.get(b.joint)!].t as V3;
  const views: [number, number, string][] = [
    [0, 10, "front"],
    [90, 10, "outer side"],
    [-60, 20, "inner"],
  ];
  const row: Tile[] = [];
  const lab: string[] = [];
  const zoom = b.joint.startsWith("forearm") ? 700 : b.joint.startsWith("lower") ? 600 : 450;
  for (const [az, el, n] of views) {
    const v = viewAt(az, el);
    row.push(tile(P, f.triangles, v.dir, v.up, j, zoom, 320, c.triangles));
    lab.push(`${b.name} ${n}`);
  }
  lab[0] += `: ${c.count} crossings, thickness ${t.mean.toFixed(2)}`;
  rows.push(row);
  labels.push(lab);
  console.log(`${sex} ${b.name}: ${c.count} crossings, thickness ${t.mean.toFixed(3)}`);
}
await sheet(out, rows, labels, `H6 deep bends, ${sex}, ${label ?? "now"} (linear blend + correctives; red = crossings)`);
console.log(`wrote ${out}`);
