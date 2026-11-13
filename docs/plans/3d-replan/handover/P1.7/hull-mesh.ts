// Proof helper (not product code): the trial hull of P0.14 round E (dense form, all bodies joined),
// written as a mesh file for the camera op. Coordinates as P0.14: Y up, nose to +Z, port +X, metres.
//   node docs/plans/3d-replan/handover/P1.7/hull-mesh.ts <out.json> [bodies.json]
import fs from "node:fs";
import path from "node:path";
import { MeshKernel } from "../../../../../src/core3d/kernel/mesh/index.ts";
import { denseForm } from "../P0.14/route-e.ts";
import type { BodiesFile } from "../P0.14/route-e.ts";

const [out, bodies] = process.argv.slice(2);
const here = import.meta.dirname;
const bf: BodiesFile = JSON.parse(
  fs.readFileSync(
    bodies ?? path.join(here, "..", "P0.14", "bodies-e-r2.json"),
    "utf8",
  ),
);
const k = await MeshKernel.load();
const { mesh } = denseForm(k, bf);
fs.writeFileSync(
  out,
  JSON.stringify({
    positions: Array.from(mesh.positions, (v) => Math.round(v * 1e5) / 1e5),
    indices: Array.from(mesh.triangles),
  }),
);
console.log(`${out}: ${mesh.triangles.length / 3} triangles`);
