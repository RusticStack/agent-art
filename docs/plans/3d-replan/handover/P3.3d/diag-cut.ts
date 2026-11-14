// Diagnostic: the vertices of a cut face of the faceted planform skin (plan point, height).
// Run: node docs/plans/3d-replan/handover/P3.3d/diag-cut.ts <out> <region>
import path from "node:path";
import { buildPlanform } from "../../../../../src/core3d/soft/planform.ts";
import {
  planformReferences,
  planformSpec,
} from "../../../../../test/3d/soft/planformcraft.ts";

const out = process.argv[2] ?? "evidence/P3.3d/diag";
const want = process.argv[3] ?? "body:cut.pod_rear";
const { refs } = planformReferences(path.join(out, "refs"));
const b = buildPlanform("body", planformSpec({ size: 0.25 }) as never, {
  refs,
});
const P = b.mesh.positions;
const T = b.mesh.triangles;
const ri = b.mesh.regions.findIndex((r) => r.name === want);
const vs = new Set<number>();
for (let t = 0; t < b.mesh.region.length; t++)
  if (b.mesh.region[t] === ri) for (let k = 0; k < 3; k++) vs.add(T[t * 3 + k]);
const list = [...vs]
  .filter((v) => P[v * 3] > 0)
  .map((v) => [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]].map((x) => x.toFixed(3)))
  .sort((a, c) => Number(a[0]) - Number(c[0]));
console.log(list.map((l) => l.join(" ")).join("\n"));
