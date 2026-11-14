// P3.3i quick build (not product code): one craft document built, no sheets; prints validity,
// triangles, least flat face and the reply lines that match a filter.
// Run: node docs/plans/3d-replan/handover/P3.3i/quick.ts <doc> <views.json> <traces.json> <craft.json> [filter regex]
import fs from "node:fs";
import { loadRefs } from "../P3.3a/build.ts";
import {
  buildCraft,
  type CraftSpec,
} from "../../../../../src/core3d/soft/craft.ts";
import { MeshKernel } from "../../../../../src/core3d/kernel/mesh/index.ts";
import { checkMesh } from "../../../../../src/core3d/kernel/mesh/validity.ts";
import { faceAngles } from "../../../../../src/core3d/kernel/mesh/face-angles.ts";

const [docFile, viewsFile, tracesFile, craftFile, filter] =
  process.argv.slice(2);
const { refs, origin_px } = loadRefs(docFile, viewsFile, tracesFile);
const spec = JSON.parse(fs.readFileSync(craftFile, "utf8")) as CraftSpec;
const k = await MeshKernel.load();
const t0 = Date.now();
try {
  const r = buildCraft("craft", { origin_px, ...spec }, { refs, kernel: k });
  const chk = checkMesh(r.mesh);
  const fa = faceAngles(r.mesh.positions, r.mesh.triangles);
  console.log(
    `${chk.ok ? "valid" : "NOT valid: " + chk.message}; ${chk.pieces} piece(s); ${r.mesh.triangles.length / 3} triangles; least flat face ${fa.least.toFixed(2)} deg; under 10 deg ${fa.under10}; ${((Date.now() - t0) / 1000).toFixed(1)} s`,
  );
  const re = new RegExp(
    filter ?? "NOT valid|refus|left out|warning|drawn|fold",
  );
  for (const l of r.report) if (re.test(l)) console.log(l.slice(0, 600));
} catch (e) {
  console.log(`refused: ${(e as Error).message}`);
}
