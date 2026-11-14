// Quick trial: the generated blended craft's truth, its outlines, the planform rebuild's reply.
// Run: node docs/plans/3d-replan/handover/P3.3c/try.ts <out> [facet size] [sheets]
import fs from "node:fs";
import path from "node:path";
import { buildPlanform } from "../../../../../src/core3d/soft/planform.ts";
import { checkMesh } from "../../../../../src/core3d/kernel/mesh/validity.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";
import {
  planformReferences,
  planformSpec,
} from "../../../../../test/3d/soft/planformcraft.ts";

const out = process.argv[2] ?? "evidence/P3.3c/try";
const size =
  process.argv[3] && process.argv[3] !== "-"
    ? Number(process.argv[3])
    : undefined;
fs.mkdirSync(out, { recursive: true });
let t0 = Date.now();
const { refs, truth } = planformReferences(path.join(out, "refs"));
const c = checkMesh(truth);
console.log(
  `truth: ${truth.triangles.length / 3} triangles, ${c.ok ? "valid" : c.message} (${Date.now() - t0} ms)`,
);
t0 = Date.now();
const b = buildPlanform(
  "body",
  planformSpec(size ? { size } : undefined) as never,
  { refs },
);
console.log(`built in ${Date.now() - t0} ms`);
console.log(b.report.join("\n"));
const { outlineNumbers } =
  await import("../../../../../src/core3d/compare/outlines.ts");
console.log(
  outlineNumbers(
    b.mesh,
    refs,
    ["left_all", "left_hull", "left_pod", "front_all", "top_all"].map((o) => ({
      outline: o,
    })),
    { tolerance: 0.05 },
  ).lines.join("\n"),
);
if (process.argv[4]) {
  const studio = new Studio();
  for (const [n, m] of [
    ["truth", truth],
    ["rebuild", b.mesh],
  ] as const)
    fs.writeFileSync(
      path.join(out, `${n}-8views.png`),
      (
        await studio.sheet(fromRegionMesh(m, "clay"), {
          edges: "feature",
          light: { key: "upper_front_left", ratio: 4 },
        } as never)
      ).png,
    );
  await studio.close();
}
