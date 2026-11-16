// H5 development: crossings and thickness of named bends, by the bones that own the triangles.
// Usage: node bend-where.ts <sex> <bend name,...> [fold]
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import type { Sex } from "../../../../../src/core3d/human/base.ts";
import { BENDS, baseRig } from "../../../../../src/core3d/human/rig.ts";
import {
  forward,
  skinWithCorrectives,
  solvePose,
} from "../../../../../src/core3d/rig/index.ts";
import { thicknessKept } from "../../../../../src/core3d/rig/measure.ts";
import { armContacts, triangleOwners } from "../../../../../src/core3d/rig/girdle.ts";
import { crossings } from "../../../../../src/core3d/rig/measure.ts";

const [sex, names, target] = process.argv.slice(2) as [Sex, string, string?];
const f = loadBase(sex);
const r = baseRig(f, target === "fold" ? { target: "fold" } : {});
const mesh = { positions: f.positions, triangles: f.triangles };
const own = triangleOwners(mesh, r.weights);
void armContacts;
for (const n of names.split(",")) {
  const b = BENDS.find((x) => x.name === n)!;
  const p = solvePose(r.skeleton, b.pose).pose;
  const P = skinWithCorrectives(mesh, r.skeleton, r.weights, p, r.correctives).positions;
  const c = crossings(P, f.triangles);
  const by = new Map<string, number>();
  for (const [x, y] of c.pairs) {
    const k = [r.skeleton.bones[own[x]].name, r.skeleton.bones[own[y]].name].sort().join("/");
    by.set(k, (by.get(k) ?? 0) + 1);
  }
  const t = thicknessKept(mesh, r.skeleton, r.weights, forward(r.skeleton, p), P, b.joint);
  console.log(
    `${sex} ${n}: ${c.count} crossings (${[...by].map(([k, v]) => `${k} ${v}`).join(", ")}), thickness ${t.mean.toFixed(3)}`,
  );
}
