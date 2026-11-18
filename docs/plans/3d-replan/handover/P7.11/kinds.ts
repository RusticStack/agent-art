// P7.11 (development time): per face kind of a piece, its faces and the distance of its corners
// from a point (the helmet's centre). node kinds.ts <sex> <module.ts> <export> <name> x y z
import { wearBody } from "../../../../../src/core3d/human/wear/body.ts";
import { buildArmour, FACE_NAMES } from "../../../../../src/core3d/human/wear/armour/plate.ts";
import { pathToFileURL } from "node:url";
import path from "node:path";

const [sex, mod, exp, name, x, y, z] = process.argv.slice(2);
const body = wearBody(sex as "male", { correctives: false });
const lib = (await import(pathToFileURL(path.resolve(mod)).href))[exp];
const p = buildArmour(body, lib[name]);
const c = [Number(x), Number(y), Number(z)];
const stats = new Map<number, number[]>();
for (let f = 0; f < p.faceKind.length; f++) {
  const k = p.faceKind[f];
  const v = p.triangles[3 * f];
  const d = Math.hypot(p.positions[3 * v] - c[0], p.positions[3 * v + 1] - c[1], p.positions[3 * v + 2] - c[2]);
  const s = stats.get(k) ?? [];
  s.push(d);
  stats.set(k, s);
}
for (const [k, s] of stats) console.log(FACE_NAMES[k], s.length, "min", Math.min(...s).toFixed(3), "max", Math.max(...s).toFixed(3));
