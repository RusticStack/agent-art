// P7.11c (development time): proof sheets of a form set over the under-suit, flat colours by
// paint family, one key light: (a) upper half three-quarter front from above, (b) level back,
// (c) helmet three-quarter and side; optionally each beside a target crop (paths given as
// arguments, never named here; sheets with crops go only to the private folder).
// node d-sheet.ts <out-prefix> <sex> <set> [--a crop] [--b crop] [--b2 crop] [--c1 crop] [--c2 crop] [morph=value ...]
import sharp from "sharp";
import { wearBody } from "../../../../../src/core3d/human/wear/body.ts";
import { dressArmour } from "../../../../../src/core3d/human/wear/armour/sets.ts";
import { FACE } from "../../../../../src/core3d/human/wear/armour/plate.ts";
import { renderItems, sheet, viewAt } from "./render.ts";
import type { Item, Tile, V3 } from "./render.ts";
import { crossPairs } from "../../../../../src/core3d/human/wear/cross.ts";

const args = process.argv.slice(2);
const [out, sex, set] = args;
const opt = (k: string) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : undefined;
};
const morphs: Record<string, number> = {};
for (const a of args.slice(3))
  if (/^[a-z_]+=[-\d.]+$/.test(a))
    morphs[a.split("=")[0]] = Number(a.split("=")[1]);
const body = wearBody(
  sex as "male" | "female",
  Object.keys(morphs).length ? { morphs } : {},
);
const d = dressArmour(body, set, { poses: [], fix: false });
console.log(d.reply);

const hex = (s: string): V3 => {
  const n = parseInt(s.slice(1), 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};
export const FLAT: Record<string, string> = {
  suit: "#1c1d20",
  form: "#2c2e33",
  plate: "#4a4e55",
  mask: "#d4d2ca",
  accent: "#a8342a",
  fittings: "#232427",
  glass: "#14181e",
};
const skin: V3 = [0.84, 0.67, 0.56];
// rest crossings with the body and the suit marked red (--marks)
const marks = new Map<string, Set<number>>();
if (args.includes("--marks"))
  for (const p of d.armour) {
    const s = new Set<number>();
    for (const t of crossPairs(
      p.positions,
      p.triangles,
      body.positions,
      body.triangles,
    ).a)
      s.add(t);
    for (const u of d.dressed.pieces)
      for (const t of crossPairs(
        p.positions,
        p.triangles,
        u.positions,
        u.triangles,
      ).a)
        s.add(t);
    if (s.size) marks.set(p.name, s);
  }
const items: Item[] = [
  {
    P: body.positions,
    T: body.triangles,
    colour: () => skin,
    hidden: d.dressed.mask.hidden,
  },
  ...d.dressed.pieces.map((p) => ({
    P: p.positions,
    T: p.triangles,
    colour: () => hex(FLAT.suit),
  })),
  ...d.armour.map((p) => ({
    P: p.positions,
    T: p.triangles,
    colour: (f: number) => hex(FLAT[p.families[p.family[f]]] ?? FLAT.plate),
    gloss: (f: number) => (p.faceKind[f] === FACE.glass ? 0.6 : 0.15),
    glass: (f: number) => p.faceKind[f] === FACE.glass,
    marked: marks.get(p.name),
  })),
];
const TW = 420,
  TH = 560;
async function crop(
  path: string | undefined,
  part?: { top: number; height: number },
): Promise<Tile | null> {
  if (!path) return null;
  let img = sharp(path);
  if (part) {
    const m = await sharp(path).metadata();
    img = sharp(path).extract({
      left: 0,
      top: Math.round(m.height! * part.top),
      width: m.width!,
      height: Math.round(m.height! * part.height),
    });
  }
  const buf = await img
    .resize(TW, TH, { fit: "contain", background: { r: 236, g: 236, b: 232 } })
    .removeAlpha()
    .raw()
    .toBuffer();
  return { w: TW, h: TH, img: new Uint8Array(buf) };
}
const headY = (() => {
  const h = d.armour.find((p) => p.name.startsWith("helmet"));
  if (!h) return 1.68;
  let lo = Infinity,
    hi = -Infinity;
  for (let v = 0; v < h.positions.length / 3; v++) {
    lo = Math.min(lo, h.positions[3 * v + 1]);
    hi = Math.max(hi, h.positions[3 * v + 1]);
  }
  return (lo + hi) / 2;
})();
const a1 = renderItems(items, viewAt(35, 25), TW, TH, [0, 1.38, 0.02], 560);
const a2 = renderItems(items, viewAt(0, 10), TW, TH, [0, 1.38, 0.02], 560);
const a3 = renderItems(items, viewAt(90, 0), TW, TH, [0, 1.38, 0.0], 560);
const b1 = renderItems(items, viewAt(180, 0), TW, TH, [0, 1.0, 0], 290);
const b2 = renderItems(items, viewAt(180, 0), TW, TH, [0, 1.38, 0.0], 560);
const c1 = renderItems(items, viewAt(35, 8), TW, TH, [0, headY, 0.03], 1000);
const c2 = renderItems(items, viewAt(90, 0), TW, TH, [0, headY, 0.03], 1000);
const c3 = renderItems(items, viewAt(0, 0), TW, TH, [0, headY, 0.03], 1000);
const ta = await crop(opt("--a"), { top: 0, height: 0.5 });
const tb = await crop(opt("--b"));
const tb2 = await crop(opt("--b2"));
const tc1 = await crop(opt("--c1"));
const tc2 = await crop(opt("--c2"));
const withT = (tiles: [Tile | null, string][]) =>
  tiles.filter((t) => t[0]) as [Tile, string][];
const title = `${set} on ${sex}${Object.keys(morphs).length ? " " + JSON.stringify(morphs) : ""}`;
const rowA = withT([
  [a1, "ours: 3/4 front from 25 deg above"],
  [ta, "target"],
  [a2, "ours: front"],
  [a3, "ours: left side"],
]);
await sheet(
  `${out}-a-upper.png`,
  [rowA.map((t) => t[0])],
  [rowA.map((t) => t[1])],
  `${title}: (a) upper half, flat colours`,
);
const rowB = withT([
  [b1, "ours: back"],
  [b2, "ours: back, upper"],
  [tb, "target"],
  [tb2, "target"],
]);
await sheet(
  `${out}-b-back.png`,
  [rowB.map((t) => t[0])],
  [rowB.map((t) => t[1])],
  `${title}: (b) level back view`,
);
const rowC = withT([
  [c1, "ours: 3/4"],
  [tc1, "target"],
  [c2, "ours: side"],
  [tc2, "target"],
  [c3, "ours: front"],
]);
await sheet(
  `${out}-c-helmet.png`,
  [rowC.map((t) => t[0])],
  [rowC.map((t) => t[1])],
  `${title}: (c) helmet`,
);
void sharp;
console.log(`sheets ${out}-a-upper.png, -b-back.png, -c-helmet.png`);
