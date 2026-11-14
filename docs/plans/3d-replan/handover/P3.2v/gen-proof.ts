// P3.2v generated proof (not product code): the second generated craft from its four renders alone,
// through one craft document (test/3d/soft/craft.test.ts CRAFT2) in one evaluator call: outline
// numbers per view, sections and corners against the truth, the calls and typed numbers, and
// 8 views of the model beside the true model.
// Run: node docs/plans/3d-replan/handover/P3.2v/gen-proof.ts <out folder>
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { buildSoftEvaluator } from "../../../../../src/core3d/soft/evaluator.ts";
import { MeshKernel } from "../../../../../src/core3d/kernel/mesh/index.ts";
import { Rebuilder } from "../../../../../src/core3d/doc/rebuild.ts";
import { compareOutlines } from "../../../../../src/core3d/compare/outlines.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";
import type { RegionMesh } from "../../../../../src/core3d/kernel/mesh/types.ts";
import {
  craftParts,
  craftReferences,
  TRUTH2,
  wholeCraft,
} from "../../../../../test/3d/soft/viewcraft.ts";
import { CRAFT2 } from "../../../../../test/3d/soft/craft.test.ts";

const out = process.argv[2];
fs.mkdirSync(out, { recursive: true });
const set = craftReferences(
  fs.mkdtempSync(path.join(os.tmpdir(), "p32v-gen-")),
  {
    origin: true,
    v2: true,
  },
);
const k = await MeshKernel.load();
const t0 = Date.now();
const r = await new Rebuilder(
  buildSoftEvaluator(k, { refs: set.refs }),
).rebuild({
  ...set.doc,
  ops: [
    {
      id: "craft",
      kind: "craft",
      inputs: [],
      names: [],
      params: CRAFT2 as never,
    },
  ],
} as never);
if (!r.ok) throw new Error(r.error?.message);
const secs = ((Date.now() - t0) / 1000).toFixed(1);
const res = r.results.get("craft") as { mesh: RegionMesh; report: string[] };
const model = res.mesh;
const truth = wholeCraft(craftParts({ v2: true }));

