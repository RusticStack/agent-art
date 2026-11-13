// P0.14 route D, second attempt: facet edges are drawn as lines on the measured form, and the code
// only turns lines into a closed faceted mesh. Not product code.
// Data: lines-d2.json beside this file (form stations, view pixel frames, lines, hand camera).
// Run: P014_PICTURES=<list> [P014_PAIRS=<pairs>] node route-d2.ts <outDir> <privateDir> <name> [lines.json]
//   pairs file lines: `name s f patch px py` (patch deck|side|tip, port side), picture pixels in the target.

import fs from "node:fs";
import path from "node:path";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import type { Mesh } from "../../../../../src/core3d/look/mesh.ts";
import { SLICE, setForm, sectionKeys, halfWidth, deckTop, keel, CHINE, world, orientOutward, pictures } from "./common.ts";
import type { V3, V2, Crop } from "./common.ts";
import { project } from "./route-d.ts";
import type { Cam } from "./route-d.ts";

type Pt = { s?: number; f?: number; key?: string; top?: V2; side?: V2 };
type Line = { name: string; patch: "deck" | "side"; pts: Pt[] };
type Data = {
  form: { chineFrac: number; stations: [number, number, number, number][] };
  views: { top: { noseX: number; centreY: number; ppm: number }; side: { noseX: number; tipY: number; ppm: number } };
  tolerance: number;
  lines: Line[];
  camera: { az: number; el: number; dist: number; fov: number; look: V3; roll: number };
};

// ---------- the form, as two patches per half ----------

/** Deck: u from spine (0) to chine (1). Crown: the deck key sits 17% of the drop at u 0.56. */
export function deckP(s: number, u: number): V3 {
  const top = deckTop(s), h = top - keel(s), drop = CHINE.frac * h;
  const g = u <= 0.56 ? 0.17 * (u / 0.56) ** 2 : 0.17 + 0.83 * ((u - 0.56) / 0.44) ** 1.6;
  return world(s, [u * halfWidth(s), top - drop * g]);
}
/** Side (port): v from chine (0) to keel (1) by arc length along the section keys. */
function sideKeys(s: number) {
  const k = sectionKeys(s, 1);
  const i = k.findIndex((q) => q.name === "chine");
  const ks = k.slice(i);
  const len = [0];
  for (let j = 1; j < ks.length; j++) len.push(len[j - 1] + Math.hypot(ks[j].p[0] - ks[j - 1].p[0], ks[j].p[1] - ks[j - 1].p[1]));
  const L = len[len.length - 1] || 1;
  return ks.map((q, j) => ({ name: q.name, p: q.p, v: len[j] / L }));
}
export function sideP(s: number, v: number): V3 {
  const ks = sideKeys(s);
  let j = 0;
  while (j < ks.length - 2 && v > ks[j + 1].v) j++;
  const a = ks[j], b = ks[j + 1];
  const t = b.v > a.v ? Math.min(1, Math.max(0, (v - a.v) / (b.v - a.v))) : 0;
  return world(s, [a.p[0] + (b.p[0] - a.p[0]) * t, a.p[1] + (b.p[1] - a.p[1]) * t]);
}
const patchP = (patch: string, s: number, f: number) => (patch === "deck" ? deckP(s, f) : sideP(s, f));

/** Resolve a stated point to (s, f) on the line's patch. */
function resolve(d: Data, patch: string, p: Pt): V2 {
  if (p.top) {
    const s = (p.top[0] - d.views.top.noseX) / d.views.top.ppm;
    const lat = Math.abs(p.top[1] - d.views.top.centreY) / d.views.top.ppm;
    if (patch !== "deck") throw new Error("top-view points drop onto the deck only");
    return [s, Math.min(1, lat / Math.max(1e-6, halfWidth(s)))];
  }
  if (p.side) {
    const s = (p.side[0] - d.views.side.noseX) / d.views.side.ppm;
    const y = (d.views.side.tipY - p.side[1]) / d.views.side.ppm;
    let best = 0, bd = 1e9;
    for (let f = 0; f <= 1.0001; f += 0.002) {
      const q = patchP(patch, s, f);
      if (Math.abs(q[1] - y) < bd) { bd = Math.abs(q[1] - y); best = f; }
    }
    return [s, best];
  }
  if (p.key) {
    const k = sideKeys(p.s!).find((q) => q.name === p.key);
    if (!k) throw new Error(`no key ${p.key}`);
    return [p.s!, k.v];
  }
  return [p.s!, p.f!];
}

// ---------- lines to cells (planar graph in the patch parameter plane) ----------

const K = 2.5; // fraction axis scale, so angles in the plane resemble the surface
type G = { v: V2[]; e: Set<string> };
function addV(g: G, p: V2): number {
  for (let i = 0; i < g.v.length; i++) if (Math.abs(g.v[i][0] - p[0]) < 1e-6 && Math.abs(g.v[i][1] - p[1]) < 1e-6) return i;
  g.v.push(p);
  return g.v.length - 1;
}

