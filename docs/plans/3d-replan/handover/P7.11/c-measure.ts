// P7.11c (development time): measures of a dressed armour set at rest, for a design review.
// Per piece: triangles, faces by kind, stated and measured thickness, offset of the inner side
// from the skin and from the nearest clothing, outer surface from the skin, panel count, smallest
// detail (edge lengths on the outer faces), size. Per view (front, left side): the silhouette's
// share that is skin, clothing, soft armour (carrier, pads) and hard armour (plates, glass), in
// height bands; a label picture of each view.
// node c-measure.ts <sex> <set> <out-prefix> [--fix]
import sharp from "sharp";
import { wearBody } from "../../../../../src/core3d/human/wear/body.ts";
import { dressArmour } from "../../../../../src/core3d/human/wear/armour/sets.ts";
import { FACE } from "../../../../../src/core3d/human/wear/armour/plate.ts";
import { TriTree } from "../../../../../src/core3d/rig/geom.ts";

type V3 = [number, number, number];
const args = process.argv.slice(2);
const [sex, set, out] = args;
const body = wearBody(sex as "male" | "female");
const t0 = performance.now();
const d = dressArmour(body, set, { poses: [], fix: args.includes("--fix") });
console.log(`dressed (${args.includes("--fix") ? "fixed" : "not fixed: rest as built"}) in ${Math.round(performance.now() - t0)} ms`);

const P = (A: ArrayLike<number>, v: number): V3 => [A[3 * v], A[3 * v + 1], A[3 * v + 2]];
const dist = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const q = (xs: number[], f: number) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(f * s.length))];
};
const mm = (x: number) => (Number.isFinite(x) ? (x * 1000).toFixed(1) : "-");

const bodyTree = new TriTree({ positions: body.positions, triangles: body.triangles });
const clothPos: number[] = [],
  clothTri: number[] = [];
for (const c of d.dressed.pieces) {
  const o = clothPos.length / 3;
  for (const x of c.positions) clothPos.push(x);
  for (const t of c.triangles) clothTri.push(t + o);
}
const clothTree = new TriTree({ positions: Float64Array.from(clothPos), triangles: Uint32Array.from(clothTri) });

console.log(
  "piece | tris | top/inner/rim/panel/panelRim/fast/pad/glass/emis | thick stated / measured median mm | inner from skin p10/med/p90 mm | inner from clothing med mm | outer from skin med/max mm | panels | edge min/p10 outer mm | size x,y,z mm",
);
let allTris = 0;
for (const p of d.armour) {
  const nt = p.triangles.length / 3;
  allTris += nt;
  const kinds = new Array(9).fill(0);
  for (let f = 0; f < nt; f++) kinds[p.faceKind[f]]++;
  const innerV = new Set<number>(),
    outerV = new Set<number>();
  const innerT: number[] = [];
  const outerEdges: number[] = [];
  for (let f = 0; f < nt; f++) {
    const k = p.faceKind[f];
    const vs = [p.triangles[3 * f], p.triangles[3 * f + 1], p.triangles[3 * f + 2]];
    if (k === FACE.inner) {
      vs.forEach((v) => innerV.add(v));
      innerT.push(...vs);
    } else if (k === FACE.top || k === FACE.glass || k === FACE.panel) {
      vs.forEach((v) => outerV.add(v));
    }
    if (k !== FACE.inner && k !== FACE.pad)
      for (let e = 0; e < 3; e++) {
        const l = dist(P(p.positions, vs[e]), P(p.positions, vs[(e + 1) % 3]));
        if (l > 1e-4) outerEdges.push(l);
      }
  }
  const fromSkin = [...innerV].map((v) => bodyTree.closest(P(p.positions, v), 0.5).point).map((c, i) => dist(c, P(p.positions, [...innerV][i])));
  const fromCloth = [...innerV].map((v) => {
    const c = clothTree.closest(P(p.positions, v), 0.3);
    return c.tri < 0 ? 0.3 : dist(c.point, P(p.positions, v));
  });
  const outerSkin = [...outerV].map((v) => dist(bodyTree.closest(P(p.positions, v), 0.5).point, P(p.positions, v)));
  let thick: number[] = [];
  if (innerT.length) {
    const it = new TriTree({ positions: p.positions, triangles: Uint32Array.from(innerT) });
    for (let f = 0; f < nt; f++) {
      if (p.faceKind[f] !== FACE.top) continue;
      const c: V3 = [0, 0, 0];
      for (let k = 0; k < 3; k++) for (let j = 0; j < 3; j++) c[j] += p.positions[3 * p.triangles[3 * f + k] + j] / 3;
      const r = it.closest(c, 0.1);
      if (r.tri >= 0) thick.push(dist(r.point, c));
    }
  }
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  for (let v = 0; v < p.positions.length / 3; v++)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], p.positions[3 * v + k]);
      hi[k] = Math.max(hi[k], p.positions[3 * v + k]);
    }
  console.log(
    [
      p.name,
      nt,
      kinds.join("/"),
      `${mm(p.spec.thickness ?? NaN)} / ${mm(q(thick, 0.5))}`,
      `${mm(q(fromSkin, 0.1))}/${mm(q(fromSkin, 0.5))}/${mm(q(fromSkin, 0.9))}`,
      mm(q(fromCloth, 0.5)),
      `${mm(q(outerSkin, 0.5))}/${mm(q(outerSkin, 1))}`,
      p.angular?.panels ?? "-",
      `${mm(q(outerEdges, 0))}/${mm(q(outerEdges, 0.1))}`,
      [0, 1, 2].map((k) => Math.round((hi[k] - lo[k]) * 1000)).join(","),
    ].join(" | "),
  );
}
const clothTris = d.dressed.pieces.reduce((a, c) => a + c.triangles.length / 3, 0);
console.log(`triangles: armour ${allTris} in ${d.armour.length} pieces, clothing ${clothTris} in ${d.dressed.pieces.length} pieces, body ${body.triangles.length / 3} (${d.dressed.mask.count} hidden)`);

