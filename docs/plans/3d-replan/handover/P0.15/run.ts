// P0.15 runs: head and left hand at three sizes, face variants a/b/c, snapped vs free.
// Usage: node run.ts <extract dir> <hand-joints.json> <evidence dir> [round]   (round: r1 | r2)
import fs from "node:fs";
import path from "node:path";
import { loadClosed, facetValid as facet, render, viewAt, sheet, add, sub, scl, norm, cross, dot, dist } from "./lib.ts";
import type { V3, Dense, FacetOpts, FacetResult, Box } from "./lib.ts";

const [dir, jointsFile, ev, round = "r1"] = process.argv.slice(2);
fs.mkdirSync(ev, { recursive: true });
const R2 = round === "r2";
const log: string[] = [];
const out = (s: string) => (console.log(s), log.push(s));

// ---------- head ----------
const head = loadClosed(path.join(dir, "mh-female-head.obj"));
out(`head dense: ${head.P.length} vertices (${head.base} base), ${head.T.length / 3} triangles, neck cap apex ${head.apexIn} m out`);
const HP = head.P.slice(0, head.base);
/** Surface point seen in the front view at (x, y): the base vertex with the largest z within 3 mm. */
const front = (x: number, y: number): V3 => {
  let b: V3 | null = null;
  for (const r of [0.003, 0.006, 0.01]) {
    for (const p of HP) if (Math.hypot(p[0] - x, p[1] - y) < r && (!b || p[2] > b[2])) b = p;
    if (b) break;
  }
  if (!b) throw new Error(`no surface at front (${x}, ${y})`);
  return b;
};
/** Surface point seen in the side view from +x at (y, z). */
const side = (y: number, z: number): V3 => {
  let b: V3 | null = null;
  for (const r of [0.003, 0.006, 0.01]) {
    for (const p of HP) if (Math.hypot(p[1] - y, p[2] - z) < r && (!b || p[0] > b[0])) b = p;
    if (b) break;
  }
  if (!b) throw new Error(`no surface at side (${y}, ${z})`);
  return b;
};

// region sizes (middle), metres; first box that holds the point wins
const k = R2 ? 1 : 1;
const headBoxes = (m: number): Box[] => [
  { name: "nose", min: [-0.02, 1.437, 0.115], max: [0.02, 1.49, 0.2], size: 0.010 * m },
  { name: "lips", min: [-0.03, 1.405, 0.11], max: [0.03, 1.437, 0.2], size: (R2 ? 0.009 : 0.010) * m },
  { name: "eyes", min: [-0.058, 1.47, 0.085], max: [0.058, 1.51, 0.2], size: (R2 ? 0.010 : 0.012) * m },
  { name: "ear R", min: [-0.09, 1.425, -0.01], max: [-0.062, 1.515, 0.075], size: 0.012 * m },
  { name: "ear L", min: [0.062, 1.425, -0.01], max: [0.09, 1.515, 0.075], size: 0.012 * m },
  { name: "face", min: [-0.09, 1.37, 0.07], max: [0.09, 1.515, 0.2], size: (R2 ? 0.018 : 0.020) * k * m },
  { name: "forehead", min: [-0.09, 1.515, 0.06], max: [0.09, 1.6, 0.2], size: 0.024 * m },
  { name: "neck", min: [-0.09, 1.37, -0.06], max: [0.09, 1.42, 0.07], size: 0.028 * m },
];
const headLines = (): V3[][] => [
  // jaw line from the chin to under the ear
  [front(0, 1.384), front(0.03, 1.392), front(0.055, 1.408), side(1.422, 0.075), side(1.44, 0.05)],
  // brow ridge
  [front(0, 1.5), front(0.02, 1.502), front(0.04, 1.502), front(0.056, 1.494)],
  // side of the nose bridge to the wing
  [front(0.006, 1.483), front(0.013, 1.456), front(0.018, 1.447)],
  // cheekbone
  [front(0.03, 1.465), front(0.05, 1.468), front(0.064, 1.476)],
  // nasolabial fold
  [front(0.018, 1.446), front(0.027, 1.428)],
  ...(R2
    ? [
        // round 2: chin front, mouth corner to chin
        [front(0.012, 1.4), front(0.024, 1.414)],
        [front(0.024, 1.426), front(0.02, 1.41)],
      ]
    : []),
];
const headFacets = (): V3[][] => [
  // nose: side plane and wing
  [front(0.005, 1.482), front(0.011, 1.456), front(0.017, 1.464)],
  [front(0.011, 1.456), front(0.019, 1.446), front(0.012, 1.444)],
  // lips: upper lip plane, lower lip plane
  [front(0.002, 1.432), front(0.021, 1.427), front(0.004, 1.428)],
  [front(0.002, 1.416), front(0.004, 1.423), front(0.02, 1.423)],
  // eye: upper lid plane, under-eye plane
  [front(0.02, 1.494), front(0.046, 1.495), front(0.033, 1.49)],
  [front(0.022, 1.478), front(0.034, 1.472), front(0.046, 1.48)],
  // ear: three planes on the outer ear (side view)
  [side(1.495, 0.045), side(1.47, 0.03), side(1.45, 0.05)],
];