/** Cells of a patch: polylines (in s, f) plus the patch border, split at crossings, faces traced. */
function cells(polys: V2[][], border: { f0: number[]; f1: number[]; s0: number[]; s1: number[] }): V2[][] {
  const segs: [V2, V2][] = [];
  // the whole s = 0 border is the nose tip: one point in the plane too
  const P = (s: number, f: number): V2 => (s < 1e-9 ? [0, 0] : [s, f * K]);
  for (const pl of polys) for (let i = 0; i + 1 < pl.length; i++) segs.push([P(...pl[i]), P(...pl[i + 1])]);
  const edge = (xs: number[], fix: number, alongS: boolean) => {
    for (let i = 0; i + 1 < xs.length; i++)
      segs.push(alongS ? [P(xs[i], fix), P(xs[i + 1], fix)] : [P(fix, xs[i]), P(fix, xs[i + 1])]);
  };
  edge(border.f0, 0, true);
  edge(border.f1, 1, true);
  edge(border.s1, SLICE, false);
  for (let i = segs.length - 1; i >= 0; i--) if (Math.hypot(segs[i][0][0] - segs[i][1][0], segs[i][0][1] - segs[i][1][1]) < 1e-9) segs.splice(i, 1);
  // snap points lying within 0.05 of another segment onto it (a stated point is rarely exactly on a line)
  for (let i = 0; i < segs.length; i++)
    for (const e of [0, 1]) {
      const p = segs[i][e];
      let best = 0.05, to: V2 | null = null;
      for (let j = 0; j < segs.length; j++) {
        if (j === i) continue;
        const [a, b] = segs[j];
        if (Math.hypot(p[0] - a[0], p[1] - a[1]) < 1e-6 || Math.hypot(p[0] - b[0], p[1] - b[1]) < 1e-6) { best = 0; to = null; break; }
        const dx = b[0] - a[0], dy = b[1] - a[1];
        const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)));
        const q: V2 = [a[0] + dx * t, a[1] + dy * t];
        const dd = Math.hypot(q[0] - p[0], q[1] - p[1]);
        if (dd < best) { best = dd; to = q; }
      }
      if (to) { p[0] = to[0]; p[1] = to[1]; }
    }
  // split every segment at crossings and at points lying on it
  const cuts: number[][] = segs.map(() => [0, 1]);
  const pts: V2[] = segs.flatMap((s) => s);
  for (let i = 0; i < segs.length; i++) {
    const [a, b] = segs[i];
    const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
    for (const p of pts) {
      const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2;
      if (t <= 1e-9 || t >= 1 - 1e-9) continue;
      if (Math.hypot(a[0] + dx * t - p[0], a[1] + dy * t - p[1]) < 1e-6) cuts[i].push(t);
    }
    for (let j = i + 1; j < segs.length; j++) {
      const [c, d] = segs[j];
      const ex = d[0] - c[0], ey = d[1] - c[1];
      const den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-12) continue;
      const t = ((c[0] - a[0]) * ey - (c[1] - a[1]) * ex) / den;
      const u = ((c[0] - a[0]) * dy - (c[1] - a[1]) * dx) / den;
      if (t > 1e-9 && t < 1 - 1e-9 && u > -1e-9 && u < 1 + 1e-9) cuts[i].push(t);
      if (u > 1e-9 && u < 1 - 1e-9 && t > -1e-9 && t < 1 + 1e-9) cuts[j].push(u);
    }
  }
  const g: G = { v: [], e: new Set() };
  segs.forEach(([a, b], i) => {
    const ts = [...new Set(cuts[i].map((t) => +t.toFixed(9)))].sort((x, y) => x - y);
    for (let k = 0; k + 1 < ts.length; k++) {
      const p = addV(g, [a[0] + (b[0] - a[0]) * ts[k], a[1] + (b[1] - a[1]) * ts[k]]);
      const q = addV(g, [a[0] + (b[0] - a[0]) * ts[k + 1], a[1] + (b[1] - a[1]) * ts[k + 1]]);
      if (p !== q) g.e.add(p < q ? `${p},${q}` : `${q},${p}`);
    }
  });
  // adjacency; prune dangling ends (a line that stops inside a cell)
  const adj = g.v.map(() => new Set<number>());
  for (const k of g.e) { const [a, b] = k.split(",").map(Number); adj[a].add(b); adj[b].add(a); }
  let pruned = 0;
  for (let changed = true; changed; ) {
    changed = false;
    adj.forEach((n, i) => { if (n.size === 1) { const j = [...n][0]; n.clear(); adj[j].delete(i); pruned++; changed = true; } });
  }
  if (pruned) console.log(`  pruned ${pruned} dangling line pieces`);
  const order = adj.map((n, i) => [...n].sort((a, b) => Math.atan2(g.v[a][1] - g.v[i][1], g.v[a][0] - g.v[i][0]) - Math.atan2(g.v[b][1] - g.v[i][1], g.v[b][0] - g.v[i][0])));
  const used = new Set<string>();
  const faces: V2[][] = [];
  for (let a = 0; a < g.v.length; a++)
    for (const b of order[a]) {
      if (used.has(`${a}>${b}`)) continue;
      const cyc: number[] = [];
      let u = a, w = b;
      while (!used.has(`${u}>${w}`)) {
        used.add(`${u}>${w}`);
        cyc.push(u);
        const o = order[w];
        const i = o.indexOf(u);
        const nx = o[(i - 1 + o.length) % o.length];
        u = w; w = nx;
      }
      let A = 0;
      for (let i = 0; i < cyc.length; i++) { const p = g.v[cyc[i]], q = g.v[cyc[(i + 1) % cyc.length]]; A += p[0] * q[1] - q[0] * p[1]; }
      if (process.env.D2_DEBUG) console.log(`  face ${A.toFixed(3)}: ${cyc.map((i) => g.v[i].map((x) => x.toFixed(2)).join(" ")).join(" | ")}`);
      if (A > 1e-9) faces.push(cyc.map((i) => [g.v[i][0], g.v[i][1] / K] as V2));
    }
  return faces;
}

