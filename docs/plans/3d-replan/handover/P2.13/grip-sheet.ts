// P2.13 item 2: a swelled grip with a 7 mm rounded front and back strap (public geometry).
// Run: node docs/plans/3d-replan/handover/P2.13/grip-sheet.ts <out dir>, then the look CLI on
// <out>/grip.json. Prints the profile's reply lines.
import fs from "node:fs";
import path from "node:path";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { buildProfile } from "../../../../../src/core3d/hard/profile.ts";
import type { ProfileSpec } from "../../../../../src/core3d/hard/profile.ts";
import { refLines } from "../../../../../src/core3d/hard/refs.ts";
import { meshToJSON } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { partMesh } from "../../../../../src/core3d/place/index.ts";

const [out = "evidence/P2.13/grip"] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const cad = await loadCad();
const t = performance.now();
const p = buildProfile(cad, "grip", {
  outline: {
    start: [0, 0],
    segments: [
      { to: [0.045, 0] },
      { to: [0.0465, -0.0025] },
      { to: [0.062, -0.1] },
      { to: [0.022, -0.11] },
      { to: [0.004, -0.06] },
    ],
    close: true,
  },
  width: 0.03,
  across: { round: 0.007 },
  swell: [
    { at: 0.01, width: 0.029 },
    { at: 0.03, width: 0.033 },
    { at: 0.05, width: 0.026 },
  ],
} as ProfileSpec);
console.log(`built in ${Math.round(performance.now() - t)} ms`);
for (const l of refLines(p)) console.log(l);
fs.writeFileSync(
  path.join(out, "grip.json"),
  JSON.stringify(meshToJSON(partMesh(cad, p, 0.0001))),
);
console.log(`-> ${path.join(out, "grip.json")}`);
