// P7.11 try (development time): one statement file of plates built on a body and drawn in four
// views and close views, with the faces coloured by kind.
// node try.ts <out.png> <sex> <module.ts> <export> [names...]
import { wearBody } from "../../../../../src/core3d/human/wear/body.ts";
import { buildArmour, FACE } from "../../../../../src/core3d/human/wear/armour/plate.ts";
import type { ArmourSpec, ArmourPiece } from "../../../../../src/core3d/human/wear/armour/plate.ts";
import { renderItems, sheet, viewAt } from "./render.ts";
import type { Item, V3 } from "./render.ts";
import { pathToFileURL } from "node:url";
import path from "node:path";

const [out, sex = "male", mod, exp, ...names] = process.argv.slice(2);
const body = wearBody(sex as "male" | "female", { correctives: false });
if (process.env.BONES)
  for (const b of body.skeleton.bones)
    if (!/_[23]\./.test(b.name)) console.log(b.name, b.head.map((x) => x.toFixed(3)).join(","), b.tail.map((x) => x.toFixed(3)).join(","));
const lib = (await import(pathToFileURL(path.resolve(mod)).href))[exp] as Record<string, ArmourSpec>;
const specs = names.length ? names.map((n) => lib[n]) : Object.values(lib);
const pieces: ArmourPiece[] = [];
for (const s of specs) {
  const t = performance.now();
  const p = buildArmour(body, s, [], []);
  console.log(p.reply.split("\n").slice(-1)[0], `${Math.round(performance.now() - t)} ms`, `clearance min ${(p.facts.clearanceMin * 1000).toFixed(1)} mm`);
  pieces.push(p);
}
const KCOL: Record<number, V3> = {
  [FACE.top]: [0.55, 0.57, 0.56],
  [FACE.inner]: [0.3, 0.3, 0.3],
  [FACE.rim]: [0.42, 0.43, 0.42],
  [FACE.panel]: [0.75, 0.75, 0.72],
  [FACE.panelRim]: [0.5, 0.5, 0.48],
  [FACE.fastener]: [0.25, 0.25, 0.27],
  [FACE.pad]: [0.35, 0.33, 0.28],
  [FACE.glass]: [0.12, 0.14, 0.17],
  [FACE.emissive]: [1, 0.35, 0.2],
};
const skin: V3 = [0.86, 0.68, 0.56];
const items: Item[] = [
  { P: body.positions, T: body.triangles, colour: () => skin },
  ...pieces.map((p) => ({
    P: p.positions,
    T: p.triangles,
    colour: (f: number) => {
      const c = KCOL[p.faceKind[f]];
      const lined = p.lines.face.includes(f) ? 0.8 : 1;
      return [c[0] * lined, c[1] * lined, c[2] * lined] as V3;
    },
    gloss: () => 0.3,
    glass: (f: number) => p.faceKind[f] === FACE.glass,
  })),
];
// the pieces' middle for the close views
const lo = [Infinity, Infinity, Infinity],
  hi = [-Infinity, -Infinity, -Infinity];
for (const p of pieces)
  for (let v = 0; v < p.positions.length / 3; v++)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], p.positions[3 * v + k]);
      hi[k] = Math.max(hi[k], p.positions[3 * v + k]);
    }
const mid: V3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
const span = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
const zoom = Math.min(2400, 330 / span);
const four = [0, 90, 180, 270].map((az) => renderItems(items, viewAt(az, 5), 330, 560, [0, 0.9, 0], 290));
const close = [20, 110, 200, 290].map((az) => renderItems(items, viewAt(az, 12), 330, 560, mid, zoom));
await sheet(out, [four, close], [["front", "left", "back", "right"], ["close 20", "close 110", "close 200", "close 290"]], `${specs.map((s) => s.name).join(" + ")} on ${sex}`);
