// P7.11b proof (development time): a set dressed over its clothing on a base (and a morph mix),
// painted, drawn in six views at rest and in every test pose with the crossing faces marked red;
// prints the fit table. node b-set.ts <out-prefix> <sex> <set> [morph=value ...] [--nopaint]
import { wearBody } from "../../../../../src/core3d/human/wear/body.ts";
import { dressArmour, SET_PAINT } from "../../../../../src/core3d/human/wear/armour/sets.ts";
import { paintArmour } from "../../../../../src/core3d/human/wear/armour/paint.ts";
import { paintPiece } from "../../../../../src/core3d/human/wear/paint.ts";
import { OUTFITS, PAINTS } from "../../../../../src/core3d/human/wear/outfits.ts";
import { FACE } from "../../../../../src/core3d/human/wear/armour/plate.ts";
import { poseBody, posePiece, solveFitPose } from "../../../../../src/core3d/human/wear/fit.ts";
import { crossPairs } from "../../../../../src/core3d/human/wear/cross.ts";
import { renderItems, sheet, viewAt } from "./render.ts";
import type { Item, V3 } from "./render.ts";

void OUTFITS;
const args = process.argv.slice(2);
const [out, sex, set] = args;
const morphs: Record<string, number> = {};
for (const a of args.slice(3)) if (a.includes("=")) morphs[a.split("=")[0]] = Number(a.split("=")[1]);
const nopaint = args.includes("--nopaint");
const body = wearBody(sex as "male" | "female", Object.keys(morphs).length ? { morphs } : {});
const d = dressArmour(body, set);
console.log(d.reply);
d.armour.forEach((p, i) => {
  const f = d.fit[i];
  const bad = f.poses.filter((r) => r.crossBody > 0).map((r) => `${r.pose}:${r.crossBody}`);
  if (bad.length) console.log(`  ${p.name}: ${bad.join(" ")}`);
});
console.log(`clothing: ${d.dressed.totals.map((t) => `${t.pose} ${t.body}/${t.layers}`).join(", ")}`);

// paint: armour by its set paint, clothing by the shooter paints
type Tex = { size: number; rgba: Uint8ClampedArray };
const texOf = new Map<string, { uv: Float32Array; tex: Tex; emit?: Tex }>();
if (!nopaint) {
  const t = performance.now();
  for (const p of d.armour) {
    const pa = paintArmour(p, SET_PAINT[set]);
    const m = pa.input.maps;
    texOf.set(p.name, {
      uv: pa.input.layout.uv as Float32Array,
      tex: { size: m.size, rgba: m.baseColor },
      emit: { size: m.size, rgba: m.emissive },
    });
  }
  for (const p of d.dressed.pieces) {
    const spec = PAINTS.shooter[p.name] ?? PAINTS.shooter[p.name.replace(/_r$/, "")] ?? { material: "cloth", colour: "#3a3c38" };
    const pp = paintPiece(p, spec as never);
    texOf.set(p.name, { uv: pp.input.layout.uv as Float32Array, tex: { size: pp.input.maps.size, rgba: pp.input.maps.baseColor } });
  }
  console.log(`painted in ${Math.round(performance.now() - t)} ms`);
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
function items(P: (p: { positions: Float64Array }, i: number) => ArrayLike<number>, bodyP: ArrayLike<number>, marked?: Map<string, Set<number>>, bodyMarked?: Set<number>): Item[] {
  const list: Item[] = [{ P: bodyP, T: body.triangles, colour: () => skin, hidden: d.dressed.mask.hidden, marked: bodyMarked }];
  d.dressed.pieces.forEach((p, i) => {
    const t = texOf.get(p.name);
    list.push({ P: P(p, -1 - i), T: p.triangles, colour: () => [0.35, 0.37, 0.33], ...(t ? { uv: t.uv, tex: t.tex } : {}), marked: marked?.get(p.name) });
  });
  d.armour.forEach((p, i) => {
    const t = texOf.get(p.name);
    list.push({
      P: P(p, i),
      T: p.triangles,
      colour: (f: number) => KCOL[p.faceKind[f]],
      gloss: (f: number) => (p.faceKind[f] === FACE.pad ? 0 : 0.35),
      glass: (f: number) => p.faceKind[f] === FACE.glass,
      ...(t ? { uv: t.uv, tex: t.tex, emit: t.emit } : {}),
      marked: marked?.get(p.name),
    });
  });
  return list;
}
const rest = items((p) => p.positions, body.positions);
const six = [0, 60, 120, 180, 240, 300].map((az) => renderItems(rest, viewAt(az, 5), 300, 560, [0, 0.92, 0], 290));
const close = [0, 45, 135, 180, 270, 315].map((az) => renderItems(rest, viewAt(az, 8), 300, 560, [0, 1.42, 0], 900));
await sheet(`${out}-rest.png`, [six, close], [["front", "60", "120", "back", "240", "300"], ["close front", "close 45", "close 135", "close back", "close 270", "close 315"]], `${set} set on ${sex}${Object.keys(morphs).length ? " " + JSON.stringify(morphs) : ""}: six views at rest and close`);
// poses with the crossing faces marked
const tiles = [];
const labels = [];
for (const fp of d.dressed.poses) {
  const pose = solveFitPose(body, fp.pose);
  const B = poseBody(body, pose);
  const posed = new Map<string, Float64Array>();
  for (const p of [...d.dressed.pieces, ...d.armour]) posed.set(p.name, posePiece(body, p, pose));
  const marked = new Map<string, Set<number>>();
  const bodyMarked = new Set<number>();
  let n = 0;
  for (const p of d.armour) {
    const c = crossPairs(posed.get(p.name)!, p.triangles, B, body.triangles);
    const s = c.a;
    for (const b of c.b) bodyMarked.add(b);
    n += s.size ? 1 : 0;
    if (s.size) marked.set(p.name, s);
  }
  const it = items((p) => posed.get((p as { name: string }).name)!, B, marked, bodyMarked);
  tiles.push(renderItems(it, viewAt(30, 5), 300, 560, [0, 0.85, 0], 290));
  labels.push(`${fp.name}: ${n} pieces cross`);
}
await sheet(`${out}-poses.png`, [tiles.slice(0, 4), tiles.slice(4, 8)], [labels.slice(0, 4), labels.slice(4, 8)], `${set} set on ${sex}: test poses, crossings with the body red`);
