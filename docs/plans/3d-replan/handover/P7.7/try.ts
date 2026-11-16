// P7.7 trial (development time): one soft piece on a base, rendered from four sides.
// node try.ts <out.png> <sex> <piece name>
import { wearBody } from "../../../../../src/core3d/human/wear/body.ts";
import { buildSoft } from "../../../../../src/core3d/human/wear/soft.ts";
import type { SoftSpec } from "../../../../../src/core3d/human/wear/soft.ts";
import { PIECES } from "../../../../../src/core3d/human/wear/pieces.ts";
import { renderItems, sheet, toned, viewAt } from "./render.ts";
import type { V3 } from "./render.ts";

const [out, sex = "female", name = "tshirt"] = process.argv.slice(2);
const t0 = performance.now();
const body = wearBody(sex as "female" | "male", { correctives: false });
console.log(`body ${body.ms} ms`);
const spec = PIECES[name] as SoftSpec;
const piece = buildSoft(body, spec);
console.log(piece.reply);
const skin = toned([0.84, 0.68, 0.58], 0.06);
const cloth = toned([0.35, 0.42, 0.3], 0.12);
const rim: V3 = [0.25, 0.3, 0.2];
const items = [
  { P: body.positions, T: body.triangles, colour: skin },
  { P: piece.positions, T: piece.triangles, colour: (f: number) => (piece.role[f] === 2 ? rim : piece.role[f] === 3 ? ([0.28, 0.33, 0.24] as V3) : cloth(f)), edges: true },
];
const tiles = [0, 45, 90, 180].map((az) => renderItems(items, viewAt(az, 5), 420, 760, [0, 0.9, 0], 400));
await sheet(out, [tiles], [["front", "three-quarter", "side", "back"]], `${name} on ${sex}: ${piece.facts.faces} faces, clearance min ${(piece.facts.clearanceMin * 1000).toFixed(1)} mm`);
console.log(`done ${Math.round(performance.now() - t0)} ms`);
