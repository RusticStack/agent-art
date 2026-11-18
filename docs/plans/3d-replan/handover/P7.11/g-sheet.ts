// P7.11c (development time): checkpoint sheets of the stated trooper (helmet and upper body) in
// flat colours by paint family, with the measures the design is checked against: helmet size,
// colour shares inside the helmet's outline, the armour's share of the upper silhouette, breadth
// over the pauldrons, torso depth, the armour's bottom below the navel, bolts and canisters.
// Optional target crops go in the first column (paths given as arguments, never named here;
// sheets with crops go only to the private folder).
// node g-sheet.ts <out-prefix> <sex> [--hA crop] [--hB crop] [--uB crop] [--uD crop] [--run crop]
import fs from "node:fs";
import sharp from "sharp";
import {
  wearBody,
  leafSet,
  pointOf,
} from "../../../../../src/core3d/human/wear/body.ts";
import { TriTree } from "../../../../../src/core3d/rig/geom.ts";
import { dressArmour } from "../../../../../src/core3d/human/wear/armour/sets.ts";
import type { StatedPiece } from "../../../../../src/core3d/human/wear/armour/stated.ts";
import { renderItems, sheet } from "./render.ts";
import type { Item, Tile, V3, View } from "./render.ts";

const args = process.argv.slice(2);
const [out, sex] = args;
const opt = (k: string) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : undefined;
};
const body = wearBody(sex as "male" | "female");
const d = dressArmour(body, "trooper", { poses: [], fix: false });
const suit = d.dressed.pieces[0];
const A = d.armour as StatedPiece[];
const piece = (n: string) => A.find((p) => p.name === n);
const hex = (s: string): V3 => {
  const n = parseInt(s.slice(1), 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};
const FLAT: Record<string, string> = {
  suit: "#1c1d20",
  form: "#2c2e33",
  plate: "#4a4e55",
  mask: "#d4d2ca",
  accent: "#a8342a",
  fittings: "#232427",
  glass: "#14181e",
  groove: "#16171a",
};
const skin: V3 = [0.84, 0.67, 0.56];
const items: Item[] = [
  {
    P: body.positions,
    T: body.triangles,
    colour: () => skin,
    hidden: d.dressed.hidden,
  },
  { P: suit.positions, T: suit.triangles, colour: () => hex(FLAT.suit) },
  ...A.map((p) => ({
    P: p.positions,
    T: p.triangles,
    colour: (f: number) => hex(FLAT[p.families[p.family[f]]] ?? FLAT.plate),
    gloss: (f: number) =>
      ["glass", "fittings"].includes(p.families[p.family[f]]) ? 0.55 : 0.12,
  })),
];
/** A camera: azimuth from the front round to the left, elevation, roll (degrees). */
function view(az: number, el: number, roll = 0): View {
  const a = (az * Math.PI) / 180,
    e = (el * Math.PI) / 180,
    r = (roll * Math.PI) / 180;
  const dir: V3 = [
    Math.sin(a) * Math.cos(e),
    Math.sin(e),
    Math.cos(a) * Math.cos(e),
  ];
  const cr = (x: V3, y: V3): V3 => [
    x[1] * y[2] - x[2] * y[1],
    x[2] * y[0] - x[0] * y[2],
    x[0] * y[1] - x[1] * y[0],
  ];
  const nrm = (x: V3): V3 => {
    const l = Math.hypot(...x) || 1;
    return [x[0] / l, x[1] / l, x[2] / l];
  };
  const right = nrm(cr([0, 1, 0], dir));
  const up0 = cr(dir, right);
  const up: V3 = [0, 1, 2].map(
    (k) => up0[k] * Math.cos(r) + right[k] * Math.sin(r),
  ) as V3;
  return { dir, up };
}
const ext = (ps: { positions: ArrayLike<number> }[]) => {
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  for (const p of ps)
    for (let v = 0; v < p.positions.length / 3; v++)
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], p.positions[3 * v + k]);
        hi[k] = Math.max(hi[k], p.positions[3 * v + k]);
      }
  return {
    lo,
    hi,
    size: [0, 1, 2].map((k) => Math.round((hi[k] - lo[k]) * 1000)),
  };
};
const helm = A.filter((p) => p.name.startsWith("helmet"));
const he = ext(helm);
const hc: V3 = [0, (he.lo[1] + he.hi[1]) / 2, (he.lo[2] + he.hi[2]) / 2];
const te = ext(A.filter((p) => !p.name.startsWith("helmet")));
const tcy = (te.lo[1] + he.hi[1]) / 2;
const HV: Record<string, [View, string]> = {
  "H-tA": [
    view(34, 26, -18),
    "three-quarter from above (the target's camera, by eye)",
  ],
  "H-tB": [view(96, 20, -8), "side from above (the target's camera, by eye)"],
  "H-q": [view(35, 8), "three-quarter"],
  "H-front": [view(0, 0), "front"],
  "H-side": [view(90, 0), "left side"],
  "H-back": [view(150, 5), "back three-quarter"],
};
const UV: Record<string, [View, string]> = {
  "t-B": [
    view(112, 16),
    "side from above (the target's camera, by eye; arms at rest)",
  ],
  "t-D": [view(-20, 20), "front from above (the target's camera, by eye)"],
  "t-run": [view(-22, 6), "front three-quarter (as the bulk reference)"],
  "u-front": [view(0, 8), "front"],
  "u-side": [view(90, 0), "left side"],
  "u-back": [view(180, 0), "back"],
};
const tiles: Record<string, Tile> = {};
for (const [k, [v]] of Object.entries(HV))
  tiles[k] = renderItems(items, v, 560, 600, hc, 1500);