const SIZES: [string, number][] = [["coarse", 1.5], ["middle", 1], ["fine", 0.65]];
const base = (m: number): FacetOpts => ({
  size: 0.032 * m, uneven: 0.6, seed: 11, creaseDeg: 50, boxes: headBoxes(m), symmetry: true, minAngle: 12, relax: false,
});
const fmt = (r: FacetResult) => JSON.stringify(r.stats);
const VIEWS: [string, number, number][] = [["front", 0, 0], ["side", 90, 0], ["3/4", 35, 10], ["back", 180, 0]];
const HC: V3 = [0, 1.485, 0.053];
const tilesOf = (P: V3[], T: number[], views: [string, number, number][], c: V3, fit: number, size = 300) =>
  views.map(([, a, e]) => render(P, T, viewAt(a, e), size, c, fit));

const results: Record<string, FacetResult> = {};
const run = (name: string, d: Dense, o: FacetOpts) => {
  const r = facet(d, o);
  results[name] = r;
  out(`${round} ${name}: ${fmt(r)}`);
  return r;
};

// step 3: three sizes with lines (variant b)
const headRows: Uint8Array[][] = [tilesOf(head.P, head.T, VIEWS, HC, 0.12)];
const headLabels: string[][] = [VIEWS.map((v) => "dense base " + v[0])];
for (const [s, m] of SIZES) {
  const r = run(`head ${s} (b)`, head, { ...base(m), lines: headLines() });
  headRows.push(tilesOf(r.P, r.T, VIEWS, HC, 0.12));
  headLabels.push(VIEWS.map((v) => `${s}: ${r.stats.triangles} tris, ${v[0]}`));
}
await sheet(path.join(ev, `head-sizes-${round}.png`), headRows, 300, headLabels, `head, seeded facets with stated crease lines, key light upper front left (${round})`);

// step 4: middle a / b / c
const va = run("head middle (a) seeds only", head, base(1));
const vb = results["head middle (b)"];
const vc = run("head middle (c) seeds+lines+stated facets", head, { ...base(1), lines: headLines(), facets: headFacets() });
const V2: [string, number, number][] = [["front", 0, 0], ["3/4", 35, 10], ["side", 90, 0]];
await sheet(
  path.join(ev, `head-variants-${round}.png`),
  [va, vb, vc].map((r) => tilesOf(r.P, r.T, V2, [0, 1.46, 0.08], 0.085, 360)),
  360,
  ["a seeds only", "b + crease lines", "c + stated facets"].map((l, i) => V2.map((v) => `${l}: ${[va, vb, vc][i].stats.triangles} tris, ${v[0]}`)),
  `head middle size, face close-up: variants a, b, c (${round})`,
);

// step 5: free (corners relaxed off the base vertices) vs snapped (corners are base vertices)
const free = run("head middle (b) free corners", head, { ...base(1), lines: headLines(), relax: true });
await sheet(
  path.join(ev, `head-snapped-free-${round}.png`),
  [vb, free].map((r) => tilesOf(r.P, r.T, V2, [0, 1.46, 0.08], 0.085, 360)),
  360,
  [V2.map((v) => `snapped (corners on base vertices) ${v[0]}`), V2.map((v) => `free (relaxed corners) ${v[0]}`)],
  `head middle (b): snapped vs free corners (${round})`,
);

