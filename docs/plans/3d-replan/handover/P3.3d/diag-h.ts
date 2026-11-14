// Diagnostic: the smooth skin's heights at plan points.
// Run: node docs/plans/3d-replan/handover/P3.3d/diag-h.ts <out> x,z x,z ...
import path from "node:path";
import { buildPlanform } from "../../../../../src/core3d/soft/planform.ts";
import {
  planformReferences,
  planformSpec,
} from "../../../../../test/3d/soft/planformcraft.ts";

const out = process.argv[2] ?? "evidence/P3.3d/diag";
const { refs } = planformReferences(path.join(out, "refs"));
const b = buildPlanform("body", planformSpec({ size: 0.25 }) as never, {
  refs,
});
for (const a of process.argv.slice(3)) {
  const [x, z] = a.split(",").map(Number);
  const h = b.planform.heights(x, z);
  console.log(
    `${x}, ${z}: top ${h.top.toFixed(3)} bot ${h.bot.toFixed(3)} d ${h.d.toFixed(3)}`,
  );
}