// silhouette shares per view
const RES = 0.002;
const LAB = { bg: 0, skin: 1, cloth: 2, soft: 3, hard: 4 };
const COL: Record<number, V3> = { 0: [235, 235, 230], 1: [222, 170, 140], 2: [110, 120, 95], 3: [70, 90, 140], 4: [40, 40, 44] };
const views: { name: string; d: V3; u: V3 }[] = [
  { name: "front", d: [0, 0, 1], u: [1, 0, 0] },
  { name: "left side", d: [1, 0, 0], u: [0, 0, -1] },
];
const items: { P: ArrayLike<number>; T: ArrayLike<number>; lab: (f: number) => number; skip?: (f: number) => boolean }[] = [
  { P: body.positions, T: body.triangles, lab: () => LAB.skin, skip: (f) => d.dressed.mask.hidden[f] === 1 },
  ...d.dressed.pieces.map((c) => ({ P: c.positions, T: c.triangles, lab: () => LAB.cloth })),
  ...d.armour.map((p) => ({
    P: p.positions,
    T: p.triangles,
    lab: (f: number) => {
      const fam = p.families[p.family[f]];
      return p.faceKind[f] === FACE.pad || fam === "carrier" || fam === "pad" || fam === "rubber" ? LAB.soft : LAB.hard;
    },
  })),
];
for (const vw of views) {
  const W = Math.ceil(1.2 / RES),
    H = Math.ceil(2.0 / RES);
  const zb = new Float32Array(W * H).fill(-Infinity);
  const lb = new Uint8Array(W * H);
  for (const it of items) {
    const nt = it.T.length / 3;
    for (let f = 0; f < nt; f++) {
      if (it.skip?.(f)) continue;
      const pts = [0, 1, 2].map((k) => {
        const v = P(it.P, it.T[3 * f + k]);
        return [
          (v[0] * vw.u[0] + v[1] * vw.u[1] + v[2] * vw.u[2] + 0.6) / RES,
          (2.0 - v[1]) / RES,
          v[0] * vw.d[0] + v[1] * vw.d[1] + v[2] * vw.d[2],
        ];
      });
      const x0 = Math.max(0, Math.floor(Math.min(...pts.map((p) => p[0])))),
        x1 = Math.min(W - 1, Math.ceil(Math.max(...pts.map((p) => p[0]))));
      const y0 = Math.max(0, Math.floor(Math.min(...pts.map((p) => p[1])))),
        y1 = Math.min(H - 1, Math.ceil(Math.max(...pts.map((p) => p[1]))));
      const [a, b, c] = pts;
      const den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
      if (Math.abs(den) < 1e-12) continue;
      const L = it.lab(f);
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const px = x + 0.5,
            py = y + 0.5;
          const w0 = ((b[1] - c[1]) * (px - c[0]) + (c[0] - b[0]) * (py - c[1])) / den;
          const w1 = ((c[1] - a[1]) * (px - c[0]) + (a[0] - c[0]) * (py - c[1])) / den;
          const w2 = 1 - w0 - w1;
          if (w0 < 0 || w1 < 0 || w2 < 0) continue;
          const z = w0 * a[2] + w1 * b[2] + w2 * c[2];
          const i = y * W + x;
          if (z > zb[i]) ((zb[i] = z), (lb[i] = L));
        }
    }
  }
  const bands: [string, number, number][] = [
    ["head (above 1.50 m)", 1.5, 3],
    ["trunk and arms (0.95 to 1.50 m)", 0.95, 1.5],
    ["legs (0.10 to 0.95 m)", 0.1, 0.95],
    ["feet (below 0.10 m)", -1, 0.1],
    ["whole", -1, 3],
  ];
  console.log(`\n${vw.name} view, share of the silhouette (skin / clothing / soft armour / hard armour):`);
  for (const [name, ylo, yhi] of bands) {
    const n = [0, 0, 0, 0, 0];
    for (let y = 0; y < H; y++) {
      const wy = 2.0 - (y + 0.5) * RES;
      if (wy < ylo || wy >= yhi) continue;
      for (let x = 0; x < W; x++) n[lb[y * W + x]]++;
    }
    const s = n[1] + n[2] + n[3] + n[4];
    console.log(`  ${name}: ${[1, 2, 3, 4].map((k) => `${((100 * n[k]) / (s || 1)).toFixed(0)} %`).join(" / ")} of ${(s * RES * RES).toFixed(3)} m2`);
  }
  const img = Buffer.alloc(W * H * 3);
  for (let i = 0; i < W * H; i++) for (let c = 0; c < 3; c++) img[3 * i + c] = COL[lb[i]][c];
  const file = `${out}-${vw.name.replace(" ", "-")}.png`;
  await sharp(img, { raw: { width: W, height: H, channels: 3 } }).png().toFile(file);
  console.log(`  picture ${file} (skin tan, clothing olive, soft armour blue, hard armour near black)`);
}
