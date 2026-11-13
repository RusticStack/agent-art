// P0.14 route A: smooth form from sections, then reduced to a facet budget. Not product code.
// The same measured key points as route B, but each section is a smooth curve through them (cubic
// Hermite, broken only at the keys marked sharp), sampled densely along the length. The sharp keys are
// split into two vertex columns (a seam), which the simplifier keeps as a crease and only shortens along
// itself. Then meshoptimizer (through src/core3d/backends/mesh.ts) reduces to a triangle budget.
// Run: node docs/plans/3d-replan/handover/P0.14/route-a.ts <privateDir> <evidenceDir>...

import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { loadMesh } from "../../../../../src/core3d/backends/mesh.ts";
import { Builder, SLICE, ringKeys, world, orientOutward, facetStats, sheets } from "./common.ts";
import type { V2, V3 } from "./common.ts";

const PER_SPAN = 6; // samples per span between two key points
const DS = 0.08; // metres between dense sections

/** Dense ring at s: columns of points; `seamAfter[c]` true when column c+1 is a seam copy (no strip between). */
function denseRing(s: number): { pts: V2[]; gapAfter: boolean[] } {
  const keys = ringKeys(s);
  const n = keys.length;
  const P = keys.map((k) => k.p);
  const sub = (a: V2, b: V2): V2 => [a[0] - b[0], a[1] - b[1]];
  const pts: V2[] = [];
  const gapAfter: boolean[] = [];
  for (let k = 0; k < n; k++) {
    const a = P[k];
    const b = P[(k + 1) % n];
    const ta: V2 = keys[k].sharp ? sub(b, a) : scale(sub(P[(k + 1) % n], P[(k - 1 + n) % n]), 0.5);
    const tb: V2 = keys[(k + 1) % n].sharp ? sub(b, a) : scale(sub(P[(k + 2) % n], P[k]), 0.5);
    for (let j = 0; j < PER_SPAN; j++) {
      const t = j / PER_SPAN;
      // a span between two keys at the same place (wing not started yet) stays a point, no loop
      const same = Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-6;
      pts.push(same ? a : hermite(a, b, ta, tb, t));
      gapAfter.push(false);
    }
    if (keys[(k + 1) % n].sharp) {
      // end copy of the next (sharp) key: belongs to this span; next span starts its own copy
      pts.push(b);
      gapAfter.push(true);
    }
  }
  return { pts, gapAfter };
}
const scale = (v: V2, f: number): V2 => [v[0] * f, v[1] * f];
function hermite(a: V2, b: V2, ta: V2, tb: V2, t: number): V2 {
  const t2 = t * t, t3 = t2 * t;
  const h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
  return [h00 * a[0] + h10 * ta[0] + h01 * b[0] + h11 * tb[0], h00 * a[1] + h10 * ta[1] + h01 * b[1] + h11 * tb[1]];
}

/** `cap` (metres back from the tip): cut the point off there and close it with a flat cap, its rim a crease. */
export function buildSmooth(opts: { cap?: number } = {}) {
  const cap = opts.cap ?? 0;
  const b = new Builder();
  const tip = b.add(world(0, [0, 0]));
  const stations: number[] = [];
  for (let s = cap > 0 ? cap : 0.04; s < SLICE; s += DS) stations.push(s);
  stations.push(SLICE);
  const seamCopies = new Map<number, number>(); // vertex -> seam tag (1 crease copy, 2 cap rim)
  let prev: number[] | null = null;
  let gaps: boolean[] = [];
  for (const s of stations) {
    const r = denseRing(s);
    const idx = r.pts.map((p) => b.add(world(s, p)));
    // a gap column c means column c is the end copy of a sharp key: tag it as a seam copy
    for (let c = 0; c < idx.length; c++) if (r.gapAfter[c] && !process.env.P014_NOSEAM) seamCopies.set(idx[c], 1);
    const m = idx.length;
    if (!prev) {
      if (cap > 0) {
        // flat cap: its own rim copies (seam), fanned to a centre pushed 0.25 cap forward
        const rim = r.pts.map((p) => b.add(world(s, p)));
        rim.forEach((i) => seamCopies.set(i, 2));
        let cx = 0, cy = 0;
        for (const p of r.pts) { cx += p[0] / r.pts.length; cy += p[1] / r.pts.length; }
        const ctr = b.add(world(s * 0.75, [cx, cy]));
        for (let c = 0; c < m; c++) b.tri(ctr, rim[c], rim[(c + 1) % m]);
      } else for (let c = 0; c < m; c++) if (!r.gapAfter[c]) b.tri(tip, idx[c], idx[(c + 1) % m]);
    } else {
      for (let c = 0; c < m; c++) {
        if (r.gapAfter[c]) continue;
        const c2 = (c + 1) % m;
        b.tri(prev[c], prev[c2], idx[c2]);
        b.tri(prev[c], idx[c2], idx[c]);
      }
    }
    prev = idx;
    gaps = r.gapAfter;
  }
  // back cap
  const last = prev!;
  let c: V3 = [0, 0, 0];
  for (const i of last) {
    const p = b.p(i);
    c = [c[0] + p[0] / last.length, c[1] + p[1] / last.length, c[2] + p[2] / last.length];
  }
  const ci = b.add(c);
  for (let k = 0; k < last.length; k++) b.tri(ci, last[k], last[(k + 1) % last.length]);
  void gaps;
  return weld(b.mesh(), seamCopies);
}

/** Merge vertices at the same position, except that seam copies stay apart from their twins. */
function weld(m: { positions: Float32Array; indices: Uint32Array }, seam: Map<number, number>) {
  const P = m.positions;
  const map = new Map<string, number>();
  const remap: number[] = [];
  for (let i = 0; i < P.length / 3; i++) {
    const k = `${P[i * 3].toFixed(5)},${P[i * 3 + 1].toFixed(5)},${P[i * 3 + 2].toFixed(5)},${seam.get(i) ?? 0}`;
    if (!map.has(k)) map.set(k, i);
    remap.push(map.get(k)!);
  }
  const out: number[] = [];
  for (let t = 0; t < m.indices.length; t += 3) {
    const a = remap[m.indices[t]], bb = remap[m.indices[t + 1]], c = remap[m.indices[t + 2]];
    if (a !== bb && bb !== c && a !== c) out.push(a, bb, c);
  }
  return { positions: P, indices: Uint32Array.from(out) };
}

if (process.argv[1]?.endsWith("route-a.ts")) {
  const [privateDir, ...evidence] = process.argv.slice(2);
  const lib = await loadMesh();
  const dense = buildSmooth();
  const budgets = (process.env.P014_BUDGETS ?? "150,300,600").split(",").map(Number);
  const studio = new Studio();
  const d0 = facetStats(orientOutward(dense));
  console.log(`route A dense: ${d0.tris} triangles`);
  for (const budget of budgets) {
    const t0 = performance.now();
    const pos = Float64Array.from(dense.positions);
    const tris = lib.simplify(pos, Uint32Array.from(dense.indices), budget, 1);
    const mesh = orientOutward({ positions: dense.positions, indices: tris });
    const st = facetStats(mesh);
    const ms = performance.now() - t0;
    const files = await sheets(studio, mesh, `route-a-${budget}`, { privateDir, evidenceDirs: evidence, angle: process.env.P014_ANGLE ?? "40:45" });
    console.log(`route A budget ${budget}: ${st.tris} triangles, ${st.creases} edges over 20 deg, ${st.planes} planar groups, reduce ${ms.toFixed(0)} ms`);
    for (const f of files) console.log(f);
  }
  await studio.close();
}