/** Sample a border curve at its stated corners plus the fewest midpoints that keep it within tol. */
function refine(xs: number[], fn: (x: number) => V3, tol: number): number[] {
  const out = [...new Set(xs.map((x) => +x.toFixed(6)))].sort((a, b) => a - b);
  for (let i = 0; i + 1 < out.length; ) {
    const a = fn(out[i]), b = fn(out[i + 1]);
    let worst = 0, wx = 0;
    for (let k = 1; k < 8; k++) {
      const x = out[i] + ((out[i + 1] - out[i]) * k) / 8, p = fn(x), t = k / 8;
      const d = Math.hypot(p[0] - (a[0] + (b[0] - a[0]) * t), p[1] - (a[1] + (b[1] - a[1]) * t), p[2] - (a[2] + (b[2] - a[2]) * t));
      if (d > worst) { worst = d; wx = x; }
    }
    if (worst > tol && out[i + 1] - out[i] > 0.02) out.splice(i + 1, 0, +wx.toFixed(6));
    else i++;
  }
  return out;
}

// ---------- build ----------

export function build(d: Data) {
  setForm(d.form.stations, d.form.chineFrac);
  const polys: Record<string, V2[][]> = { deck: [], side: [] };
  for (const l of d.lines) polys[l.patch].push(l.pts.map((p) => resolve(d, l.patch, p)));
  const on = (patch: string, fv: number) => polys[patch].flat().filter((p) => Math.abs(p[1] - fv) < 1e-6).map((p) => p[0]);
  const atS = (patch: string, sv: number) => polys[patch].flat().filter((p) => Math.abs(p[0] - sv) < 1e-6).map((p) => p[1]);
  const tol = d.tolerance;
  const chine = refine([0, SLICE, ...on("deck", 1), ...on("side", 0)], (s) => deckP(s, 1), tol);
  const spine = refine([0, SLICE, ...on("deck", 0)], (s) => deckP(s, 0), tol);
  const keelS = refine([0, SLICE, ...on("side", 1)], (s) => sideP(s, 1), tol);
  const rearDeck = refine([0, 1, ...atS("deck", SLICE)], (f) => deckP(SLICE, f), tol);
  const rearSide = refine([0, 1, ...atS("side", SLICE)], (f) => sideP(SLICE, f), tol);
  const faces = {
    deck: cells(polys.deck, { f0: spine, f1: chine, s0: [0, 1], s1: rearDeck }),
    side: cells(polys.side, { f0: chine, f1: keelS, s0: [0, 1], s1: rearSide }),
  };
  // lift, weld by position, mirror
  const pos: V3[] = [];
  const idx = new Map<string, number>();
  const vid = (p: V3) => {
    // weld within 0.5 mm: look in the neighbouring millimetre cells too
    const c = p.map((x) => Math.round(x * 1000));
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++) {
          const i = idx.get(`${c[0] + dx},${c[1] + dy},${c[2] + dz}`);
          if (i !== undefined && Math.hypot(pos[i][0] - p[0], pos[i][1] - p[1], pos[i][2] - p[2]) < 5e-4) return i;
        }
    const i = pos.length;
    pos.push(Math.abs(p[0]) < 5e-4 ? [0, p[1], p[2]] : p);
    idx.set(c.join(","), i);
    return i;
  };
  const tris: number[] = [];
  const facetOf: number[] = [];
  let facet = 0;
  for (const side of [1, -1])
    for (const patch of ["deck", "side"] as const)
      for (const f of faces[patch]) {
        // triangulate the cell in the parameter plane, keeping every border point (they are corners on the surface)
        const q3 = f.map((p) => patchP(patch, p[0], p[1]));
        const t = clip(f.map((p) => [p[0], p[1] * K] as V2));
        const ids = q3.map((q) => vid([q[0] * side, q[1], q[2]]));
        for (let i = 0; i < t.length; i += 3) {
          const a = ids[t[i]], b = ids[t[i + 1]], c = ids[t[i + 2]];
          if (a === b || b === c || a === c) continue;
          tris.push(a, b, c);
          facetOf.push(facet);
        }
        facet++;
      }
  // rear cap: ring port deck spine->chine, port side chine->keel, then starboard back up
  const ring: number[] = [];
  const portRing: V3[] = [...rearDeck.map((f) => deckP(SLICE, f)), ...rearSide.slice(1).map((f) => sideP(SLICE, f))];
  for (const p of portRing) ring.push(vid(p));
  for (const p of portRing.slice(1, -1).reverse()) ring.push(vid([-p[0], p[1], p[2]]));
  const ringPts = ring.map((i) => pos[i]);
  const t = clip(ringPts.map((p) => [p[0], p[1]] as V2));
  for (let i = 0; i < t.length; i += 3) { tris.push(ring[t[i]], ring[t[i + 1]], ring[t[i + 2]]); facetOf.push(facet); }
  facet++;
  const mesh = orientOutward({ positions: Float32Array.from(pos.flat()), indices: Uint32Array.from(tris) });
  return { mesh, facetOf, facets: facet, polys, corners: pos.length };
}

