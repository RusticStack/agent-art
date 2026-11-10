// interpenetration: pairs of solid parts whose shells overlap in volume with no boolean / merge
// relation between them.
//
// Broad phase: sweep and prune of the part boxes; a pair whose box intersection is thinner than the
// class tolerance on any axis can only touch, so it is dropped. Narrow phase per pair: points in the
// box intersection (a grid of up to G cells, G shrinking as pairs grow) plus surface points of each
// part inside it are tested against the other part (winding ray on its BVH: one ray for closed
// shells, a three-ray majority otherwise). The points inside both give the overlap region: the grid
// share times the box volume is the VOLUME; the thinnest side of the region's box is MAX_DEPTH (how
// far one part must move to clear the other, along `axis`) and DEPTH, the mean thickness, is
// volume / the region's two larger sides (at most max_depth), so a sparse or curved region does
// not overstate it. Overlaps whose depth is under the class tolerance are designed (sunk-in seams)
// and ignored; resting / touching parts give no depth. Open shells make the inside test
// approximate: such pairs are never more than warnings. Consumed boolean cutters have no shell and
// are skipped; boolean partners and def.merge models are not checked.
import { moveFix, unionFix, nm } from '../fixes.js';

export default {
  id: 'interpenetration',
  title: 'parts overlapping in volume without a union',
  geometry: true,
  cost: '~1-4 s for a 600-part ship (time budget, see budget_ms)',
  applies(ctx) {
    if (ctx.def.merge && (ctx.def.merge === true || ctx.def.merge.internal !== false)) return 'merge:true drops the hidden triangles of overlapping parts (the overlap is resolved at build)';
    return ctx.parts.filter((q) => q.solid).length >= 2 ? true : 'fewer than two solid parts';
  },
  run(ctx) {
    const { parts, spec } = ctx;
    const t0 = performance.now();
    const solid = parts.filter((q) => q.solid && q.bounds);
    const topo = ctx.topology();
    // boolean relations: target <-> cutter / joined part (by part index)
    const rel = new Set();
    for (const r of ctx.built.parts || []) if (r.boolean) { rel.add(`${r.i}|${r.boolean.target}`); rel.add(`${r.boolean.target}|${r.i}`); }
    const tol = spec.interpen;
    // sweep and prune on x
    const order = [...solid].sort((a, b) => a.bounds.min[0] - b.bounds.min[0] || a.i - b.i);
    const pairs = [];
    for (let x = 0; x < order.length; x++) {
      const A = order[x];
      for (let y = x + 1; y < order.length; y++) {
        const B = order[y];
        if (B.bounds.min[0] > A.bounds.max[0] - tol) break;
        if (rel.has(`${A.i}|${B.i}`)) continue;
        const mn = [0, 1, 2].map((k) => Math.max(A.bounds.min[k], B.bounds.min[k])), mx = [0, 1, 2].map((k) => Math.min(A.bounds.max[k], B.bounds.max[k]));
        if ([0, 1, 2].some((k) => mx[k] - mn[k] <= tol)) continue;
        const vol = (mx[0] - mn[0]) * (mx[1] - mn[1]) * (mx[2] - mn[2]);
        pairs.push({ A, B, mn, mx, vol });
      }
    }
    // biggest candidate overlaps first, so a time-budget stop drops the least important pairs
    pairs.sort((a, b) => b.vol - a.vol || a.A.i - b.A.i || a.B.i - b.B.i);
    const G = Math.max(27, Math.min(512, Math.floor(400000 / Math.max(1, pairs.length))));
    const issues = [];
    let tested = 0, truncated = 0;
    for (const pr of pairs) {
      if (performance.now() - t0 > spec.budget_ms) { truncated = pairs.length - tested; break; }
      tested++;
      const r = overlap(ctx, pr, G, topo);
      if (!r || r.depth <= tol) continue;
      const { A, B } = pr;
      // move the smaller part (box volume)
      const vb = (q) => [0, 1, 2].reduce((s, k) => s * Math.max(1e-9, q.bounds.max[k] - q.bounds.min[k]), 1);
      const [big, small] = vb(A) >= vb(B) ? [A, B] : [B, A];
      const cs = [0, 1, 2].map((k) => (small.bounds.min[k] + small.bounds.max[k]) / 2), cb = [0, 1, 2].map((k) => (big.bounds.min[k] + big.bounds.max[k]) / 2);
      const d = [0, 0, 0];
      // clear the deepest point on closed shells (the mean thickness when an open shell makes the region rough)
      d[r.axis] = (cs[r.axis] >= cb[r.axis] ? 1 : -1) * ((r.open ? r.depth : r.max_depth) + spec.contact / 2);
      const smallDim = Math.min(...[0, 1, 2].map((k) => small.bounds.max[k] - small.bounds.min[k]).filter((v) => v > 1e-9));
      // open shells make inside tests approximate: never more than a warning
      const sev = r.depth > 0.25 * smallDim && !r.open ? 'error' : 'warning';
      const u = unionFix(ctx, big, small);
      issues.push({
        severity: sev, parts: [big.label, small.label], where: { bbox: { min: r.min, max: r.max } },
        measure: { depth: r.depth, max_depth: r.max_depth, axis: 'xyz'[r.axis], volume: r.volume, of_smaller: Math.min(1, r.volume / vb(small)), ...(r.open ? { open_shell: true } : {}) },
        message: `${nm(small.label)} sinks ${r.depth.toFixed(2)} ${spec.unit} into ${nm(big.label)} (~${r.volume.toFixed(0)} ${spec.unit}^3, no boolean between them): crossing shells show a hard seam`,
        fix: `move it out: ${moveFix(ctx, small, d)}${u ? `; or join them: ${u}` : ''}${sev === 'warning' ? '; a shallow sink is fine if the seam is hidden' : ''}`,
        _rank: r.volume,
      });
    }
    return { issues, metrics: { tolerance: tol, candidate_pairs: pairs.length, tested, ...(truncated ? { truncated, why: `time budget ${spec.budget_ms} ms (budget_ms raises it)` } : {}), grid: G, overlapping: issues.length } };
  },
};

