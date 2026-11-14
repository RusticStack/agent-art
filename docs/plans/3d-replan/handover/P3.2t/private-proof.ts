// P3.2t private proof runner: the multi-view craft's hull, one wing with its pod and the canopy bump
// through from_views on the traced outlines of a tracing document. Everything it writes goes to <out>,
// which must be the package's private scratch folder. Nothing here names or describes the pictures.
// Run: node docs/plans/3d-replan/handover/P3.2t/private-proof.ts <doc> <views.json> <out> [spec.json]
// spec.json (optional) overrides the calls: { hull: {...from_views spec}, pod: {...}, wing: {...} }.
import fs from "node:fs";
import path from "node:path";
import { refsOf } from "../../../../../src/core3d/ref/refset.ts";
import { buildFromViews } from "../../../../../src/core3d/soft/fromviews.ts";
import { buildSkin } from "../../../../../src/core3d/soft/skin.ts";
import { runIn } from "../../../../../src/core3d/soft/runin.ts";
import { compareOutlines } from "../../../../../src/core3d/compare/outlines.ts";
import {
  findOutline,
  outlineWorld,
  viewFrame,
} from "../../../../../src/core3d/ref/views.ts";
import { concat, mirrored } from "../../../../../test/3d/soft/viewcraft.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";
import type { RegionMesh } from "../../../../../src/core3d/kernel/mesh/types.ts";

const [docFile, viewsFile, out, specFile] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const doc = JSON.parse(fs.readFileSync(docFile, "utf8"));
const views = JSON.parse(fs.readFileSync(viewsFile, "utf8")) as Record<
  string,
  { file: string; origin: [number, number] }
>;
const origin_px = Object.fromEntries(
  Object.entries(views).map(([k, v]) => [k, v.origin]),
);
const refs = {
  ...refsOf(doc),
  files: Object.fromEntries(Object.entries(views).map(([k, v]) => [k, v.file])),
};
for (const p of refs.pictures) if (views[p.name]) p.file = views[p.name].file;
const spec = specFile ? JSON.parse(fs.readFileSync(specFile, "utf8")) : {};
// extra outlines traced as picture pixel polygons: { name, picture, px: [[x, y], ...] }
for (const o of (spec.outlines ?? []) as {
  name: string;
  picture: string;
  px: number[][];
}[]) {
  const px = o.px;
  const xs = px.map((p) => p[0]);
  const ys = px.map((p) => p[1]);
  refs.outlines.push({
    name: o.name,
    picture: o.picture,
    closed: true,
    made_by: "polygon",
    bounds_px: [
      Math.min(...xs),
      Math.min(...ys),
      Math.max(...xs) - Math.min(...xs),
      Math.max(...ys) - Math.min(...ys),
    ],
    segments_px: px.map((p, i) => [...p, ...px[(i + 1) % px.length]]),
  } as never);
}
const calls: string[] = [];
const lines: string[] = [];

const hullSpec = {
  plan: "top_hull",
  profile: "left_hull",
  section: { family: "spine" },
  facets: 0.3,
  origin_px,
  ...(spec.hull ?? {}),
};
calls.push("from_views hull");
const hull = buildFromViews("hull", hullSpec, { refs });
lines.push(...hull.report);
const parts: RegionMesh[] = [hull.mesh];
if (spec.pod !== false) {
  const podSpec = {
    plan: "top_pod",
    profile: "left_pod",
    section: { family: "hex" },
    facets: 0.3,
    origin_px,
    ...(spec.pod ?? {}),
  };
  calls.push("from_views pod");
  const pod = buildFromViews("pod", podSpec, { refs });
  lines.push(...pod.report.slice(0, 4));
  parts.push(pod.mesh, mirrored(pod.mesh));
}
if (spec.wing) {
  // a plate from the wing's top outline at a stated height, run into the hull
  const f = viewFrame(refs, findOutline(refs, spec.wing.outline).picture, {
    origin_px,
  });
  const pts = outlineWorld(
    findOutline(refs, spec.wing.outline),
    f,
    spec.wing.step ?? 12,
  ).map((p) => [p[0], spec.wing.y, p[2]] as [number, number, number]);
  calls.push("plate wing", "run_in wing");
  const w0 = buildSkin("wing", {
    sections: [],
    plate: {
      outline: pts,
      thickness: spec.wing.thickness ?? 0.2,
      edge: { taper: 0.05 },
    },
  });
  const w = runIn("wing_in", w0, hull, { length: spec.wing.run_in ?? 0.6 });
  lines.push(...w.report.slice(0, 1));
  parts.push(w.mesh, mirrored(w.mesh));
}
const model = concat(parts);
const cmp = await compareOutlines(model, refs, {
  silhouette: "x_none",
  bodies: {
    hull: ["top_hull", "left_hull"],
    ...(spec.pod !== false ? { pod: ["top_pod", "left_pod"] } : {}),
  },
  out: path.join(out, "outlines"),
  origin_px,
});
lines.push(
  `calls: ${calls.length} (${calls.join("; ")})`,
  "outline numbers:",
  ...cmp.lines,
);
fs.writeFileSync(path.join(out, "numbers.txt"), lines.join("\n"));
console.log(lines.join("\n"));
const studio = new Studio();
fs.writeFileSync(
  path.join(out, "model-8views.png"),
  (
    await studio.sheet(fromRegionMesh(model, "clay"), {
      edges: "feature",
      light: { key: "upper_front_left", ratio: 4 },
    } as never)
  ).png,
);
await studio.close();
console.log("sheets:", cmp.sheets.join(" "));