/** Ear clipping that keeps collinear points (earcut drops them). Returns index triples, counter-clockwise. */
function clip(poly: V2[]): number[] {
  let idx = poly.map((_, i) => i);
  let A = 0;
  for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; A += p[0] * q[1] - q[0] * p[1]; }
  if (A < 0) idx.reverse();
  const cr = (a: V2, b: V2, c: V2) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const out: number[] = [];
  while (idx.length > 3) {
    const n = idx.length;
    let pick = -1, best = -Infinity;
    for (let k = 0; k < n; k++) {
      const a = poly[idx[(k - 1 + n) % n]], b = poly[idx[k]], c = poly[idx[(k + 1) % n]];
      const x = cr(a, b, c);
      if (x <= 1e-12) continue;
      let inside = false;
      for (let j = 0; j < n && !inside; j++) {
        if (j === k || j === (k + 1) % n || j === (k - 1 + n) % n) continue;
        const p = poly[idx[j]];
        if (cr(a, b, p) >= -1e-12 && cr(b, c, p) >= -1e-12 && cr(c, a, p) >= -1e-12) inside = true;
      }
      if (inside) continue;
      // prefer ears that leave well-shaped triangles
      const q = x / (Math.hypot(b[0] - a[0], b[1] - a[1]) ** 2 + Math.hypot(c[0] - b[0], c[1] - b[1]) ** 2 + Math.hypot(a[0] - c[0], a[1] - c[1]) ** 2);
      if (q > best) { best = q; pick = k; }
    }
    if (pick < 0) pick = 0; // only collinear points left: clip anyway (not collinear on the surface)
    out.push(idx[(pick - 1 + n) % n], idx[pick], idx[(pick + 1) % n]);
    idx.splice(pick, 1);
  }
  out.push(idx[0], idx[1], idx[2]);
  return out;
}

// ---------- measures ----------

function closest(p: V3, a: V3, b: V3, c: V3): number {
  const sub = (x: V3, y: V3): V3 => [x[0] - y[0], x[1] - y[1], x[2] - y[2]];
  const dot = (x: V3, y: V3) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  const at = (q: V3) => Math.hypot(...sub(p, q));
  if (d1 <= 0 && d2 <= 0) return at(a);
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return at(b);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); return at([a[0] + ab[0] * v, a[1] + ab[1] * v, a[2] + ab[2] * v]); }
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return at(c);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); return at([a[0] + ac[0] * w, a[1] + ac[1] * w, a[2] + ac[2] * w]); }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / (d4 - d3 + (d5 - d6)); return at([b[0] + (c[0] - b[0]) * w, b[1] + (c[1] - b[1]) * w, b[2] + (c[2] - b[2]) * w]); }
  const den = 1 / (va + vb + vc), v = vb * den, w = vc * den;
  return at([a[0] + ab[0] * v + ac[0] * w, a[1] + ab[1] * v + ac[1] * w, a[2] + ab[2] * v + ac[2] * w]);
}

