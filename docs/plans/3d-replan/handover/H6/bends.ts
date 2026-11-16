// H6: crossings and thickness at the deep bends, as a file plays them (linear blend + correctives),
// by the bones that own the crossing triangles.
// Usage: node bends.ts <sex> [bend,...] [fold]
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import type { Sex } from "../../../../../src/core3d/human/base.ts";
import { BENDS, DEEP_BENDS, baseRig } from "../../../../../src/core3d/human/rig.ts";
import { forward, skinWithCorrectives, solvePose } from "../../../../../src/core3d/rig/index.ts";
import { crossings, thicknessKept } from "../../../../../src/core3d/rig/measure.ts";
import { triangleOwners } from "../../../../../src/core3d/rig/girdle.ts";

const [sex, names, target] = process.argv.slice(2) as [Sex, string?, string?];
const f = loadBase(sex);
// BEND_POSE='{"elbow 140":{"hand.L":{"x":-60}}}' adds bone angles to a bend's key pose (trials)
if (process.env.BEND_POSE)
  for (const [n, bones] of Object.entries(JSON.parse(process.env.BEND_POSE)))
    for (const b of [...BENDS, ...DEEP_BENDS])
      if (b.name === n) Object.assign(b.pose.bones!, bones);
const t0 = performance.now();
const r = baseRig(f, target === "fold" ? { target: "fold" } : {});
console.log(`rig ${Math.round(performance.now() - t0)} ms, ${r.correctives.length} correctives`);
const mesh = { positions: f.positions, triangles: f.triangles };
const own = triangleOwners(mesh, r.weights);
const all = [...DEEP_BENDS, ...BENDS.filter((b) => !DEEP_BENDS.some((d) => d.name === b.name))];
const list = names && names !== "all" ? names.split(",").map((n) => all.find((b) => b.name === n)!) : DEEP_BENDS;
// SWEEP=1: every 10 degrees between the keys too (artefacts of blended keys)
if (process.env.SWEEP) {
  const sweep: typeof list = [];
  for (const [joint, base, top, extra] of [
    ["forearm.L", "elbow 140", 150, { "upper_arm.L": {}, "hand.L": {} }],
    ["lower_leg.L", "knee 150", 150, {}],
    ["upper_leg.L", "hip 110", 120, {}],
  ] as const) {
    const key = all.find((b) => b.name === base)!;
    for (let a = 30; a <= top; a += 10) {
      const bones = { ...(key.pose.bones as Record<string, object>), [joint]: { x: a } };
      void extra;
      sweep.push({ name: `${joint} ${a}`, joint, pose: { name: `${joint} ${a}`, bones } });
    }
  }
  list.splice(0, list.length, ...sweep);
}
for (const b of list) {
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
    `${sex} ${b.name}: ${c.count} crossings (${[...by].map(([k, v]) => `${k} ${v}`).join(", ")}), thickness ${t.mean.toFixed(3)} least ${t.least.toFixed(2)}`,
  );
}