// ---------- hand ----------
const hand = loadClosed(path.join(dir, "mh-female-hand-left.obj"));
out(`hand dense: ${hand.P.length} vertices (${hand.base} base), ${hand.T.length / 3} triangles, wrist cap apex ${hand.apexIn} m out`);
const J = JSON.parse(fs.readFileSync(jointsFile, "utf8")) as Record<string, V3>;
const wrist = J["wrist.L head"];
const mcp = [2, 3, 4, 5].map((f) => J[`finger${f}-1.L head`]);
const axis = norm(sub(mcp[1], wrist));
const across = norm(sub(mcp[0], mcp[3])); // index to little finger
let back = norm(cross(axis, across));
// the back of the hand faces +x in the rest pose (palm to the body)
if (back[0] < 0) back = scl(back, -1);
const tM = dot(sub(mcp[1], wrist), axis);
const handSize = (m: number) => (p: V3) => {
  const t = dot(sub(p, wrist), axis);
  const nearThumb = dist(p, J["finger1-2.L head"]) < 0.035 || dist(p, J["finger1-3.L head"]) < 0.03;
  if (t > tM * 0.97 || nearThumb) return (R2 ? 0.008 : 0.009) * m; // fingers and thumb
  return 0.02 * m; // back of hand and palm
};
const HAP = hand.P.slice(0, hand.base);
const near = (p: V3): V3 => {
  let b = HAP[0], bd = Infinity;
  for (const q of HAP) {
    const d = dist(p, q);
    if (d < bd) ((bd = d), (b = q));
  }
  return b;
};
const ring = (j: V3, dirv: V3, r: number, sides = 4): V3[] => {
  const s1 = norm(cross(dirv, back));
  const b1 = norm(cross(s1, dirv));
  const pts: V3[] = [];
  for (let i = 0; i < sides; i++) {
    const a = (2 * Math.PI * i) / sides;
    pts.push(near(add(j, add(scl(b1, r * Math.cos(a)), scl(s1, r * Math.sin(a))))));
  }
  return [...pts, pts[0]];
};
// round 2: fingers as rings of stated corners (n sides at every joint and a tip point), no seeds on them
const isFinger = (p: V3) => dot(sub(p, wrist), axis) > tM * 0.97 || dist(p, J["finger1-2.L head"]) < 0.035 || dist(p, J["finger1-3.L head"]) < 0.03;
const ringLines = (sides: number): V3[][] => {
  const L: V3[][] = [mcp.map((m) => near(add(m, scl(back, 0.012))))];
  for (const f of [1, 2, 3, 4, 5]) {
    for (const s of f === 1 ? [2, 3] : [1, 2, 3]) {
      const j = J[`finger${f}-${s}.L head`], t = J[`finger${f}-${s}.L tail`];
      const r = f === 1 ? 0.009 : 0.007;
      L.push(ring(j, norm(sub(t, j)), r, sides));
      // a second ring mid-segment keeps the segment a straight prism
      L.push(ring(scl(add(j, t), 0.5), norm(sub(t, j)), r, sides));
    }
    L.push([near(J[`finger${f}-3.L tail`])]);
  }
  return L;
};
const handLines = (): V3[][] => {
  const L: V3[][] = [mcp.map((m) => near(add(m, scl(back, 0.012))))]; // knuckle row on the back
  for (const f of [1, 2, 3, 4, 5])
    for (const s of [2, 3]) {
      const j = J[`finger${f}-${s}.L head`], t = J[`finger${f}-${s}.L tail`];
      L.push(ring(j, norm(sub(t, j)), f === 1 ? 0.011 : 0.009));
    }
  return L;
};
const HV: [string, number, number][] = [["back", 90, 0], ["palm", -90, 0], ["side (thumb)", 0, 0]];
const handC: V3 = [0.433, 0.918, 0.216];
const handRows: Uint8Array[][] = [tilesOf(hand.P, hand.T, HV, handC, 0.085)];
const handLabels: string[][] = [HV.map((v) => "dense base " + v[0])];
for (const [s, m] of SIZES) {
  const sides = m > 1 ? 4 : m < 1 ? 6 : 5;
  const o: FacetOpts = R2
    ? { size: 0.02 * m, uneven: 0.6, seed: 5, creaseDeg: 50, sizeFn: handSize(m), lines: ringLines(sides), noSeeds: isFinger, symmetry: false, minAngle: 12, relax: false }
    : { size: 0.02 * m, uneven: 0.6, seed: 5, creaseDeg: 50, sizeFn: handSize(m), lines: handLines(), symmetry: false, minAngle: 12, relax: false };
  const r = run(`hand ${s}`, hand, o);
  handRows.push(tilesOf(r.P, r.T, HV, handC, 0.085));
  handLabels.push(HV.map((v) => `${s}: ${r.stats.triangles} tris, ${v[0]}`));
}
await sheet(path.join(ev, `hand-sizes-${round}.png`), handRows, 300, handLabels, `left hand, seeded facets with knuckle row and joint rings (${round})`);

// meshes for the private comparison
const objOf = (r: FacetResult) => r.P.map((p) => `v ${p.map((x) => x.toFixed(5)).join(" ")}`).join("\n") + "\n" + Array.from({ length: r.T.length / 3 }, (_, i) => `f ${r.T[i * 3] + 1} ${r.T[i * 3 + 1] + 1} ${r.T[i * 3 + 2] + 1}`).join("\n") + "\n";
fs.writeFileSync(path.join(ev, `head-middle-c-${round}.obj`), objOf(vc));
fs.writeFileSync(path.join(ev, `hand-middle-${round}.obj`), objOf(results["hand middle"]));
fs.writeFileSync(path.join(ev, `runs-${round}.txt`), log.join("\n") + "\n");
