// P7.7 proof: rigid pieces on a body from four sides, clearance at rest and in the test poses.
// node rigid-try.ts <out.png> <sex> <piece...>
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { wearBody } from "../../../../../src/core3d/human/wear/body.ts";
import { buildRigid, RIGID } from "../../../../../src/core3d/human/wear/rigid.ts";
import { fitCheck } from "../../../../../src/core3d/human/wear/fit.ts";
import { renderItems, sheet, toned, viewAt } from "./render.ts";
import type { V3 } from "./render.ts";

const [out, sex = "female", ...names] = process.argv.slice(2);
const cad = await loadCad();
const body = wearBody(sex as "female" | "male");
const pieces = names.map((n) => buildRigid(cad, body, RIGID[n]));
for (const p of pieces) {
  console.log(p.reply);
  console.log(fitCheck(body, p).reply);
}
const skin = toned([0.84, 0.68, 0.58], 0.06);
const plate = toned([0.36, 0.4, 0.34], 0.1);
const rim: V3 = [0.22, 0.24, 0.2];
const items = [
  { P: body.positions, T: body.triangles, colour: skin },
  ...pieces.map((p) => ({ P: p.positions, T: p.triangles, colour: (f: number) => (p.role[f] === 2 ? rim : plate(f)), edges: true })),
];
const tiles = [0, 45, 90, 180].map((az) => renderItems(items, viewAt(az, 5), 420, 760, [0, 0.9, 0], 400));
await sheet(out, [tiles], [["front", "three-quarter", "side", "back"]], `${names.join(", ")} on ${sex}`);
