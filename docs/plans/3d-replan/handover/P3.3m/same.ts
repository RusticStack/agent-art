// P3.3m (not product code): builds one craft document and compares its mesh with an earlier build's
// model.json (positions stored as float32, so within 1e-5 m; triangles and region names exactly).
// Shows that documents without the new statements build to the same mesh after the P3.3m changes.
// Run: node docs/plans/3d-replan/handover/P3.3m/same.ts <doc> <views.json> <traces.json> <craft.json> <earlier model.json>
import fs from "node:fs";
import { loadRefs } from "../P3.3a/build.ts";
import {
  buildCraft,
  type CraftSpec,
} from "../../../../../src/core3d/soft/craft.ts";
import { MeshKernel } from "../../../../../src/core3d/kernel/mesh/index.ts";

const [docFile, viewsFile, tracesFile, craftFile, beforeFile] =
  process.argv.slice(2);
const { refs, origin_px } = loadRefs(docFile, viewsFile, tracesFile);
const spec = JSON.parse(fs.readFileSync(craftFile, "utf8")) as CraftSpec;
const k = await MeshKernel.load();
const r = buildCraft("craft", { origin_px, ...spec }, { refs, kernel: k });
const m = r.mesh;
const b = JSON.parse(fs.readFileSync(beforeFile, "utf8")) as {
  positions: number[];
  triangles: number[];
  region: number[];
  regions: { name: string }[] | string[];
};
const nameOf = (x: { name: string } | string) =>
  typeof x === "string" ? x : x.name;
let worst = 0;
const samePos = b.positions.length === m.positions.length;
if (samePos)
  b.positions.forEach((v, i) => {
    worst = Math.max(worst, Math.abs(v - m.positions[i]));
  });
const sameTri =
  b.triangles.length === m.triangles.length &&
  b.triangles.every((v, i) => v === m.triangles[i]);
const sameReg =
  b.region.length === m.region.length &&
  b.region.every(
    (v, i) => nameOf(b.regions[v]) === m.regions[m.region[i]].name,
  );
console.log(
  `now ${m.triangles.length / 3} triangles, ${m.positions.length / 3} vertices, valid ${m.check?.ok}; before ${b.triangles.length / 3} triangles, ${b.positions.length / 3} vertices`,
);
console.log(
  samePos && sameTri && sameReg && worst < 1e-5
    ? `the same mesh as before (positions within ${worst.toExponential(1)} m, every triangle and region name equal)`
    : `DIFFERS: positions ${samePos ? `most ${worst}` : "count differs"}, triangles ${sameTri}, regions ${sameReg}`,
);