for (const [k, [v]] of Object.entries(UV))
  tiles[k] = renderItems(items, v, 560, 700, [0, tcy, 0], 600);

// ---- colour shares inside the helmet's outline (unlit classes, by hue)
const CLS: Record<string, V3> = {
  white: [0, 0, 1],
  dark: [0, 1, 0],
  red: [0, 1, 1],
  glass: [1, 0, 1],
  other: [1, 1, 0],
};
const helmClass = (p: StatedPiece, f: number): V3 => {
  const fam = p.families[p.family[f]];
  if (!p.name.startsWith("helmet")) return CLS.other;
  if (fam === "mask") return CLS.white;
  if (fam === "accent") return CLS.red;
  if (fam === "glass") return CLS.glass;
  return CLS.dark;
};
const classItems: Item[] = [
  { P: suit.positions, T: suit.triangles, colour: () => CLS.other },
  ...A.map((p) => ({
    P: p.positions,
    T: p.triangles,
    colour: (f: number) => helmClass(p, f),
  })),
];
const count = (t: Tile) => {
  const n: Record<string, number> = {
    white: 0,
    dark: 0,
    red: 0,
    glass: 0,
    other: 0,
    suit: 0,
    arm: 0,
  };
  for (let i = 0; i < t.w * t.h; i++) {
    const r = t.img[3 * i],
      g = t.img[3 * i + 1],
      b = t.img[3 * i + 2];
    if (r > 200 && g > 200 && b > 195 && Math.abs(r - g) < 8) continue; // background
    const R = r > 40,
      G = g > 40,
      B = b > 40;
    if (!R && !G && B) n.white++;
    else if (!R && G && !B) n.dark++;
    else if (!R && G && B) n.red++;
    else if (R && !G && B) (n.arm++, n.glass++);
    else if (R && G && !B) n.other++;
    else if (R && !G && !B) n.suit++;
  }
  return n;
};
const pc = (a: number, b: number) => Math.round((100 * a) / Math.max(1, b));
const shares: Record<string, Record<string, number>> = {};
for (const [k, [v]] of Object.entries(HV)) {
  const n = count(renderItems(classItems, v, 560, 600, hc, 1500));
  const tot = n.white + n.dark + n.red + n.glass;
  shares[k] = {
    white: pc(n.white, tot),
    red: pc(n.red, tot),
    sockets: pc(n.glass, tot),
    dark: pc(n.dark, tot),
  };
}
// ---- the armour's share of the upper silhouette (head to hips): suit on the trunk and on the arms
const armLeaves = leafSet(body, [
  "left_upper_arm",
  "right_upper_arm",
  "left_forearm",
  "right_forearm",
  "left_palm",
  "right_palm",
  "left_hand_back",
  "right_hand_back",
]);
const silItems: Item[] = [
  {
    P: body.positions,
    T: body.triangles,
    colour: (f: number) =>
      armLeaves.has(body.leafOfFace[f]) ? CLS.glass : [1, 0, 0],
    hidden: d.dressed.hidden,
  },
  {
    P: suit.positions,
    T: suit.triangles,
    colour: (f: number) =>
      armLeaves.has(body.leafOfFace[f]) ? CLS.glass : [1, 0, 0],
  },
  ...A.map((p) => ({
    P: p.positions,
    T: p.triangles,
    colour: () => CLS.other,
  })),
];
const navel = pointOf(body, { landmark: "navel" });
const hips = navel[1] - 0.16;
const silOf = (v: View) => {
  const top = he.hi[1],
    h = top - hips;
  const t = renderItems(
    silItems,
    v,
    600,
    700,
    [0, (top + hips) / 2, 0],
    690 / h,
  );
  const n = count(t);
  return {
    withArms: pc(n.other, n.other + n.suit + n.arm),
    trunk: pc(n.other, n.other + n.suit),
  };
};
const silF = silOf(view(0, 0)),
  silS = silOf(view(90, 0));
