// P7.7 proof: the hide mask under a shirt, trousers and the hooded cloak (hidden faces red, the
// pieces drawn as see-through edges), and the holes left in each test pose.
// node hide-try.ts <out.png> <sex>
import { wearBody } from "../../../../../src/core3d/human/wear/body.ts";
import { buildSoft } from "../../../../../src/core3d/human/wear/soft.ts";
import { PIECES } from "../../../../../src/core3d/human/wear/pieces.ts";
import { hideMask, holes } from "../../../../../src/core3d/human/wear/hide.ts";
import { renderItems, sheet, toned, viewAt } from "./render.ts";

const [out, sex = "female"] = process.argv.slice(2);
const body = wearBody(sex as "female" | "male");
const shirt = buildSoft(body, PIECES.tshirt);
const trousers = buildSoft(body, PIECES.trousers, [shirt]);
const pieces = [shirt, trousers];
const mask = hideMask(body, pieces);
console.log(mask.reply);
for (const h of holes(body, pieces, mask)) console.log(`  ${h.pose}: ${h.holes} hidden face(s) uncovered`);
const skin = toned([0.84, 0.68, 0.58], 0.06);
const marked = new Set<number>();
mask.hidden.forEach((h, f) => h && marked.add(f));
const shown = [{ P: body.positions, T: body.triangles, colour: skin, marked }];
const tiles = [0, 45, 90, 180].map((az) => renderItems(shown, viewAt(az, 5), 420, 760, [0, 0.9, 0], 400));
const keep = [{ P: body.positions, T: body.triangles, colour: skin, hidden: marked }, ...pieces.map((p) => ({ P: p.positions, T: p.triangles, colour: toned([0.35, 0.42, 0.3], 0.1) }))];
const tiles2 = [0, 45, 90, 180].map((az) => renderItems(keep, viewAt(az, 5), 420, 760, [0, 0.9, 0], 400));
await sheet(out, [tiles, tiles2], [["hidden faces red: front", "three-quarter", "side", "back"], ["export: body without hidden faces, with pieces", "", "", ""]], mask.reply.slice(0, 90));
