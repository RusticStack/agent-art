// P7.11b try (development time): a stack of armour statements built in order (each over the ones
// it names), drawn in four views and four close views with faces coloured by kind, plus the
// angular facts and the rest clearance of each piece.
// node b-try.ts <out.png> <sex> <names...>   (name "x>y,z": x built over y and z; "x>all")
import { wearBody } from "../../../../../src/core3d/human/wear/body.ts";
import { FACE } from "../../../../../src/core3d/human/wear/armour/plate.ts";
import type { ArmourPiece } from "../../../../../src/core3d/human/wear/armour/plate.ts";
import { ANGULAR } from "../../../../../src/core3d/human/wear/armour/angular.ts";
import { ARMOUR } from "../../../../../src/core3d/human/wear/armour/library.ts";
import { LIMBS } from "../../../../../src/core3d/human/wear/armour/limbs.ts";
import { buildStack } from "../../../../../src/core3d/human/wear/armour/stack.ts";
import type { StackEntry } from "../../../../../src/core3d/human/wear/armour/stack.ts";
import { fitCheck } from "../../../../../src/core3d/human/wear/fit.ts";
import { renderItems, sheet, viewAt } from "./render.ts";
import type { Item, V3 } from "./render.ts";

const [out, sex = "male", ...names] = process.argv.slice(2);
const body = wearBody(sex as "male" | "female", { correctives: false });
const lib = { ...ARMOUR, ...ANGULAR, ...LIMBS };
const entries: StackEntry[] = names.map((n) => {
  const [name, over] = n.split(">");
  if (!lib[name]) throw new Error(`no piece ${name}`);
  return { spec: lib[name], ...(over ? { over: over === "all" ? "all" : over.split(",") } : {}) };
});
const t = performance.now();
const pieces: ArmourPiece[] = buildStack(body, entries);
console.log(`built in ${Math.round(performance.now() - t)} ms`);
const REST = { name: "rest", pose: { name: "rest", bones: {} }, driver: "hips" };
for (const p of pieces) {
  const f = fitCheck(body, p, [], [REST]);
  console.log(p.reply.split("\n").slice(-2).join(" | "), `| rest clearance ${(f.poses[0].clearanceMin * 1000).toFixed(1)} mm`);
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
    colour: (f: number) => KCOL[p.faceKind[f]],
    gloss: () => 0.3,
    glass: (f: number) => p.faceKind[f] === FACE.glass,
  })),
];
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
const zoom = Math.min(2400, 300 / span);
const four = [0, 90, 180, 270].map((az) => renderItems(items, viewAt(az, 5), 330, 560, [0, 0.9, 0], 290));
const close = [20, 110, 200, 290].map((az) => renderItems(items, viewAt(az, 12), 330, 560, mid, zoom));
await sheet(out, [four, close], [["front", "left", "back", "right"], ["close 20", "close 110", "close 200", "close 290"]], `${names.join(" + ")} on ${sex}`);
