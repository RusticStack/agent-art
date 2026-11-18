// P7.11 (development time): where a piece's vertices come nearest the body (or inside it), with
// the body region there. node where.ts <sex> <module.ts> <export> <name>
import { wearBody } from "../../../../../src/core3d/human/wear/body.ts";
import { bodyDistance } from "../../../../../src/core3d/human/wear/soft.ts";
import { buildArmour } from "../../../../../src/core3d/human/wear/armour/plate.ts";
import { pathToFileURL } from "node:url";
import path from "node:path";

const [sex, mod, exp, name] = process.argv.slice(2);
const body = wearBody(sex as "male", { correctives: false });
const lib = (await import(pathToFileURL(path.resolve(mod)).href))[exp];
const p = buildArmour(body, lib[name]);
const rows: { d: number; v: number; leaf: string; kind: number }[] = [];
for (let v = 0; v < p.positions.length / 3; v++) {
  const q: [number, number, number] = [p.positions[3 * v], p.positions[3 * v + 1], p.positions[3 * v + 2]];
  const bd = bodyDistance(body, q);
  rows.push({ d: bd.d, v, leaf: bd.tri >= 0 ? body.leafNames[body.leafOfFace[bd.tri]] : "-", kind: 0 });
}
rows.sort((a, b) => a.d - b.d);
const kindOf = (v: number) => {
  for (let f = 0; f < p.triangles.length / 3; f++)
    for (let k = 0; k < 3; k++) if (p.triangles[3 * f + k] === v) return p.faceKind[f];
  return -1;
};
for (const r of rows.slice(0, 12))
  console.log((r.d * 1000).toFixed(1), "mm", r.leaf, "kind", kindOf(r.v), [0, 1, 2].map((k) => p.positions[3 * r.v + k].toFixed(3)).join(","));
