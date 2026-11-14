// P3.2z (not product code): one planform body of a craft document built alone, with its whole reply.
// The craft reply keeps only some of a planform body's lines (no section, panel or sculpt lines);
// this prints all of them. Optional: the body alone in 8 views and close-ups.
// Run: node docs/plans/3d-replan/handover/P3.2z/body.ts <doc> <views.json> <traces.json> <craft.json> <body name> [out dir]
import fs from "node:fs";
import path from "node:path";
import { loadRefs } from "../P3.3a/build.ts";
import {
  buildPlanform,
  type PlanformSpec,
} from "../../../../../src/core3d/soft/planform.ts";
import {
  buildCanopy,
  type CanopySpec,
} from "../../../../../src/core3d/soft/canopy.ts";
import type { RegionMesh } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";

const [docFile, viewsFile, tracesFile, craftFile, name, out] =
  process.argv.slice(2);
const { refs, origin_px } = loadRefs(docFile, viewsFile, tracesFile);
const craft = JSON.parse(fs.readFileSync(craftFile, "utf8")) as {
  bodies: { name: string; spec: PlanformSpec }[];
};
const it = craft.bodies.find((b) => b.name === name) as
  | { name: string; kind?: string; spec: PlanformSpec & CanopySpec }
  | undefined;
if (!it) throw new Error(`no body ${name}`);
const t0 = Date.now();
let b: { mesh: RegionMesh; report: string[] };
if (it.kind === "canopy") {
  // a bubble: its planform body built first, then the bubble on its top
  const on = craft.bodies.find((x) => x.name === it.spec.on);
  if (!on) throw new Error(`no body ${it.spec.on}`);
  const base = buildPlanform(on.name, { origin_px, ...on.spec }, { refs });
  b = buildCanopy(name, it.spec, (x, z) => base.planform.heights(x, z).top);
} else b = buildPlanform(name, { origin_px, ...it.spec }, { refs });
console.log(`built in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
console.log(b.report.join("\n"));
if (out) {
  fs.mkdirSync(out, { recursive: true });
  const studio = new Studio();
  const mesh = fromRegionMesh(b.mesh, "clay");
  const shade = {
    edges: "feature",
    light: { key: "upper_front_left", ratio: 4 },
  } as const;
  fs.writeFileSync(
    path.join(out, "body-8views.png"),
    (await studio.sheet(mesh, { ...shade } as never)).png,
  );
  const close = (
    n: string,
    target: [number, number, number],
    a: number,
    e: number,
    d: number,
  ) => ({ name: n, camera: { target, az: a, el: e, distance: d, fov: 35 } });
  fs.writeFileSync(
    path.join(out, "body-closeups.png"),
    (
      await studio.sheet(mesh, {
        ...shade,
        views: [
          close("pod_front", [4.4, -0.3, 2.2], 30, 25, 8),
          close("pod_front_low", [4.4, -0.5, 3], 20, -5, 7),
          close("hull_top", [0.8, 0.8, 3], 40, 28, 11),
          close("pod_rear", [4.4, -0.3, -2], 140, 25, 8),
        ],
        tile: 700,
        columns: 2,
      } as never)
    ).png,
  );
  await studio.close();
}
