// P6.2 use run (not product code): the multi-view craft built from its document as P6.1's craft.ts
// does, then every picture's close-up sheets by one `closeups` call: the flat pictures at their
// scale and origin, the perspective picture through its solved camera. Picture paths come from the
// views and camera files (outside the repository).
//   node docs/plans/3d-replan/handover/P6.2/craft.ts <doc> <views.json> <traces.json> <craft.json> <cam.json> <out> [pictures, comma list] [grid cols x rows]
// Metres; Y up, nose +Z, the craft's left +X.
import fs from "node:fs";
import { loadRefs } from "../P3.3a/build.ts";
import {
  buildCraft,
  type CraftSpec,
} from "../../../../../src/core3d/soft/craft.ts";
import { MeshKernel } from "../../../../../src/core3d/kernel/mesh/index.ts";
import {
  closeups,
  type CloseupPicture,
} from "../../../../../src/core3d/compare/closeups.ts";

const [docFile, viewsFile, tracesFile, craftFile, camFile, out, only, gridArg] =
  process.argv.slice(2);
if (!out)
  throw new Error(
    "usage: craft.ts <doc> <views.json> <traces.json> <craft.json> <cam.json> <out> [pictures] [colsxrows]",
  );
const t0 = Date.now();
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
const built = (Date.now() - t0) / 1000;
const cam = JSON.parse(fs.readFileSync(camFile!, "utf8")) as {
  picture: string;
  basis: string;
  outline?: string;
};
const basis = JSON.parse(fs.readFileSync(cam.basis, "utf8")).basis;
const grid = gridArg
  ? (gridArg.split("x").map(Number) as [number, number])
  : undefined;
const pictures: CloseupPicture[] = [
  {
    name: "persp",
    file: cam.picture,
    camera: { basis },
    ...(cam.outline ? { outline: cam.outline } : {}),
  },
  ...Object.entries(views)
    .filter(([n]) => mpp[n])
    .map(([n, v]) => ({
      name: n,
      file: v.file,
      camera: { view: v.view, mpp: mpp[n]!, origin: v.origin },
    })),
].filter((p) => !only || only.split(",").includes(p.name));
const res = await closeups(r.mesh, {
  asset: "the multi-view craft",
  pictures: pictures.map((p) => (grid ? { ...p, grid } : p)),
  out,
  materials: r.craft.materials,
  pad: 0.15,
  panelHeight: 440,
});
console.log(`built in ${built.toFixed(1)} s`);
console.log(res.lines.join("\n"));
process.exit(0);
