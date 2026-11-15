// P6.1 (use package, not product code): the multi-view craft built from its document as P3.2ad's
// run does, then rendered through every picture's view (views.ts): the flat pictures at their scale
// and origin, the perspective picture through its solved camera. Picture paths come from the views
// and camera files (outside the repository).
//   node docs/plans/3d-replan/handover/P6.1/craft.ts <doc> <views.json> <traces.json> <craft.json> <cam.json> <out> [k]
// Metres; Y up, nose +Z, the craft's left +X.
import fs from "node:fs";
import { loadRefs } from "../P3.3a/build.ts";
import {
  buildCraft,
  type CraftSpec,
} from "../../../../../src/core3d/soft/craft.ts";
import { MeshKernel } from "../../../../../src/core3d/kernel/mesh/index.ts";
import { materialLook } from "../../../../../src/core3d/soft/rails-paint.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";
import { renderViews, type PicView } from "./views.ts";

const [docFile, viewsFile, tracesFile, craftFile, camFile, out, ks] =
  process.argv.slice(2);
if (!out)
  throw new Error(
    "usage: craft.ts <doc> <views.json> <traces.json> <craft.json> <cam.json> <out> [k]",
  );
const { refs, origin_px } = loadRefs(docFile!, viewsFile!, tracesFile!);
const views = JSON.parse(fs.readFileSync(viewsFile!, "utf8")) as Record<
  string,
  { file: string; view: string; origin: [number, number] }
>;
const mpp: Record<string, number> = {};
for (const p of refs.pictures as {
  name: string;
  scale?: { metres_per_px: number };
}[])
  if (p.scale) mpp[p.name] = p.scale.metres_per_px;
const spec = JSON.parse(fs.readFileSync(craftFile!, "utf8")) as CraftSpec;
const k = await MeshKernel.load();
const r = buildCraft("craft", { origin_px, ...spec }, { refs, kernel: k });
const mesh = r.mesh;
const clay = fromRegionMesh(mesh, "clay");
const colour = fromRegionMesh(mesh, "clay");
const ml = materialLook(mesh, r.craft.materials);
(colour as { faceColors?: unknown }).faceColors = ml.faceColors;
(colour as { regionMaterials?: unknown }).regionMaterials = ml.regionMaterials;
const cam = JSON.parse(fs.readFileSync(camFile!, "utf8")) as {
  picture: string;
  basis: string;
};
const basis = JSON.parse(fs.readFileSync(cam.basis, "utf8")).basis;
const list: PicView[] = [
  { name: "persp", file: cam.picture, basis, distance: 40 },
  ...Object.entries(views)
    .filter(([n]) => mpp[n])
    .map(([n, v]) => ({
      name: n,
      file: v.file,
      flat: { view: v.view, mpp: mpp[n]!, origin: v.origin },
    })),
];
const triBody = Array.from(
  mesh.region,
  (ri) => mesh.regions[ri]!.name.split(":")[0]!.split("~")[0]!,
);
const studio = new Studio();
await renderViews(
  studio as never,
  {
    clay,
    colour,
    colourOpts: {
      colors: true,
      edges: false,
      light: { key: "upper_front_left", ratio: 4 },
    },
    clayOpts: { light: { key: "upper_front_left", ratio: 4 } },
  },
  list,
  out,
  {
    k: Number(ks ?? 2),
    bodies: { positions: mesh.positions, triangles: mesh.triangles, triBody },
  },
);
await studio.close();
process.exit(0);