/** Extents of a slice of the named regions by the plane axis = at. */
function slice(
  m: RegionMesh,
  prefix: string,
  axis: 0 | 2,
  at: number,
  side = 1,
) {
  const P = m.positions;
  const T = m.triangles;
  const pts: number[][] = [];
  for (let t = 0; t < T.length; t += 3) {
    const reg = m.regions[m.region[t / 3]]?.name ?? "";
    if (
      prefix &&
      !reg.startsWith(`${prefix}:`) &&
      !reg.startsWith(`${prefix}.m:`)
    )
      continue;
    for (let e = 0; e < 3; e++) {
      const a = T[t + e] * 3;
      const b = T[t + ((e + 1) % 3)] * 3;
      const da = P[a + axis] - at;
      const db = P[b + axis] - at;
      if (da * db > 0 || da === db) continue;
      const f = da / (da - db);
      const p = [0, 1, 2].map((q) => P[a + q] + f * (P[b + q] - P[a + q]));
      if (axis === 2 && side * p[0] <= 0) continue;
      pts.push(p);
    }
  }
  const ext = (q: number) => {
    const v = pts.map((p) => p[q]);
    return v.length ? Math.max(...v) - Math.min(...v) : 0;
  };
  const lo = (q: number) => Math.min(...pts.map((p) => p[q]));
  const hi = (q: number) => Math.max(...pts.map((p) => p[q]));
  return { n: pts.length, ext, lo, hi };
}
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const lines: string[] = [];
lines.push(`one evaluator call (kind craft), ${secs} s; ${res.report[0]}`);
// typed numbers in the document: every number the caller wrote
let typed = 0;
const walk = (v: unknown): void => {
  if (typeof v === "number") typed++;
  else if (Array.isArray(v)) v.forEach(walk);
  else if (v && typeof v === "object") Object.values(v).forEach(walk);
};
walk(CRAFT2);
lines.push(
  `calls: 1; typed numbers in the document: ${typed} (the fin's outline in metres: 12 of them; the rest depths, blends, thickness, dihedral)`,
);
// outline numbers per view, whole model
const cmp = await compareOutlines(model, set.refs, {
  bodies: {
    hull: ["top_hull", "left_hull"],
    pod: ["top_pod", "left_pod"],
    wing: ["top_wing", "front_wing"],
  },
  out: path.join(out, "outlines"),
});
lines.push(
  "outline numbers (whole model against each view's silhouette):",
  ...cmp.lines,
);
// sections against the truth
const W = TRUTH2.wing;
lines.push("sections against the truth:");
for (const x of [1.45, 2.5]) {
  const a = slice(model, "wing", 0, x);
  const b = slice(truth, "wing", 0, x);
  lines.push(
    `wing at x ${x}: chord ${r3(a.ext(2))} m (truth ${r3(b.ext(2))}), thickness ${r3(a.ext(1))} m (truth ${r3(b.ext(1))}), leading edge z ${r3(a.hi(2))} (truth ${r3(b.hi(2))}), middle y ${r3((a.lo(1) + a.hi(1)) / 2)} (truth ${r3((b.lo(1) + b.hi(1)) / 2)})`,
  );
}
for (const z of [-2, 0, 1]) {
  const a = slice(model, "pod", 2, z);
  const b = slice(truth, "pod", 2, z);
  lines.push(
    `pod at z ${z}: width ${r3(a.ext(0))} m (truth ${r3(b.ext(0))}), height ${r3(a.ext(1))} m (truth ${r3(b.ext(1))}), centre x ${r3((a.lo(0) + a.hi(0)) / 2)} (truth ${r3((b.lo(0) + b.hi(0)) / 2)})`,
  );
}
for (const z of [-3, 0, 3]) {
  const a = slice(model, "hull", 2, z);
  const b = slice(truth, "hull", 2, z);
  lines.push(
    `hull at z ${z} (one side): half width ${r3(a.ext(0))} m (truth ${r3(b.ext(0))}), height ${r3(a.ext(1))} m (truth ${r3(b.ext(1))})`,
  );
}
// corners: the nearest model vertex of the named body to each true corner
const corners: [string, string, number[]][] = [
  ["wing tip leading edge", "wing", [W.tip.x, W.tip.mid, W.tip.le]],
  ["wing tip trailing edge", "wing", [W.tip.x, W.tip.mid, W.tip.te]],
  [
    "wing step, outer",
    "wing",
    [
      W.step.x,
      W.root.mid +
        ((W.step.x - W.root.x) / (W.tip.x - W.root.x)) *
          (W.tip.mid - W.root.mid),
      W.step.te,
    ],
  ],
  [
    "pod front top",
    "pod",
    [
      TRUTH2.pod.x,
      TRUTH2.pod.y + (TRUTH2.pod.height / 2) * 0.6,
      TRUTH2.pod.shell[1],
    ],
  ],
  [
    "pod rear top",
    "pod",
    [
      TRUTH2.pod.x,
      TRUTH2.pod.y + (TRUTH2.pod.height / 2) * 0.7,
      TRUTH2.pod.shell[0],
    ],
  ],
  [
    "pod nozzle end top",
    "pod",
    [
      TRUTH2.pod.x,
      TRUTH2.pod.y + (TRUTH2.pod.height / 2) * 0.7 - TRUTH2.pod.nozzle.inset,
      TRUTH2.pod.shell[0] - TRUTH2.pod.nozzle.depth,
    ],
  ],
];
lines.push("corners against the truth (nearest model vertex of that body):");
for (const [name, body, p] of corners) {
  let best = Infinity;
  const P = model.positions;
  const T = model.triangles;
  for (let t = 0; t < T.length; t += 3) {
    const reg = model.regions[model.region[t / 3]]?.name ?? "";
    if (!reg.startsWith(`${body}:`)) continue;
    for (let e = 0; e < 3; e++) {
      const v = T[t + e] * 3;
      best = Math.min(
        best,
        Math.hypot(P[v] - p[0], P[v + 1] - p[1], P[v + 2] - p[2]),
      );
    }
  }
  lines.push(`${name} [${p.map(r3).join(", ")}]: ${r3(best)} m`);
}
lines.push("reply of the craft call:", ...res.report);
fs.writeFileSync(path.join(out, "numbers.txt"), lines.join("\n"));
console.log(lines.join("\n"));
// 8 views beside the truth
const studio = new Studio();
const shade = {
  edges: "feature",
  light: { key: "upper_front_left", ratio: 4 },
} as never;
const a = (await studio.sheet(fromRegionMesh(model, "clay"), shade)).png;
const b = (await studio.sheet(fromRegionMesh(truth, "clay"), shade)).png;
await studio.close();
fs.writeFileSync(path.join(out, "model-8views.png"), a);
fs.writeFileSync(path.join(out, "truth-8views.png"), b);
const ma = await sharp(a).metadata();
const mb = await sharp(b).metadata();
await sharp({
  create: {
    width: Math.max(ma.width ?? 0, mb.width ?? 0),
    height: (ma.height ?? 0) + (mb.height ?? 0) + 8,
    channels: 3,
    background: "#222",
  },
})
  .composite([
    { input: a, left: 0, top: 0 },
    { input: b, left: 0, top: (ma.height ?? 0) + 8 },
  ])
  .png()
  .toFile(path.join(out, "model-over-truth.png"));
