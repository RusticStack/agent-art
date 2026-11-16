// H6 development: each crossing pair of one bend key (corrective on), with each corner's depth
// behind the other triangle's plane, its edge length and its owner bone.
// node cross-detail.ts <sex> <bend name>
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import type { Sex } from "../../../../../src/core3d/human/base.ts";
import { DEEP_BENDS, baseRig } from "../../../../../src/core3d/human/rig.ts";
import { skinWithCorrectives, solvePose } from "../../../../../src/core3d/rig/index.ts";
import { crossings } from "../../../../../src/core3d/rig/measure.ts";
import { ownerOf } from "../../../../../src/core3d/rig/weights.ts";

const [sex, name] = process.argv.slice(2) as [Sex, string];
const f = loadBase(sex);
const r = baseRig(f);
const mesh = { positions: f.positions, triangles: f.triangles };
const b = DEEP_BENDS.find((x) => x.name === name)!;
const p = solvePose(r.skeleton, b.pose).pose;
const P = skinWithCorrectives(mesh, r.skeleton, r.weights, p, r.correctives).positions;
const T = f.triangles;
const c = crossings(P, T);
const V = (v: number) => [P[3 * v], P[3 * v + 1], P[3 * v + 2]];
const sub = (a: number[], b: number[]) => a.map((x, i) => x - b[i]);
const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const nrm = (t: number) => {
  const a = V(T[3 * t]),
    n = cross(sub(V(T[3 * t + 1]), a), sub(V(T[3 * t + 2]), a));
  const l = Math.hypot(...n);
  return { a, n: n.map((x) => x / l) };
};
const bone = (v: number) => { const o = ownerOf(r.weights, v); return `${r.skeleton.bones[o.bone].name} ${o.share.toFixed(2)}`; };
for (const [x, y] of c.pairs) {
  const line: string[] = [];
  for (const [t, o] of [
    [x, y],
    [y, x],
  ]) {
    const pl = nrm(o);
    const ds = [0, 1, 2].map((k) => {
      const v = T[3 * t + k];
      const d = sub(V(v), pl.a).reduce((s, q, i) => s + q * pl.n[i], 0);
      return `v${v}(${bone(v)}) ${(d * 1000).toFixed(1)}`;
    });
    line.push(`t${t}: ${ds.join(", ")}`);
  }
  console.log(line.join("  ||  "));
}
