// P3.2ae use run (not product code): the multi-view craft built from its document, then one
// `closeups` call over the pictures a job file lists (each with its camera, grid, outline and extra
// crops), part crops of the named bodies only. Picture paths and boxes come from the job file
// (outside the repository); nothing here names them.
//   node docs/plans/3d-replan/handover/P3.2ae/closeups.ts <doc> <views.json> <traces.json> <craft.json> <job.json> <out>
// job.json: { "parts": ["pod"], "pad": 0.15, "panelHeight": 360,
//   "pictures": [{ "name", "file", "camera": { view, mpp, origin } | { "basisFile" }, "grid": [c, r],
//                  "outline"?, "extra"?: [{ name, box: [x, y, w, h] }] }] }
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

const [docFile, viewsFile, tracesFile, craftFile, jobFile, out] =
  process.argv.slice(2);
if (!out)
  throw new Error(
    "usage: closeups.ts <doc> <views.json> <traces.json> <craft.json> <job.json> <out>",
  );
type JobPicture = Omit<CloseupPicture, "camera"> & {
  camera:
    | { view: string; mpp: number; origin: [number, number] }
    | { basisFile: string };
};
const job = JSON.parse(fs.readFileSync(jobFile!, "utf8")) as {
  parts?: string[] | boolean;
  pad?: number;
  panelHeight?: number;
  pictures: JobPicture[];
};
const t0 = Date.now();
const { refs, origin_px } = loadRefs(docFile!, viewsFile!, tracesFile!);
const spec = JSON.parse(fs.readFileSync(craftFile!, "utf8")) as CraftSpec;
const k = await MeshKernel.load();
const r = buildCraft("craft", { origin_px, ...spec }, { refs, kernel: k });
const built = (Date.now() - t0) / 1000;
const pictures: CloseupPicture[] = job.pictures.map((p) => {
  const cam =
    "basisFile" in p.camera
      ? {
          basis: JSON.parse(fs.readFileSync(p.camera.basisFile, "utf8")).basis,
        }
      : p.camera;
  return { ...p, camera: cam } as CloseupPicture;
});
const res = await closeups(r.mesh, {
  asset: "the multi-view craft",
  pictures,
  out: out!,
  materials: r.craft.materials,
  parts: job.parts ?? true,
  pad: job.pad ?? 0.15,
  panelHeight: job.panelHeight ?? 360,
});
console.log(`built in ${built.toFixed(1)} s`);
console.log(res.lines.join("\n"));
process.exit(0);