// ---- sizes
const mm = (x: number) => Math.round(x * 1000);
const hf = piece("helmet_trooper")?.helmetFacts;
const pa = [piece("pauldron"), piece("pauldron_r")].filter(
  (p): p is StatedPiece => !!p,
);
const pe = ext(pa);
const p1 = pa.length ? ext([pa[0]]) : null;
const cu = piece("cuirass");
const bu = piece("back_unit");
const cuE = cu ? ext([cu]) : null;
const cuBE = cu && bu ? ext([cu, bu]) : null;
// the chest's depth at the pectoral peak
const pecY = cu ? cu.stated.P[cu.stated.names.indexOf("m_N0")][1] : 0;
const chestLeaves = leafSet(body, [
  "chest",
  "upper_back",
  "left_breast",
  "right_breast",
]);
let zf = -Infinity,
  zb = Infinity;
for (let v = 0; v < body.positions.length / 3; v++) {
  if (
    !chestLeaves.has(body.leafOfVertex[v]) ||
    Math.abs(body.positions[3 * v + 1] - pecY) > 0.02
  )
    continue;
  zf = Math.max(zf, body.positions[3 * v + 2]);
  zb = Math.min(zb, body.positions[3 * v + 2]);
}
const chestDepth = zf - zb;
const corner = (p: StatedPiece | undefined, n: string) =>
  p ? p.stated.P[p.stated.names.indexOf(n)] : undefined;
const near = (q: V3 | undefined) => {
  if (!q) return NaN;
  let best = Infinity;
  for (let v = 0; v < body.positions.length / 3; v++)
    best = Math.min(
      best,
      Math.hypot(
        body.positions[3 * v] - q[0],
        body.positions[3 * v + 1] - q[1],
        body.positions[3 * v + 2] - q[2],
      ),
    );
  return best;
};
const lm = piece("lames");
const overhang =
  corner(cu, "m_P0") && corner(lm, "m_lm0")
    ? corner(cu, "m_P0")![2] - corner(lm, "m_lm0")![2]
    : NaN;
const all = ext(A);
const bolt = piece("bolt"),
  can = piece("can_a");
