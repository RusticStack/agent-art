// H6 development: where to hold the upper arm for an elbow key so the hand is clear of the body:
// a grid over the upper arm's angles, the hand's distance from the trunk, neck, head and shoulder
// bones (skin crossings of the best few).
// node elbow-key.ts <sex> <forearm degrees>
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import type { Sex } from "../../../../../src/core3d/human/base.ts";
import { baseRig } from "../../../../../src/core3d/human/rig.ts";
import { forward, skinWithCorrectives, solvePose } from "../../../../../src/core3d/rig/index.ts";
import { crossings } from "../../../../../src/core3d/rig/measure.ts";
import { segmentPoint } from "../../../../../src/core3d/rig/skeleton.ts";
import { rApply } from "../../../../../src/core3d/rig/math.ts";
import type { V3 } from "../../../../../src/core3d/rig/math.ts";

const [sex, deg] = process.argv.slice(2) as [Sex, string];
const f = loadBase(sex);
const r = baseRig(f);
const sk = r.skeleton;
const mesh = { positions: f.positions, triangles: f.triangles };
const body = ["spine", "chest", "upper_chest", "neck", "head"].map((n) => sk.byName.get(n)!);
const ends = ["hand.L", "middle_3.L", "thumb_3.L", "little_3.L"].map((n) => sk.byName.get(n)!);
const found: { a: { x: number; y: number; z: number }; d: number }[] = [];
for (let x = -20; x <= 120; x += 20)
  for (let z = 0; z <= 120; z += 20)
    for (let y = -90; y <= 90; y += 30) {
      const spec = { name: "k", bones: { "upper_arm.L": { x, y, z }, "forearm.L": { x: Number(deg) }, "hand.L": { x: Number(process.env.HAND_X ?? 0) } } };
      const p = solvePose(sk, spec);
      const W = forward(sk, p.pose).world;
      let d = Infinity;
      for (const e of ends) {
        const tip = rApply(W[e], [0, sk.bones[e].length, 0]) as V3;
        for (const b of body) {
          if (b === sk.byName.get("upper_arm.L") && e === sk.byName.get("hand.L")) continue;
          const h = W[b].t as V3,
            t = rApply(W[b], [0, sk.bones[b].length, 0]) as V3;
          d = Math.min(d, segmentPoint(tip, h, t).d);
        }
      }
      found.push({ a: p.pose.angles[sk.byName.get("upper_arm.L")!], d });
    }
found.sort((a, b) => b.d - a.d);
for (const c of found.slice(0, 14)) {
  const a = { x: Math.round(c.a.x), y: Math.round(c.a.y), z: Math.round(c.a.z) };
  const p = solvePose(sk, { name: "k", bones: { "upper_arm.L": a, "forearm.L": { x: Number(deg) }, "hand.L": { x: Number(process.env.HAND_X ?? 0) } } }).pose;
  const P = skinWithCorrectives(mesh, sk, r.weights, p, r.correctives).positions;
  console.log(`upper_arm ${JSON.stringify(a)}: hand ${(c.d * 1000).toFixed(0)} mm from the body bones, ${crossings(P, f.triangles).count} crossings`);
}
