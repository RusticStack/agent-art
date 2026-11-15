// P2.23: the eight default views of two saved models, one sheet each, stacked (first above):
// the solid finished part by part against the joined part finished whole.
//   node docs/plans/3d-replan/handover/P2.23/eight.ts <a weapon.json> <b weapon.json> <out.png>
import fs from "node:fs";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";

const [a, b, out] = process.argv.slice(2);
const studio = new Studio();
const pngs: string[] = [];
for (const [k, f] of [a!, b!].entries()) {
  const m = await studio.readMesh(f);
  const s = await studio.sheet(m, { tile: 760, edges: "feature" });
  const p = out!.replace(/\.png$/, `-${k ? "b" : "a"}.png`);
  fs.writeFileSync(p, s.png);
  pngs.push(p);
  console.log(`${p}: ${s.width} x ${s.height}`);
}
await studio.close();
