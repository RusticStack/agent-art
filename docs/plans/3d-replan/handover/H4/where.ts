// H4 development: which bones own the triangles of each crossing in a named hand pose or a bend.
// Usage: node where.ts <sex> <hand pose name | rest>
import { after } from "../H3/common.ts";
import { handPose } from "../../../../../src/core3d/rig/grip.ts";
import {
  crossings,
  skinWithCorrectives,
  solvePose,
} from "../../../../../src/core3d/rig/index.ts";
import type { Sex } from "../../../../../src/core3d/human/base.ts";

const [sex, name] = process.argv.slice(2) as [Sex, string];
const a = after(sex);
const mesh = { positions: a.f.positions, triangles: a.f.triangles };
const h = { mesh, sk: a.skeleton, w: a.weights, correctives: a.correctives };
const pose =
  name === "rest"
    ? solvePose(a.skeleton, { name: "r" }).pose
    : handPose(h, name as "fist", "L").pose;
const P = skinWithCorrectives(
  mesh,
  a.skeleton,
  a.weights,
  pose,
  a.correctives,
).positions;
const c = crossings(P, mesh.triangles);
const own = (v: number) => {
  const parts: string[] = [];
  for (let k = 0; k < 4; k++) {
    const b = a.weights.joints[4 * v + k];
    if (b >= 0 && a.weights.shares[4 * v + k] > 0.05)
      parts.push(
        `${a.skeleton.bones[b].name}:${a.weights.shares[4 * v + k].toFixed(2)}`,
      );
  }
  return parts.join("+");
};
const reg = new Map<number, string>();
for (const r of a.f.regions)
  if (!r.name.includes(":")) for (const v of r.vertices) reg.set(v, r.name);
for (const [x, y] of c.pairs.slice(0, 12)) {
  const tri = (t: number) => [0, 1, 2].map((k) => mesh.triangles[3 * t + k]);
  console.log(`pair ${x} ${y}`);
  for (const t of [x, y])
    console.log(
      "   ",
      tri(t)
        .map((v) => `${v} ${reg.get(v) ?? "?"} ${own(v)}`)
        .join(" | "),
    );
}
