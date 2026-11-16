// H6 development: where the thickness measure is low at one bend (each measured vertex's ratio,
// whether it is on the fold's inner side, and its rest distance to the joint).
// node thick-where.ts <sex> <bend>
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import type { Sex } from "../../../../../src/core3d/human/base.ts";
import { DEEP_BENDS, baseRig } from "../../../../../src/core3d/human/rig.ts";
import { forward, skinWithCorrectives, solvePose } from "../../../../../src/core3d/rig/index.ts";
import { segmentPoint } from "../../../../../src/core3d/rig/skeleton.ts";
import { shareOf } from "../../../../../src/core3d/rig/weights.ts";
import { rApply } from "../../../../../src/core3d/rig/math.ts";
import type { V3 } from "../../../../../src/core3d/rig/math.ts";

const [sex, name] = process.argv.slice(2) as [Sex, string];
const f = loadBase(sex);
const r = baseRig(f);
const sk = r.skeleton;
const mesh = { positions: f.positions, triangles: f.triangles };
const b = DEEP_BENDS.find((x) => x.name === name)!;
const p = solvePose(sk, b.pose).pose;
const posed = forward(sk, p);
const P = skinWithCorrectives(mesh, sk, r.weights, p, r.correctives).positions;
const ib = sk.byName.get(b.joint)!;
const ia = sk.bones[ib].parent;
const end = (i: number) => ({ h: posed.world[i].t, t: rApply(posed.world[i], [0, sk.bones[i].length, 0]) });
const ea = end(ia),
  eb = end(ib);
const rows: { v: number; k: number; inner: number; d0: number; sa: number }[] = [];
const J = sk.bones[ib].head;
const along = [sk.bones[ib].tail[0] - J[0], sk.bones[ib].tail[1] - J[1], sk.bones[ib].tail[2] - J[2]];
for (let v = 0; v < f.positions.length / 3; v++) {
  if (shareOf(r.weights, v, ia) < 0.1 || shareOf(r.weights, v, ib) < 0.1) continue;
  const p0 = [f.positions[3 * v], f.positions[3 * v + 1], f.positions[3 * v + 2]] as V3;
  const p1 = [P[3 * v], P[3 * v + 1], P[3 * v + 2]] as V3;
  const d0 = Math.min(segmentPoint(p0, sk.bones[ia].head, sk.bones[ia].tail).d, segmentPoint(p0, sk.bones[ib].head, sk.bones[ib].tail).d);
  const d1 = Math.min(segmentPoint(p1, ea.h, ea.t).d, segmentPoint(p1, eb.h, eb.t).d);
  // the bone's bend direction at rest: which side faces the fold
  const bend = sk.bones[ib].bend ?? [0, 0, 1];
  const rel = [p0[0] - J[0], p0[1] - J[1], p0[2] - J[2]];
  const l = Math.hypot(...rel) || 1;
  void along;
  rows.push({ v, k: d1 / d0, inner: (rel[0] * bend[0] + rel[1] * bend[1] + rel[2] * bend[2]) / l, d0, sa: shareOf(r.weights, v, ia) });
}
rows.sort((a, b) => a.k - b.k);
const mean = rows.reduce((s, x) => s + x.k, 0) / rows.length;
console.log(`${name}: ${rows.length} vertices, mean ${mean.toFixed(3)}`);
const inn = rows.filter((x) => x.inner > 0.3), out = rows.filter((x) => x.inner < -0.3), mid = rows.filter((x) => Math.abs(x.inner) <= 0.3);
for (const [n, g] of [["fold side", inn], ["outer side", out], ["sides", mid]] as const)
  console.log(`${n}: ${g.length}, mean ${(g.reduce((s, x) => s + x.k, 0) / Math.max(1, g.length)).toFixed(3)}`);
for (const x of rows.slice(0, 12)) console.log(`v${x.v} ratio ${x.k.toFixed(2)} facing ${x.inner.toFixed(2)} rest ${(x.d0 * 1000).toFixed(0)} mm share-upper ${x.sa.toFixed(2)}`);