export function stats(m: Mesh, facetOf: number[], facets: number) {
  const P = m.positions, I = m.indices, T = I.length / 3;
  const v = (i: number): V3 => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
  const area = new Array(facets).fill(0);
  let vol = 0;
  const edges = new Map<string, number>();
  for (let t = 0; t < T; t++) {
    const a = v(I[t * 3]), b = v(I[t * 3 + 1]), c = v(I[t * 3 + 2]);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    area[facetOf[t]] += 0.5 * Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]);
    vol += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    for (let e = 0; e < 3; e++) {
      const x = I[t * 3 + e], y = I[t * 3 + ((e + 1) % 3)];
      const k = x < y ? `${x},${y}` : `${y},${x}`;
      edges.set(k, (edges.get(k) ?? 0) + 1);
    }
  }
  const open = [...edges].filter(([, n]) => n !== 2);
  const closed = open.length === 0;
  if (!closed) console.log(`  open edges ${open.length}: ` + open.slice(0, 4).map(([k, n]) => k.split(",").map((i) => v(+i).map((x) => x.toFixed(2)).join(" ")).join(" / ") + ` (${n})`).join("; "));
  // dense form: volume from sections, deviation from samples on the port half
  let dense = 0;
  const ds = 0.05;
  for (let s = ds / 2; s < SLICE; s += ds) {
    const ring: V3[] = [];
    for (let k = 0; k <= 40; k++) ring.push(deckP(s, k / 40));
    for (let k = 1; k <= 60; k++) ring.push(sideP(s, k / 60));
    let A = 0;
    for (let i = 0; i + 1 < ring.length; i++) A += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
    dense += Math.abs(A) * ds; // two halves: |A|/2 each, times 2
  }
  let maxDev = 0, where = "";
  const tri = [...Array(T).keys()].map((t) => [v(I[t * 3]), v(I[t * 3 + 1]), v(I[t * 3 + 2])]);
  for (let s = 0.1; s < SLICE; s += 0.1)
    for (const [patch, n] of [["deck", 16], ["side", 30]] as const)
      for (let k = 0; k <= n; k++) {
        const p = patchP(patch, s, k / n);
        let best = 1e9;
        for (const [a, b, c] of tri) { const dd = closest(p, a, b, c); if (dd < best) best = dd; }
        if (best > maxDev) { maxDev = best; where = `${patch} s ${s.toFixed(1)} m, f ${(k / n).toFixed(2)}`; }
      }
  const ar = area.filter((x) => x > 0).sort((a, b) => a - b);
  return { tris: T, facets: ar.length, largest: ar[ar.length - 1], median: ar[ar.length >> 1], vol: Math.abs(vol), dense, closed, maxDev, where };
}

// ---------- pictures ----------

/** Camera from the data file's hand values (azimuth from +Z towards +X, elevation up, distance, field of view). */
export function handCam(c: Data["camera"], width: number, height: number): Cam {
  const az = (c.az * Math.PI) / 180, el = (c.el * Math.PI) / 180;
  const pos: V3 = [c.look[0] + c.dist * Math.sin(az) * Math.cos(el), c.look[1] + c.dist * Math.sin(el), c.look[2] + c.dist * Math.cos(az) * Math.cos(el)];
  // route-d's rot(): forward = (sin yaw cos pitch, -sin pitch, -cos yaw cos pitch)
  const fw = [c.look[0] - pos[0], c.look[1] - pos[1], c.look[2] - pos[2]];
  const L = Math.hypot(fw[0], fw[1], fw[2]);
  const pitch = Math.asin(-fw[1] / L);
  const yaw = Math.atan2(fw[0], -fw[2]);
  return { c: pos, yaw, pitch, roll: (c.roll * Math.PI) / 180, f: width / 2 / Math.tan((c.fov * Math.PI) / 360), cx: width / 2, cy: height / 2 };
}

/** Flat-shaded painter render of the mesh through a pinhole camera, as SVG over a picture-sized frame. */
function paint(m: Mesh, cam: Cam, w: number, h: number, edges: boolean): string {
  const P = m.positions, I = m.indices;
  const v = (i: number): V3 => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
  const light = [0.35, 0.85, 0.4];
  const ln = Math.hypot(...light);
  const items: { z: number; d: string; c: string }[] = [];
  for (let t = 0; t < I.length / 3; t++) {
    const a = v(I[t * 3]), b = v(I[t * 3 + 1]), c = v(I[t * 3 + 2]);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], q = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * q[2] - u[2] * q[1], u[2] * q[0] - u[0] * q[2], u[0] * q[1] - u[1] * q[0]];
    const nl = Math.hypot(n[0], n[1], n[2]) || 1;
    const view = [cam.c[0] - a[0], cam.c[1] - a[1], cam.c[2] - a[2]];
    if (n[0] * view[0] + n[1] * view[1] + n[2] * view[2] <= 0) continue;
    const lam = Math.max(0, (n[0] * light[0] + n[1] * light[1] + n[2] * light[2]) / nl / ln);
    const g = Math.round(70 + 170 * lam);
    const pa = project(cam, a), pb = project(cam, b), pc = project(cam, c);
    const z = [a, b, c].reduce((s, p) => s + Math.hypot(p[0] - cam.c[0], p[1] - cam.c[1], p[2] - cam.c[2]), 0);
    items.push({ z, d: `M${pa[0].toFixed(1)},${pa[1].toFixed(1)}L${pb[0].toFixed(1)},${pb[1].toFixed(1)}L${pc[0].toFixed(1)},${pc[1].toFixed(1)}Z`, c: `rgb(${g},${g},${g + 6})` });
  }
  items.sort((x, y) => y.z - x.z);
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#2b2f36"/>`;
  for (const it of items) svg += `<path d="${it.d}" fill="${it.c}" stroke="${edges ? "#555" : it.c}" stroke-width="${edges ? 0.6 : 0.8}"/>`;
  return svg + "</svg>";
}

