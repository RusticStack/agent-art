// H6 development: one corrective key made with stated options, measured alone at its key.
// node key-try.ts <sex> <bend name> '<json options for makeCorrective>'
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import type { Sex } from "../../../../../src/core3d/human/base.ts";
import { DEEP_BENDS, baseRig, defaultTarget } from "../../../../../src/core3d/human/rig.ts";
import { forward, makeCorrective, skinLinear, solvePose } from "../../../../../src/core3d/rig/index.ts";
import { crossings, thicknessKept } from "../../../../../src/core3d/rig/measure.ts";
import { triangleOwners } from "../../../../../src/core3d/rig/girdle.ts";

const [sex, name] = process.argv.slice(2) as [Sex, string];
const json = process.env.KEY_OPTS;
const f = loadBase(sex);
const r = baseRig(f, { correctives: false });
const mesh = { positions: f.positions, triangles: f.triangles };
const b = DEEP_BENDS.find((x) => x.name === name)!;
const opts = JSON.parse(json ?? "{}");
const t0 = performance.now();
const m = makeCorrective(r.mesh, r.skeleton, r.weights, {
  joint: b.joint,
  pose: b.pose,
  target: defaultTarget(b.joint),
  ...(/upper_(arm|leg)/.test(b.joint) ? { swing: true } : {}),
  ...opts,
});
const p = solvePose(r.skeleton, b.pose);
const rest = Float64Array.from(f.positions);
for (let i = 0; i < rest.length; i++) rest[i] += m.corrective.offsets[i];
const P = skinLinear(rest, r.weights, p.posed);
const c = crossings(P, f.triangles);
const own = triangleOwners(mesh, r.weights);
const by = new Map<string, number>();
for (const [x, y] of c.pairs) {
  const k = [r.skeleton.bones[own[x]].name, r.skeleton.bones[own[y]].name].sort().join("/");
  by.set(k, (by.get(k) ?? 0) + 1);
}
const t = thicknessKept(mesh, r.skeleton, r.weights, forward(r.skeleton, p.pose), P, b.joint);
console.log(m.reply);
console.log(
  `${sex} ${name} ${json ?? ""}: ${c.count} crossings (${[...by].map(([k, v]) => `${k} ${v}`).join(", ")}), thickness ${t.mean.toFixed(3)} least ${t.least.toFixed(2)}; at ${c.at.map((a) => a.map((x) => x.toFixed(3)).join(",")).join(" | ")}; ${Math.round(performance.now() - t0)} ms`,
);