/** Overlap region of a candidate pair: {depth (mean thickness), max_depth (thinnest side of its box), axis, volume, open, min, max} | null. */
function overlap(ctx, { A, B, mn, mx, vol }, G, topo) {
  const S = ctx.soup;
  const cA = !!topo.get(A.i)?.closed, cB = !!topo.get(B.i)?.closed;
  const ext = [0, 1, 2].map((k) => mx[k] - mn[k]);
  const s = Math.cbrt(vol / G);
  const n = ext.map((e) => Math.max(1, Math.min(64, Math.round(e / s))));
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  let both = 0, total = 0, gridIn = 0;
  const hit = (p, pad) => { for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k] - pad[k]); hi[k] = Math.max(hi[k], p[k] + pad[k]); } };
  const half = ext.map((e, k) => e / n[k] / 2), zero = [0, 0, 0];
  for (let i = 0; i < n[0]; i++) for (let j = 0; j < n[1]; j++) for (let k = 0; k < n[2]; k++) {
    const p = [mn[0] + (i + 0.5) * ext[0] / n[0], mn[1] + (j + 0.5) * ext[1] / n[1], mn[2] + (k + 0.5) * ext[2] / n[2]];
    total++;
    if (ctx.inside(A, p, cA) && ctx.inside(B, p, cB)) { both++; gridIn++; hit(p, half); }
  }
  // surface points of each part (vertices and centroids) inside the other: exact region edges
  const surf = (P, Q, cQ) => {
    const ts = P.bvh.overlap(mn, mx);
    const step = Math.max(1, Math.floor(ts.length / 200));
    for (let x = 0; x < ts.length; x += step) {
      const t = ts[x];
      const v = [0, 1, 2].map((c) => [S.P[S.T[t * 3 + c] * 3], S.P[S.T[t * 3 + c] * 3 + 1], S.P[S.T[t * 3 + c] * 3 + 2]]);
      const pts = [...v, [0, 1, 2].map((k) => (v[0][k] + v[1][k] + v[2][k]) / 3)];
      for (const p of pts) if ([0, 1, 2].every((k) => p[k] > mn[k] && p[k] < mx[k]) && ctx.inside(Q, p, cQ)) { both++; hit(p, zero); }
    }
  };
  surf(A, B, cB); surf(B, A, cA);
  if (!both) return null;
  const size = [0, 1, 2].map((k) => Math.max(0, Math.min(hi[k], mx[k]) - Math.max(lo[k], mn[k])));
  let axis = 0;
  for (let k = 1; k < 3; k++) if (size[k] < size[axis]) axis = k;
  const volume = vol * Math.min(1, gridIn / Math.max(1, total));
  // the region's box overstates a sparse or curved overlap: the depth is at most volume / (its two
  // larger sides), and below one grid cell when no grid point is inside both
  const sides = [...size].sort((a, b) => a - b);
  const depth = gridIn ? Math.min(size[axis], volume / Math.max(1e-12, sides[1] * sides[2])) : Math.min(size[axis], Math.max(...half) * 2);
  return { depth, max_depth: size[axis], axis, volume, open: !cA || !cB, min: [0, 1, 2].map((k) => Math.max(lo[k], mn[k])), max: [0, 1, 2].map((k) => Math.min(hi[k], mx[k])) };
}