const facts = {
  sex,
  helmet: hf
    ? {
        wide: mm(hf.W),
        long: mm(hf.L),
        high: mm(hf.H),
        lw: +(hf.L / hf.W).toFixed(2),
        chinDrop: mm(hf.drop),
        nearestHead: +(hf.dmin * 1000).toFixed(1),
      }
    : null,
  helmetShares: shares,
  upperSilhouette: { front: silF, side: silS },
  breadthOverPauldrons: pe.size[0],
  pauldronLongest: p1 ? Math.max(...p1.size) : null,
  torsoDepth: cuE?.size[2],
  torsoDepthWithBackUnit: cuBE?.size[2],
  chestDepth: mm(chestDepth),
  depthOverChest: cuBE
    ? +(cuBE.size[2] / (chestDepth * 1000)).toFixed(2)
    : null,
  pectoralStandoff: mm(near(corner(cu, "N2"))),
  overhangOverFirstLame: mm(overhang),
  bottomBelowNavel: mm(navel[1] - all.lo[1]),
  boltAcross: bolt ? ext([bolt]).size[0] : null,
  boltProud:
    bolt && cu
      ? mm(
          Math.max(
            ...bolt.stated.P.map(
              (q) =>
                new TriTree({
                  positions: Float64Array.from(cu.positions),
                  triangles: Uint32Array.from(cu.triangles),
                }).closest(q, 0.1).dist,
            ),
          ),
        )
      : null,
  canisterAcross: can ? ext([can]).size[0] : null,
  triangles: A.reduce((s, p) => s + p.triangles.length / 3, 0),
  pieces: A.length,
};
fs.writeFileSync(`${out}-facts.json`, JSON.stringify(facts, null, 1));
console.log(JSON.stringify(facts));
// ---- sheets (target crops in the first column when given)
async function cropTile(
  path: string | undefined,
  w: number,
  h: number,
): Promise<Tile | null> {
  if (!path) return null;
  const buf = await sharp(path)
    .resize(w, h, { fit: "contain", background: { r: 236, g: 236, b: 232 } })
    .removeAlpha()
    .raw()
    .toBuffer();
  return { w, h, img: new Uint8Array(buf) };
}
const sh = (k: string) =>
  `${shares[k].white} % white, ${shares[k].red} % red, ${shares[k].sockets} % sockets`;
const title = `stated trooper on ${sex}`;
const hA = await cropTile(opt("--hA"), 560, 600),
  hB = await cropTile(opt("--hB"), 560, 600);
const rowsH: [Tile, string][][] = [
  [
    ...(hA ? [[hA, "target"] as [Tile, string]] : []),
    [tiles["H-tA"], `ours: ${HV["H-tA"][1]}; ${sh("H-tA")}`],
    [tiles["H-q"], `ours: three-quarter; ${sh("H-q")}`],
  ],
  [
    ...(hB ? [[hB, "target"] as [Tile, string]] : []),
    [tiles["H-tB"], `ours: ${HV["H-tB"][1]}; ${sh("H-tB")}`],
    [tiles["H-side"], `ours: left side; ${sh("H-side")}`],
  ],
  [
    [tiles["H-front"], `ours: front; ${sh("H-front")}`],
    [tiles["H-back"], "ours: back three-quarter"],
  ],
];
await sheet(
  `${out}-helmet.png`,
  rowsH.map((r) => r.map((t) => t[0])),
  rowsH.map((r) => r.map((t) => t[1])),
  `${title}: helmet ${facts.helmet?.wide} wide x ${facts.helmet?.long} long x ${facts.helmet?.high} high, chin point ${facts.helmet?.chinDrop} below the chin`,
);
const uB = await cropTile(opt("--uB"), 560, 700),
  uD = await cropTile(opt("--uD"), 560, 700),
  run = await cropTile(opt("--run"), 560, 700);
const rowsU: [Tile, string][][] = [
  [
    ...(uB ? [[uB, "target"] as [Tile, string]] : []),
    [tiles["t-B"], `ours: ${UV["t-B"][1]}`],
    [
      tiles["u-side"],
      `ours: left side; armour ${silS.withArms} % of the upper silhouette (${silS.trunk} % without the arms)`,
    ],
  ],
  [
    ...(uD ? [[uD, "target"] as [Tile, string]] : []),
    [tiles["t-D"], `ours: ${UV["t-D"][1]}`],
    [
      tiles["u-front"],
      `ours: front; armour ${silF.withArms} % (${silF.trunk} % without the arms)`,
    ],
  ],
  [
    ...(run ? [[run, "bulk reference"] as [Tile, string]] : []),
    [tiles["t-run"], `ours: ${UV["t-run"][1]}`],
    [tiles["u-back"], "ours: back"],
  ],
];
await sheet(
  `${out}-upper.png`,
  rowsU.map((r) => r.map((t) => t[0])),
  rowsU.map((r) => r.map((t) => t[1])),
  `${title}: ${facts.breadthOverPauldrons} over the pauldrons, ${facts.torsoDepthWithBackUnit} deep with the back unit (${facts.depthOverChest} chest depths), bottom ${facts.bottomBelowNavel} below the navel`,
);
console.log(`sheets ${out}-helmet.png, ${out}-upper.png`);