/** The form's outline rows and the drawn lines, projected, as SVG paths (no background). */
function overlay(d: Data, b: ReturnType<typeof build>, cam: Cam, w: number, h: number): string {
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">`;
  const path3 = (pts: V3[], col: string, wd: number) => {
    const dd = pts.map((p, i) => { const q = project(cam, p); return `${i ? "L" : "M"}${q[0].toFixed(1)},${q[1].toFixed(1)}`; }).join("");
    svg += `<path d="${dd}" fill="none" stroke="${col}" stroke-width="${wd}"/>`;
  };
  for (const side of [1, -1]) {
    const mir = (p: V3): V3 => [p[0] * side, p[1], p[2]];
    for (const [patch, f] of [["deck", 0], ["deck", 1], ["side", 1]] as const) {
      const pts: V3[] = [];
      for (let s = 0; s <= SLICE + 1e-9; s += 0.2) pts.push(mir(patchP(patch, s, f)));
      path3(pts, "#ff3030", 2);
    }
    for (const patch of ["deck", "side"] as const)
      for (const pl of b.polys[patch]) path3(pl.map((p) => mir(patchP(patch, p[0], p[1]))), "#30d0ff", 1.5);
  }
  return svg + "</svg>";
}

// ---------- main ----------

if (process.argv[1]?.endsWith("route-d2.ts")) {
  const [outDir, privateDir, name, file] = process.argv.slice(2);
  const d: Data = JSON.parse(fs.readFileSync(file ?? path.join(import.meta.dirname, "lines-d2.json"), "utf8"));
  const sharp = (await import("sharp")).default;
  const pics = pictures();
  const t0 = performance.now();
  const b = build(d);
  const ms = performance.now() - t0;
  const st = stats(b.mesh, b.facetOf, b.facets);
  console.log(`${name}: ${d.lines.length} lines, ${b.corners} corner points, ${st.facets} facets, ${st.tris} triangles, built in ${ms.toFixed(0)} ms`);
  console.log(`  facet area largest ${st.largest.toFixed(2)} m2, median ${st.median.toFixed(2)} m2; deviation from dense form max ${(st.maxDev * 1000).toFixed(0)} mm at ${st.where}`);
  console.log(`  volume ${st.vol.toFixed(2)} m3, dense ${st.dense.toFixed(2)} m3, ratio ${(st.vol / st.dense).toFixed(3)}; closed ${st.closed ? "yes" : "no"}`);
  fs.mkdirSync(privateDir, { recursive: true });

  // step 1: orthographic outlines over the top and side views
  for (const k of ["top", "side"] as const) {
    const meta = await sharp(pics[k]).metadata();
    const vw = d.views[k];
    const X = (s: number) => vw.noseX + s * vw.ppm;
    const Y = (m: number) => (k === "top" ? d.views.top.centreY - m * vw.ppm : d.views.side.tipY - m * vw.ppm);
    const rows: [string, (s: number) => number][] = k === "top"
      ? [["hw", (s) => halfWidth(s)], ["-hw", (s) => -halfWidth(s)]]
      : [["deck", (s) => deckTop(s)], ["chine", (s) => deckP(s, 1)[1]], ["keel", (s) => keel(s)], ["lowChine", (s) => sideKeys(s).find((q) => q.name === "lowChine")!.p[1]]];
    let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${meta.width}" height="${meta.height}">`;
    for (const [rn, fn] of rows) {
      const dd: string[] = [];
      for (let s = 0; s <= SLICE + 1e-9; s += 0.1) dd.push(`${dd.length ? "L" : "M"}${X(s).toFixed(1)},${Y(fn(s)).toFixed(1)}`);
      svg += `<path d="${dd.join("")}" fill="none" stroke="${rn === "chine" || rn === "lowChine" ? "#30d0ff" : "#ff3030"}" stroke-width="1.5"/>`;
    }
    svg += `<line x1="${X(SLICE)}" y1="0" x2="${X(SLICE)}" y2="${meta.height}" stroke="#ffff00" stroke-width="1"/></svg>`;
    const out = path.join(privateDir, `route-d2-${name}-form-${k}.png`);
    await sharp(await sharp(pics[k]).composite([{ input: Buffer.from(svg) }]).png().toBuffer()).extract({ left: 0, top: k === "top" ? 300 : 280, width: 900, height: k === "top" ? 280 : 320 }).resize(1800).png().toFile(out);
    // largest gap against the thresholded silhouette (upper edge everywhere; lower edge in the side view before the intake)
    const { data, info } = await sharp(pics[k]).greyscale().raw().toBuffer({ resolveWithObject: true });
    const gy = (x: number, y: number) => data[y * info.width + x];
    let worst = 0, at = "";
    // checked where the silhouette is this body only: top view to s 6.4 (pods and wing beyond),
    // side view upper edge to s 9.4 (canopy beyond), lower edge to s 4.8 (intake beyond)
    for (let s = 0.4; s <= SLICE; s += 0.2) {
      const x = Math.round(X(s));
      const checks: [string, number, number][] = [];
      if (k === "top" && s <= 6.4) checks.push(["upper", Y(halfWidth(s)), 1], ["lower", Y(-halfWidth(s)), -1]);
      if (k === "side" && s <= 9.4) checks.push(["upper", Y(deckTop(s)), 1]);
      if (k === "side" && s <= 4.8) checks.push(["lower", Y(keel(s)), -1]);
      for (const [lab, yf, dir] of checks) {
        // edge: first bright pixel walking in from the picture's border
        let y = dir > 0 ? 1 : info.height - 2;
        while (y > 0 && y < info.height - 1 && gy(x, y) <= 40) y += dir;
        if (y <= 0 || y >= info.height - 1) continue; // nothing bright in this column
        const gap = Math.abs(y - yf);
        if (gap > worst) { worst = gap; at = `${lab} edge at s ${s.toFixed(1)} m`; }
      }
    }
    console.log(`  ${k} outline: largest gap ${worst.toFixed(0)} px (${(worst / vw.ppm).toFixed(2)} m) at ${at}; ${out}`);
  }

  // step 4: comparison camera (fit when pairs are given, else the hand camera)
  const meta = await sharp(pics.target).metadata();
  const W = meta.width!, H = meta.height!;
  let cam = handCam(d.camera, W, H);
  if (process.env.P014_PAIRS) {
    const pairs = fs.readFileSync(process.env.P014_PAIRS, "utf8").split(/\r?\n/).filter((l) => l.trim() && !l.startsWith("#")).map((l) => {
      const [n, s, f, patch, x, y] = l.trim().split(/\s+/);
      // patch deckS / sideS: the starboard (far) half
      const q = patch === "tip" ? world(0, [0, 0]) : patchP(patch.replace(/S$/, ""), Number(s), Number(f));
      const p: V3 = patch.endsWith("S") ? [-q[0], q[1], q[2]] : q;
      return { name: n, p, px: [Number(x), Number(y)] as V2 };
    });
    // coarse grid over orbit cameras (azimuth, elevation, distance, field of view, look point along the length) as the start
    let gbest = Infinity, gcam = cam, gpar = "";
    for (let az = -180; az < 180; az += 10)
      for (let el = 10; el <= 80; el += 10)
        for (let dist = 10; dist <= 40; dist += 3)
          for (let fov = 20; fov <= 70; fov += 10)
            for (let lz = -6; lz <= 8; lz += 2) {
              const c = handCam({ az, el, dist, fov, look: [0, 0, lz], roll: 0 }, W, H);
              let e = 0;
              for (const p of pairs) { const q = project(c, p.p); e += (q[0] - p.px[0]) ** 2 + (q[1] - p.px[1]) ** 2; }
              if (e < gbest) { gbest = e; gcam = c; gpar = `az ${az}, el ${el}, dist ${dist}, fov ${fov}, look z ${lz}`; }
            }
    console.log(`  grid start: ${gpar}, rms ${Math.sqrt(gbest / pairs.length).toFixed(1)} px`);
    const fit = fitBounded(pairs, gcam, W);
    const fov = (2 * Math.atan(W / 2 / fit.cam.f) * 180) / Math.PI;
    console.log(`  fitted camera at ${fit.cam.c.map((x) => x.toFixed(1)).join(", ")} m, yaw ${((fit.cam.yaw * 180) / Math.PI).toFixed(1)}, pitch ${((fit.cam.pitch * 180) / Math.PI).toFixed(1)}, roll ${((fit.cam.roll * 180) / Math.PI).toFixed(1)} deg`);
    console.log(`  camera fit, ${pairs.length} pairs: rms ${fit.rms.toFixed(1)} px, field of view ${fov.toFixed(1)} deg; per pair ${fit.per.map((p) => `${p.name} ${p.px.toFixed(0)}`).join(", ")}`);
    const hand = pairs.map((p) => { const q = project(cam, p.p); return Math.hypot(q[0] - p.px[0], q[1] - p.px[1]); });
    console.log(`  hand camera on the same pairs: rms ${Math.sqrt(hand.reduce((s, x) => s + x * x, 0) / hand.length).toFixed(1)} px; per pair ${pairs.map((p, i) => `${p.name} ${hand[i].toFixed(0)}`).join(", ")}`);
    if (fit.rms < 15) cam = fit.cam;
  }
  const crop = pics.targetCrop.split(",").map(Number) as Crop;
  const ext = { left: crop[0], top: crop[1], width: crop[2], height: crop[3] };
  const ref = await sharp(pics.target).extract(ext).png().toBuffer();
  const render = await sharp(Buffer.from(paint(b.mesh, cam, W, H, false))).extract(ext).png().toBuffer();
  const over = await sharp(await sharp(pics.target).composite([{ input: Buffer.from(overlay(d, b, cam, W, H)) }]).png().toBuffer()).extract(ext).png().toBuffer();
  const cw = crop[2], chh = crop[3];
  const fa = path.join(privateDir, `route-d2-${name}-perspective.png`);
  await sharp({ create: { width: cw * 2, height: chh * 2, channels: 3, background: "#1d2128" } })
    .composite([{ input: ref, left: 0, top: 0 }, { input: render, left: cw, top: 0 }, { input: over, left: 0, top: chh },
      { input: await sharp(Buffer.from(paint(b.mesh, cam, W, H, true))).extract(ext).png().toBuffer(), left: cw, top: chh }])
    .png().toFile(fa);
  console.log(`  ${fa}`);

  // step 5: real views and clay through the studio
  if (process.env.D2_QUICK) process.exit(0);
  const studio = new Studio();
  const crp = (k: string): Crop => pics[k + "Crop"].split(",").map(Number) as Crop;
  const six = await studio.sheet(b.mesh, { views: ["front", "back", "left", "right", "top", "bottom"], tile: 700, columns: 3 });
  const top = await studio.sheet(b.mesh, { views: ["top"], tile: 760, reference: { file: pics.top, crop: crp("top"), view: pics.topView ?? "top" } });
  const side = await studio.sheet(b.mesh, { views: ["left"], tile: 760, reference: { file: pics.side, crop: crp("side"), view: pics.sideView ?? "left" } });
  const clay = await studio.sheet(b.mesh, { views: ["front_left", "front_right", "top", "left", "front", "front_left_low"], tile: 700, columns: 3 });
  await studio.close();
  const fr = path.join(privateDir, `route-d2-${name}-real-views.png`);
  await sharp({ create: { width: Math.max(top.width, side.width), height: top.height + side.height, channels: 3, background: "#4d6a86" } })
    .composite([{ input: Buffer.from(top.png), top: 0, left: 0 }, { input: Buffer.from(side.png), top: top.height, left: 0 }]).png().toFile(fr);
  console.log(`  ${fr}`);
  for (const dir of [outDir, "C:/dev-overflow/claude-tmp/P0.14/evidence"]) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `route-d2-${name}-six.png`), six.png);
    fs.writeFileSync(path.join(dir, `route-d2-${name}-clay.png`), clay.png);
  }
  console.log(`  ${path.join(outDir, `route-d2-${name}-six.png`)} and -clay.png`);
}

