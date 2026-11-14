// Diagnostic: the generated craft with box pod sections; the faults of the build with the
// vertices of the triangles at each fault.
// Run: node docs/plans/3d-replan/handover/P3.3d/diag-sec.ts <out> [size]
import path from "node:path";
import { buildPlanform } from "../../../../../src/core3d/soft/planform.ts";
import { checkMesh } from "../../../../../src/core3d/kernel/mesh/validity.ts";
import {
  BOX,
  planformReferences,
  planformSpec,
  truthBody,
} from "../../../../../test/3d/soft/planformcraft.ts";

const out = process.argv[2] ?? "evidence/P3.3d/diag";
const size = process.argv[3] ? Number(process.argv[3]) : 0;
const { refs } = planformReferences(
  path.join(out, "refs-box"),
  truthBody({ box: true }),
);
const spec = {
  ...planformSpec(size ? { size } : undefined),
  sections: [{ name: "pod", span: "top_pod", ...BOX }],
};
const b = buildPlanform("body", spec as never, { refs });
console.log(b.report.slice(0, 3).join("\n"));
console.log(
  b.report.filter((l) => /^(section|panels|warning)/.test(l)).join("\n"),
);
const r = checkMesh(b.mesh, { listLimit: 4 });
const P = b.mesh.positions;
const T = b.mesh.triangles;
const v = (i: number) =>
  `(${[P[i * 3], P[i * 3 + 1], P[i * 3 + 2]].map((x) => x.toFixed(3)).join(" ")})`;
for (const f of r.faults) {
  console.log(`${f.kind} ${f.region} at ${f.at.join(" ")}: ${f.detail}`);
  for (const t of f.triangles)
    console.log(
      `  tri ${t} ${b.mesh.regions[b.mesh.region[t]]?.name}: ${v(T[t * 3])} ${v(T[t * 3 + 1])} ${v(T[t * 3 + 2])}`,
    );
}
