// P3.3i plan diagnosis (not product code): the craft document's first planform body built alone;
// prints the plan triangulation's faults (triangles turned over, edges used more than twice) and
// the layout lines near a stated plan point.
// Run: node docs/plans/3d-replan/handover/P3.3i/plandiag.ts <doc> <views.json> <traces.json> <craft.json> [x,z] [radius]
import fs from "node:fs";
import { loadRefs } from "../P3.3a/build.ts";
import { buildPlanform } from "../../../../../src/core3d/soft/planform.ts";
import { checkMesh } from "../../../../../src/core3d/kernel/mesh/validity.ts";

const [docFile, viewsFile, tracesFile, craftFile, at, rad] =
  process.argv.slice(2);
const { refs, origin_px } = loadRefs(docFile, viewsFile, tracesFile);
const craft = JSON.parse(fs.readFileSync(craftFile, "utf8"));
const body = craft.bodies.find((b: { kind: string }) => b.kind === "planform");
const r = buildPlanform("body", { origin_px, ...body.spec }, { refs });
const chk = checkMesh(r.mesh);
console.log(chk.ok ? "valid" : chk.message);
const { pts, tris } = r.planform.plan;
const P = (i: number) => pts[i];
let flipped = 0;
for (const t of tris) {
  const [a, b, c] = t.map(P);
  const ar = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  if (ar <= 0) {
    flipped++;
    console.log(
      `flipped/zero tri ${t} area ${ar.toFixed(5)} at ${a.map((v) => v.toFixed(3))} ${b.map((v) => v.toFixed(3))} ${c.map((v) => v.toFixed(3))}`,
    );
  }
}
const use = new Map<string, number>();
for (const t of tris)
  for (let k = 0; k < 3; k++) {
    const a = t[k];
    const b = t[(k + 1) % 3];
    const key = `${a},${b}`;
    use.set(key, (use.get(key) ?? 0) + 1);
  }
for (const [k, n] of use)
  if (n > 1) console.log(`directed edge ${k} used ${n} times`);
console.log(
  `plan: ${pts.length} points, ${tris.length} triangles, ${flipped} turned over`,
);
if (at) {
  const [x, z] = at.split(",").map(Number);
  const R = Number(rad ?? 0.6);
  pts.forEach((p, i) => {
    if (Math.hypot(p[0] - x, p[1] - z) < R)
      console.log(`point ${i} [${p[0].toFixed(3)}, ${p[1].toFixed(3)}]`);
  });
  for (const l of r.planform.plan.layout ?? [])
    if (l.pts.some((p) => Math.hypot(p[0] - x, p[1] - z) < R))
      console.log(
        `line ${l.kind} ${l.name ?? ""}: ${l.pts.map((p) => `[${p[0].toFixed(3)}, ${p[1].toFixed(3)}]`).join(" ")}`,
      );
}
for (const l of r.report)
  if (/NOT valid|warning|cut|refus/.test(l)) console.log(l.slice(0, 400));