/** Damped Gauss-Newton over position, yaw, pitch, roll and focal length; field of view held in 20 to 70 degrees. */
function fitBounded(pairs: { name: string; p: V3; px: V2 }[], start: Cam, W: number) {
  const fMin = W / 2 / Math.tan((35 * Math.PI) / 180), fMax = W / 2 / Math.tan((10 * Math.PI) / 180);
  const pack = (c: Cam) => [c.c[0], c.c[1], c.c[2], c.yaw, c.pitch, c.roll, c.f];
  const unpack = (v: number[]): Cam => ({ c: [v[0], v[1], v[2]], yaw: v[3], pitch: v[4], roll: v[5], f: Math.min(fMax, Math.max(fMin, v[6])), cx: start.cx, cy: start.cy });
  const resid = (v: number[]) => { const cam = unpack(v); return pairs.flatMap((p) => { const q = project(cam, p.p); return [q[0] - p.px[0], q[1] - p.px[1]]; }); };
  const cost = (e: number[]) => e.reduce((s, x) => s + x * x, 0);
  let v = pack(start), e = resid(v), c = cost(e), lam = 1e-2;
  for (let it = 0; it < 300 && lam < 1e8; it++) {
    const J = v.map((_, j) => { const h = j === 6 ? 1 : j >= 3 ? 1e-5 : 1e-4; const w = v.slice(); w[j] += h; return resid(w).map((x, i) => (x - e[i]) / h); });
    const n = v.length;
    const A = J.map((ri) => J.map((rj) => ri.reduce((s, x, k) => s + x * rj[k], 0)));
    const g = J.map((ri) => -ri.reduce((s, x, k) => s + x * e[k], 0));
    for (let i = 0; i < n; i++) A[i][i] = A[i][i] * (1 + lam) + 1e-9;
    const M = A.map((r, i) => [...r, g[i]]);
    for (let i = 0; i < n; i++) {
      let p = i;
      for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
      [M[i], M[p]] = [M[p], M[i]];
      for (let r = 0; r < n; r++) if (r !== i) { const q = M[r][i] / M[i][i]; for (let k = i; k <= n; k++) M[r][k] -= q * M[i][k]; }
    }
    const nv = v.map((x, i) => x + M[i][n] / M[i][i]);
    nv[6] = Math.min(fMax, Math.max(fMin, nv[6]));
    const ne = resid(nv), nc = cost(ne);
    if (nc < c) { v = nv; e = ne; c = nc; lam /= 3; } else lam *= 4;
  }
  return { cam: unpack(v), rms: Math.sqrt(c / pairs.length), per: pairs.map((p, i) => ({ name: p.name, px: Math.hypot(e[i * 2], e[i * 2 + 1]) })) };
}
