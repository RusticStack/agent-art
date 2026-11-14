// P3.3h proof (not product code): the form measure of a built model against a tracing document,
// per region, and with a camera config the perspective sheet with the regions drawn.
// Run: node docs/plans/3d-replan/handover/P3.3h/form.ts <doc> <views.json> <traces.json> <model.json> <regions.json> <out> [cam.json]
// model.json: { positions, triangles, region, regions } as handover/P3.3a/build.ts writes it.
// regions.json: [{ "name": "pod", "span": [x0, x1], "length": [z0, z1] }, { "name": "tail", "body": ["rear", "engine"] }]
import fs from "node:fs";
import path from "node:path";
import { loadRefs } from "../P3.3a/build.ts";
import { formMeasure } from "../../../../../src/core3d/compare/form.ts";
import { makeMesh } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { craftInPicture } from "../../../../../src/core3d/ref/craftview.ts";

const [docFile, viewsFile, tracesFile, modelFile, regionsFile, out, camFile] =
  process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const { refs, origin_px } = loadRefs(docFile, viewsFile, tracesFile);
const m = JSON.parse(fs.readFileSync(modelFile, "utf8"));
const mesh = makeMesh({
  positions: m.positions,
  triangles: m.triangles,
  region: m.region,
  regionNames: m.regions,
});
const regions = JSON.parse(fs.readFileSync(regionsFile, "utf8"));
const t0 = Date.now();
const f = formMeasure(mesh, refs, regions, { origin_px });
const lines = [`form measure in ${Date.now() - t0} ms`, ...f.lines];
if (camFile) {
  const cam = JSON.parse(fs.readFileSync(camFile, "utf8"));
  const p = await craftInPicture(mesh, {
    picture: cam.picture,
    outline: cam.outline,
    parts: cam.parts,
    compare: cam.compare ?? cam.parts,
    store: cam.basis,
    beside: path.join(out, "persp-regions.png"),
    regions,
  });
  lines.push("perspective picture:", ...p.lines);
}
fs.writeFileSync(path.join(out, "form.txt"), lines.join("\n"));
console.log(lines.join("\n"));
