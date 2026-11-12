// Geometry helpers of the ground and water parts (E3): bands that follow a plan outline, thin strips,
// segments clipped to a region, rim solids with a profile, a water slab with a depth gradient.
// Everything is in internal units (32 per metre in both styles), reuses the E2 solids (layeredSolid, beamBox)
// and keeps every solid closed and wound outward: faces are oriented by an explicit outward direction.
import { triangulateShape, area2 } from '../poly2d.js';
import { UPM, layeredSolid, beamBox, offsetLoops, maxInset, inRegion, bbox2, faceOut } from '../arch/geom.js';
import { safeOffset } from '../arch/parts.js';

export const U = UPM;
export const P3 = (p, y) => [p[0], y, p[1]];
const rev = (L) => L.slice().reverse();

/** Region offset inward by o (o < 0 grows it): {loops, ok}; ok false when the outline folds before o. */
export function insetLoops(base, o) {
  if (Math.abs(o) < 1e-9) return { loops: base, ok: true, off: 0 };
  if (o < 0) return { loops: offsetLoops(base, o), ok: true, off: o };
  const r = safeOffset(base, o);
  return { loops: r.loops, ok: r.off >= o * 0.98, off: r.off };
}
/** Memoised insets of one region. */
export function insets(base) {
  const cache = new Map();
  return {
    mi: maxInset(base),
    at(o) { const k = Math.round(o * 1e4); if (!cache.has(k)) cache.set(k, insetLoops(base, o)); return cache.get(k); },
  };
}
/** The [outer CCW, hole CW] pair of the band between insets a (nearer the outline) and b of boundary loop k. */
export const pairOf = (A, B, k) => (k === 0 ? [A.loops[0], rev(B.loops[0])] : [rev(B.loops[k]), A.loops[k]]);

/**
 * A flat band between insets o0 < o1 of the region, y0 to y1: one closed solid per boundary loop (a ring
 * platform gets a band along its outer and its inner edge). false when the band does not fit.
 */
export function bandSolid(m, IN, base, o0, o1, y0, y1, tex) {
  if (!(o1 - o0 > 1e-4) || o1 > 0.97 * IN.mi) return false;
  const A = IN.at(o0), B = IN.at(o1);
  if (!A.ok || !B.ok) return false;
  base.forEach((_, k) => {
    const pair = pairOf(A, B, k);
    layeredSolid(m, [{ y: y1, loops: pair, tex }, { y: y0, loops: pair }], { top: tex, bottom: tex });
  });
  return true;
}
/**
 * A wall ring solid with a profile: rows [{y, o0, o1, tex}] top first, o0 / o1 = insets of its outer and inner
 * boundary (o0 < o1; a negative o0 grows the ring outward). One closed solid per boundary loop. tex of a row
 * = the band from that row down to the next. top / bottom = the cap textures. false when it does not fit.
 */
export function rimSolid(m, IN, base, rows, { top, bottom, only }) {
  for (const r of rows) {
    if (!(r.o1 - r.o0 > 1e-4) || r.o1 > 0.97 * IN.mi) return false;
    if (!IN.at(r.o0).ok || !IN.at(r.o1).ok) return false;
  }
  base.forEach((_, k) => {
    if (only && !only.includes(k)) return;
    const layers = rows.map((r) => ({ y: r.y, tex: r.tex, loops: pairOf(IN.at(r.o0), IN.at(r.o1), k) }));
    layeredSolid(m, layers, { top, bottom });
  });
  return true;
}
/** Closed slab over a region (top cap, sides, bottom cap). */
export function slab(m, tex, loops, y0, y1, sideTex = tex) {
  return layeredSolid(m, [{ y: y1, loops, tex: sideTex }, { y: y0, loops }], { top: tex, bottom: sideTex });
}
/**
 * A thin closed box between two plan points, y0 to y1, w wide. false for a zero-length strip. c > 0 chamfers
 * every edge of it by c (45 degrees, a few mm at the foot): a board, not a razor-edged brick.
 */
export function stripBox(m, tex, a, b, w, y0, y1, c = 0) {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (L < 1e-6 || !(y1 > y0) || !(w > 0)) return false;
  c = Math.min(c, (y1 - y0) * 0.35, w * 0.3, L * 0.3);
  if (!(c > 1e-4)) { const y = (y0 + y1) / 2; beamBox(m, tex, [a[0], y, a[1]], [b[0], y, b[1]], w, y1 - y0); return true; }
  const dx = (b[0] - a[0]) / L, dz = (b[1] - a[1]) / L, cx = (a[0] + b[0]) / 2, cz = (a[1] + b[1]) / 2;
  const c0 = Math.min(c, 0.004 * U * 0.4);
  const ring = (k) => {
    const hl = L / 2 - k, hw = w / 2 - k;
    const pts = [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]].map(([s1, t1]) => [cx + dx * s1 - dz * t1, cz + dz * s1 + dx * t1]);
    return area2(pts) < 0 ? pts.reverse() : pts;
  };
  layeredSolid(m, [{ y: y1, loops: [ring(c)], tex }, { y: y1 - c, loops: [ring(0)], tex }, { y: y0 + c0, loops: [ring(0)], tex }, { y: y0, loops: [ring(c0)], tex }], { top: tex, bottom: tex });
  return true;
}

/**
 * A flat band between insets q0 < q1 with its edges chamfered by ch (a board or a pattern strip: the critique reads a
 * razor-edged brick as low poly). yb..yt. false when it does not fit.
 */
export function chamBand(m, IN, base, q0, q1, yb, yt, tex, ch = 0.002 * UPM) {
  const c = Math.min(ch, (q1 - q0) * 0.3, (yt - yb) * 0.35), c0 = Math.min(c, 0.0016 * UPM);
  if (!(c > 1e-4)) return bandSolid(m, IN, base, q0, q1, yb, yt, tex);
  return rimSolid(m, IN, base, [{ y: yt, o0: q0 + c, o1: q1 - c, tex }, { y: yt - c, o0: q0, o1: q1, tex }, { y: yb + c0, o0: q0, o1: q1, tex }, { y: yb, o0: q0 + c0, o1: q1 - c0, tex }], { top: tex, bottom: tex });
}

const zeros = (n) => Array.from({ length: n }, () => [0, 0]);
/** Cap polygon (outer + holes) at height y, facing up. */
export function capUp(m, tex, loops, y) {
  const { pts, tris } = triangulateShape({ outer: loops[0], holes: loops.slice(1) });
  if (tris.length) m.polygon(tex, pts.map((p) => P3(p, y)), [0, 1, 0], zeros(pts.length), tris, 1);
}
/**
 * The sides and the bottom of a chamfered plate y0..y1 over the region (a 45 degree facet at the top, another
 * small one at the foot: no razor edge). The top is left open for the caller, who covers the loops this returns
 * (the outline inset by c) at y1. null when the plate does not fit.
 */
export function plateSides(m, IN, base, y0, y1, c, tex, cutPts = null) {
  c = Math.min(c, (y1 - y0) * 0.4);
  const c0 = Math.min(c, 0.0016 * UPM), T = IN.at(c), B = IN.at(c0);
  if (!(c > 1e-4) || !T.ok || !B.ok || T.loops.length !== base.length || B.loops.length !== base.length) return null;
  if (T.loops.some((l, k) => l.length !== base[k].length) || B.loops.some((l, k) => l.length !== base[k].length)) return null;
  const rows = [{ y: y1, loops: T.loops }, { y: y1 - c, loops: base }, { y: y0 + c0, loops: base }, { y: y0, loops: B.loops }];
  for (let li = 0; li < rows.length - 1; li++) {
    const A = rows[li], Bq = rows[li + 1];
    A.loops.forEach((la, k) => {
      const lb = Bq.loops[k], n = la.length;
      for (let j = 0; j < n; j++) {
        const j1 = (j + 1) % n, a0 = la[j], a1 = la[j1], b0 = lb[j], b1 = lb[j1];
        const ex = a1[0] - a0[0], ez = a1[1] - a0[1], el = Math.hypot(ex, ez) || 1, ox = ez / el, oz = -ex / el;
        const dr = ((b0[0] + b1[0] - a0[0] - a1[0]) / 2) * ox + ((b0[1] + b1[1] - a0[1] - a1[1]) / 2) * oz, dy = Bq.y - A.y;
        const nom = [ox * -dy, dr, oz * -dy];
        if (Math.hypot(...nom) < 1e-9) continue;
        // the top edge carries the vertices where the tone cuts of the top meet it, so the sides and the stripes share them
        const mids = li === 0 && cutPts && k === 0 ? cutPts(a0, a1).map((p) => P3(p, A.y)) : [];
        if (!mids.length) { faceOut(m, tex, [P3(a0, A.y), P3(a1, A.y), P3(b1, Bq.y), P3(b0, Bq.y)], nom); continue; }
        // collinear points on the top edge: a fan from the far corner (a fan from a0 would be degenerate along that edge)
        const Q = [P3(a0, A.y), ...mids, P3(a1, A.y), P3(b1, Bq.y), P3(b0, Bq.y)], e1 = [Q[Q.length - 3][0] - Q[0][0], Q[Q.length - 3][1] - Q[0][1], Q[Q.length - 3][2] - Q[0][2]], e2 = [Q[Q.length - 1][0] - Q[0][0], Q[Q.length - 1][1] - Q[0][1], Q[Q.length - 1][2] - Q[0][2]];
        let nn = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
        const nl = Math.hypot(...nn) || 1;
        nn = nn.map((v) => v / nl);
        if (nn[0] * nom[0] + nn[1] * nom[1] + nn[2] * nom[2] < 0) nn = nn.map((v) => -v);
        const last = Q.length - 1, tris = [];
        for (let i = 0; i < last - 1; i++) tris.push([last, i, i + 1]);   // from b0 over the top chain and b1
        m.polygon(tex, Q, nn, Q.map(() => [0, 0]), tris, 1);
      }
    });
  }
  const bt = triangulateShape({ outer: B.loops[0], holes: B.loops.slice(1) });
  if (bt.tris.length) m.polygon(tex, bt.pts.map((p) => P3(p, y0)), [0, -1, 0], zeros(bt.pts.length), bt.tris, 1);
  return T.loops;
}
/**
 * The top of a plate in concentric tones: offs ascending insets (offs[0] = the top edge), band i between offs[i]
 * and offs[i + 1] in texs[i]; the middle inside the last inset in texs[last]. false when two insets disagree on
 * vertex counts (the caller covers the top in one piece instead).
 */
export function toneRings(m, IN, y, offs, texs) {
  const L = offs.map((o) => IN.at(o));
  if (L.some((r) => !r.ok)) return false;
  for (let i = 0; i + 1 < L.length; i++) if (L[i].loops.length !== L[i + 1].loops.length || L[i].loops.some((l, k) => l.length !== L[i + 1].loops[k].length)) return false;
  for (let i = 0; i + 1 < L.length; i++) {
    L[i].loops.forEach((la, k) => {
      const lb = L[i + 1].loops[k], n = la.length;
      for (let j = 0; j < n; j++) { const j1 = (j + 1) % n; faceOut(m, texs[i], [P3(la[j], y), P3(la[j1], y), P3(lb[j1], y), P3(lb[j], y)], [0, 1, 0]); }
    });
  }
  capUp(m, texs[texs.length - 1], L[L.length - 1].loops, y);
  return true;
}
/** Keep the part of a polygon with dot(p, n) >= d (Sutherland-Hodgman against one half plane). */
function clipHalf(poly, n, d) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], da = a[0] * n[0] + a[1] * n[1] - d, db = b[0] * n[0] + b[1] * n[1] - d;
    if (da >= 0) out.push(a);
    if ((da > 0 && db < 0) || (da < 0 && db > 0)) { const t = da / (da - db); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  }
  return out;
}
/** True for a convex simple polygon (all turns one way). */
export function isConvex(P) {
  let sg = 0;
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length], c = P[(i + 2) % P.length], z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(z) < 1e-9) continue;
    if (sg && Math.sign(z) !== sg) return false;
    sg = Math.sign(z);
  }
  return true;
}
/**
 * The top of a plate over one convex loop in stripes: cuts ascending positions along axis n (a unit vector, measured
 * from c), stripe k between cuts[k - 1] and cuts[k], texture texOf(k). Every stripe is cut out of the loop, so
 * the stripes tile it exactly.
 */
export function toneStripes(m, loop, y, c, n, cuts, texOf) {
  const nd = (d) => d + n[0] * c[0] + n[1] * c[1];
  for (let k = 0; k <= cuts.length; k++) {
    let P = loop;
    if (k > 0) P = clipHalf(P, n, nd(cuts[k - 1]));
    if (k < cuts.length && P.length >= 3) P = clipHalf(P, [-n[0], -n[1]], -nd(cuts[k]));
    if (P.length < 3 || Math.abs(area2(P)) < 1e-4) continue;
    const { pts, tris } = triangulateShape({ outer: P, holes: [] });
    if (tris.length) m.polygon(texOf(k), pts.map((p) => P3(p, y)), [0, 1, 0], zeros(pts.length), tris, 1);
  }
}
/**
 * The points where the cut lines of toneStripes cross the segment a -> b (strictly between its ends, in order),
 * computed the way clipHalf does so both sides of a shared edge get the same vertices: pass this as plateSides' cutPts.
 */
export function stripeCutPts(c, n, cuts) {
  const nd = (d) => d + n[0] * c[0] + n[1] * c[1];
  return (a, b) => {
    const out = [];
    for (const cut of cuts) {
      const d = nd(cut), da = a[0] * n[0] + a[1] * n[1] - d, db = b[0] * n[0] + b[1] * n[1] - d;
      if ((da > 0 && db < 0) || (da < 0 && db > 0)) {
        const t = da / (da - db);
        out.push([t, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]]);
      }
    }
    return out.sort((p, q) => p[0] - q[0]).map((p) => p[1]);
  };
}

/** A convex polygon (CCW, plan) clipped by a convex CCW quad / polygon: the part of subject inside clip. */
export function clipConvex(subject, clip) {
  let P = subject;
  for (let i = 0; i < clip.length && P.length; i++) {
    const a = clip[i], b = clip[(i + 1) % clip.length], ex = b[0] - a[0], ez = b[1] - a[1], el = Math.hypot(ex, ez) || 1, n = [-ez / el, ex / el];
    P = clipHalf(P, n, n[0] * a[0] + n[1] * a[1]);
  }
  return P;
}
/** Drop repeated and collinear vertices of a plan polygon (within eps). */
export function tidyPoly(P, eps = 1e-3) {
  let out = P.filter((p, i) => Math.hypot(p[0] - P[(i + 1) % P.length][0], p[1] - P[(i + 1) % P.length][1]) > eps);
  let changed = true;
  while (changed && out.length > 3) {
    changed = false;
    for (let i = 0; i < out.length; i++) {
      const a = out[(i + out.length - 1) % out.length], b = out[i], c = out[(i + 1) % out.length], z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
      if (Math.abs(z) < eps * Math.hypot(c[0] - a[0], c[1] - a[1])) { out.splice(i, 1); changed = true; break; }
    }
  }
  return out;
}
/** A convex CCW plan polygon moved inward by c at every edge (mitred, bounded); null when it collapses. */
export function insetConvex(P, c) {
  const n = P.length, out = [];
  for (let i = 0; i < n; i++) {
    const a = P[(i + n - 1) % n], b = P[i], d = P[(i + 1) % n];
    const e1 = [b[0] - a[0], b[1] - a[1]], e2 = [d[0] - b[0], d[1] - b[1]], l1 = Math.hypot(...e1) || 1, l2 = Math.hypot(...e2) || 1;
    const n1 = [-e1[1] / l1, e1[0] / l1], n2 = [-e2[1] / l2, e2[0] / l2], bis = [n1[0] + n2[0], n1[1] + n2[1]], k = 1 + n1[0] * n2[0] + n1[1] * n2[1];
    if (k < 1e-6) return null;
    const f = Math.min(3, 1 / k) * c;
    out.push([b[0] + bis[0] * f, b[1] + bis[1] * f]);
  }
  return area2(out) > 0 && area2(out) < area2(P) ? out : null;
}
/**
 * A closed prism over a convex plan polygon y0..y1 with its edges chamfered by c (a board cut to an outline). A piece too
 * small to chamfer is a plain prism. false for a degenerate polygon.
 */
export function prism(m, tex, P0, y0, y1, c = 0) {
  const P = tidyPoly(P0, 0.004 * UPM);   // vertices closer than 4 mm merge (a mitre at two near-coincident ones is a spike)
  if (P.length < 3 || area2(P) < 1e-6) return false;
  // a sliver (a board corner cut to a few millimetres at a curved edge) would weld into open edges: skip it
  let per = 0;
  for (let i = 0; i < P.length; i++) per += Math.hypot(P[(i + 1) % P.length][0] - P[i][0], P[(i + 1) % P.length][1] - P[i][1]);
  const wid = (2 * area2(P)) / per;   // about the width of a thin piece; a chamfer wider than a third of it would fold the top
  if (wid < 0.006 * UPM) return false;
  const cc = Math.min(c, (y1 - y0) * 0.35, wid / 3), c0 = Math.min(cc, 0.0016 * UPM), T = cc > 1e-4 ? insetConvex(P, cc) : null, B = T ? insetConvex(P, c0) : null;
  // an acute corner (a board end cut by a curve) can fold the capped mitre: then the piece is a plain prism
  const good = (Q) => Q.every((q, i) => {
    const q2 = Q[(i + 1) % Q.length], p = P[i], p2 = P[(i + 1) % P.length];
    if ((q2[0] - q[0]) * (p2[0] - p[0]) + (q2[1] - q[1]) * (p2[1] - p[1]) <= 0) return false;
    return P.every((a, j) => { const b = P[(j + 1) % P.length]; return (b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]) >= -1e-9; });
  });
  if (!T || !B || !good(T) || !good(B)) return slab(m, tex, [P], y0, y1, tex);
  layeredSolid(m, [{ y: y1, loops: [T], tex }, { y: y1 - cc, loops: [P], tex }, { y: y0 + c0, loops: [P], tex }, { y: y0, loops: [B], tex }], { top: tex, bottom: tex });
  return true;
}

/** Remove the parts of the plan segment a -> b that lie inside any of the regions: [[p, q], ..] pieces kept. */
export function clipOut(pieces, regions, minLen = 0) {
  let cur = pieces;
  for (const R of regions) {
    const next = [];
    for (const [p, q] of cur) {
      const dx = q[0] - p[0], dz = q[1] - p[1], L2 = dx * dx + dz * dz;
      if (L2 < 1e-12) continue;
      const cuts = clipSeg(p, q, R, 0).map(([u, v]) => [((u[0] - p[0]) * dx + (u[1] - p[1]) * dz) / L2, ((v[0] - p[0]) * dx + (v[1] - p[1]) * dz) / L2].sort((s, t) => s - t));
      let t0 = 0;
      for (const [s, e] of cuts) { if (s > t0) next.push([[p[0] + dx * t0, p[1] + dz * t0], [p[0] + dx * s, p[1] + dz * s]]); t0 = Math.max(t0, e); }
      if (t0 < 1) next.push([[p[0] + dx * t0, p[1] + dz * t0], q]);
    }
    cur = next;
  }
  return cur.filter(([p, q]) => Math.hypot(q[0] - p[0], q[1] - p[1]) > minLen);
}

/** Pieces of the plan segment a -> b that lie inside the region, longer than minLen: [[p, q], ..]. */
export function clipSeg(a, b, loops, minLen = 0) {
  const dx = b[0] - a[0], dz = b[1] - a[1], ts = [0, 1];
  for (const L of loops) {
    for (let i = 0; i < L.length; i++) {
      const p = L[i], q = L[(i + 1) % L.length], ex = q[0] - p[0], ez = q[1] - p[1], den = dx * ez - dz * ex;
      if (Math.abs(den) < 1e-12) continue;
      const t = ((p[0] - a[0]) * ez - (p[1] - a[1]) * ex) / den, u = ((p[0] - a[0]) * dz - (p[1] - a[1]) * dx) / den;
      if (t > 1e-9 && t < 1 - 1e-9 && u >= -1e-9 && u < 1 - 1e-9) ts.push(t);   // half-open with a margin: a ray through a vertex counts once, never zero times
    }
  }
  ts.sort((x, y) => x - y);
  const spans = [];
  for (let i = 0; i + 1 < ts.length; i++) {
    const t0 = ts[i], t1 = ts[i + 1];
    if (t1 - t0 < 1e-9) continue;
    const tm = (t0 + t1) / 2;
    if (!inRegion(loops, a[0] + dx * tm, a[1] + dz * tm)) continue;
    if (spans.length && Math.abs(spans[spans.length - 1][1] - t0) < 1e-9) spans[spans.length - 1][1] = t1; else spans.push([t0, t1]);
  }
  const L = Math.hypot(dx, dz);
  return spans.filter(([t0, t1]) => (t1 - t0) * L > minLen).map(([t0, t1]) => [[a[0] + dx * t0, a[1] + dz * t0], [a[0] + dx * t1, a[1] + dz * t1]]);
}

/**
 * The water of a basin as a thin closed slab (top at y, thick below it): the top is a gradient surface of rings
 * from the outline inward, and the UV v of every top vertex is its depth factor (0 at the rim .. 1 deepest;
 * the exporter writes it as the _WATER vertex attribute, packages/three applyWater reads it). Sides and bottom
 * are flat (depth 0). The edges are chamfered (a lens of 45 degree steps, so the critique reads them as bevelled,
 * not razor edges). loops = the water outline (outer CCW, holes CW).
 */
export function waterSlab(m, tex, loops, y, thick) {
  const yb = y - thick;
  let c = Math.min(thick * 0.34, 0.012 * U), top = loops;
  const T = c > 0 ? insetLoops(loops, c) : null;
  if (T && T.ok && T.loops.length === loops.length && T.loops.every((l, k) => l.length === loops[k].length)) top = T.loops; else c = 0;
  const IN = insets(top), mi = IN.mi, ring = [[0, 0], [0.22, 0.4], [0.5, 0.75], [0.8, 1]];
  const rings = [];
  for (const [f, d] of ring) {
    const r = IN.at(f * mi);
    if (r.ok && (!rings.length || r.off > rings[rings.length - 1].off + 1e-6 || f === 0)) rings.push({ loops: r.loops, d, off: r.off });
  }
  const N = [0, 1, 0], vt = (d) => [0.5, d];
  for (let i = 0; i + 1 < rings.length; i++) {
    const A = rings[i], B = rings[i + 1];
    A.loops.forEach((la, k) => {
      const lb = B.loops[k];
      for (let j = 0; j < la.length; j++) {
        const j1 = (j + 1) % la.length;
        m.face(tex, [P3(la[j], y), P3(la[j1], y), P3(lb[j1], y), P3(lb[j], y)], N, [vt(A.d), vt(A.d), vt(B.d), vt(B.d)], N, 0);
      }
    });
  }
  const last = rings[rings.length - 1], { pts, tris } = triangulateShape({ outer: last.loops[0], holes: last.loops.slice(1) });
  if (tris.length) m.polygon(tex, pts.map((p) => P3(p, y)), N, pts.map(() => vt(last.d)), tris, 0);
  // sides: top rim -> outline (chamfer), the outline straight down, outline -> bottom rim (chamfer); outward of the solid
  const rows = c > 0 ? [[top, y], [loops, y - c], [loops, yb + c], [top, yb]] : [[loops, y], [loops, yb]];
  for (let i = 0; i + 1 < rows.length; i++) {
    const [LA, ya] = rows[i], [LB, yb2] = rows[i + 1], dy = yb2 - ya;
    LA.forEach((la, k) => {
      const lb = LB[k], n = la.length;
      for (let j = 0; j < n; j++) {
        const j1 = (j + 1) % n, a0 = la[j], a1 = la[j1], b0 = lb[j], b1 = lb[j1];
        const ex = a1[0] - a0[0], ez = a1[1] - a0[1], el = Math.hypot(ex, ez) || 1, ox = ez / el, oz = -ex / el;
        const dr = ((b0[0] + b1[0] - a0[0] - a1[0]) / 2) * ox + ((b0[1] + b1[1] - a0[1] - a1[1]) / 2) * oz;
        const nom = [ox * -dy, dr, oz * -dy], nl = Math.hypot(...nom);
        if (nl < 1e-9) continue;
        const nn = nom.map((v) => v / nl);
        m.face(tex, [P3(a0, ya), P3(a1, ya), P3(b1, yb2), P3(b0, yb2)], nn, [vt(0), vt(0), vt(0), vt(0)], nom, 0);
      }
    });
  }
  const bt = triangulateShape({ outer: top[0], holes: top.slice(1) });
  if (bt.tris.length) m.polygon(tex, bt.pts.map((p) => P3(p, yb)), [0, -1, 0], bt.pts.map(() => vt(0)), bt.tris, 0);
  return rings.length;
}

// ---------- water forms: streams, curtains ----------
const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit3 = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
/**
 * A quad of water with its depth factor v in UV v (the exporter writes it as _WATER): wound so that its normal faces nom.
 * normals = optional per-vertex normals (smooth shading), in the winding of P.
 */
export function faceV(m, tex, P, nom, v, normals = null) {
  const n = unit3(cross3(sub3(P[1], P[0]), sub3(P[2], P[0])));
  if (!Number.isFinite(n[0]) || Math.hypot(...n) < 0.5) return false;
  const flip = dot3(n, nom) < 0, Q = flip ? P.slice().reverse() : P, nn = Q.map((_, i) => (normals ? (flip ? normals[P.length - 1 - i] : normals[i]) : (flip ? [-n[0], -n[1], -n[2]] : n)));
  m.face(tex, Q, nn, Q.map(() => [0.5, v]), flip ? [-n[0], -n[1], -n[2]] : n, 0);
  return true;
}
/**
 * A closed tapered tube of water along 3D centre points (a stream: a vertical column or an arc), radii[i] at point i, sides
 * around. The ends are closed with a small cone so no 90 degree rim is left. v0..v1 = the depth factor along it.
 */
export function stream(m, tex, pts, radii, sides, v0 = 0.2, v1 = 0.5) {
  const n = pts.length, rings = [], vt = (i) => v0 + (v1 - v0) * (i / Math.max(1, n - 1));
  for (let i = 0; i < n; i++) {
    const T = unit3(sub3(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)]));
    // the frame is carried along the stream (parallel transport): it never flips between two rings
    let U;
    if (i === 0) U = unit3(cross3(T, Math.abs(T[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]));
    else { const pu = rings[i - 1].U, d = dot3(pu, T); U = unit3([pu[0] - T[0] * d, pu[1] - T[1] * d, pu[2] - T[2] * d]); }
    const V = cross3(T, U), dirs = [], ring = [];
    for (let k = 0; k < sides; k++) { const t = (2 * Math.PI * k) / sides, d = [U[0] * Math.cos(t) + V[0] * Math.sin(t), U[1] * Math.cos(t) + V[1] * Math.sin(t), U[2] * Math.cos(t) + V[2] * Math.sin(t)]; dirs.push(d); ring.push([pts[i][0] + d[0] * radii[i], pts[i][1] + d[1] * radii[i], pts[i][2] + d[2] * radii[i]]); }
    rings.push({ ring, dirs, T, U });
  }
  for (let i = 0; i + 1 < n; i++) {
    const A = rings[i], B = rings[i + 1];
    for (let k = 0; k < sides; k++) {
      const k1 = (k + 1) % sides, P = [A.ring[k], A.ring[k1], B.ring[k1], B.ring[k]], c = [0, 1, 2, 3].reduce((s, j) => [s[0] + P[j][0] / 4, s[1] + P[j][1] / 4, s[2] + P[j][2] / 4], [0, 0, 0]), mid = [(pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2, (pts[i][2] + pts[i + 1][2]) / 2];
      faceV(m, tex, P, sub3(c, mid), (vt(i) + vt(i + 1)) / 2, [A.dirs[k], A.dirs[k1], B.dirs[k1], B.dirs[k]]);
    }
  }
  // the ends: a short cone to a flat cap a third of the radius
  for (const [i, sgn] of [[0, -1], [n - 1, 1]]) {
    const R = rings[i], tip = [pts[i][0] + R.T[0] * sgn * radii[i] * 0.5, pts[i][1] + R.T[1] * sgn * radii[i] * 0.5, pts[i][2] + R.T[2] * sgn * radii[i] * 0.5], small = R.ring.map((p, k) => [tip[0] + R.dirs[k][0] * radii[i] * 0.4, tip[1] + R.dirs[k][1] * radii[i] * 0.4, tip[2] + R.dirs[k][2] * radii[i] * 0.4]);
    for (let k = 0; k < sides; k++) {
      const k1 = (k + 1) % sides, P = [R.ring[k], R.ring[k1], small[k1], small[k]];
      faceV(m, tex, P, sub3([(P[0][0] + P[2][0]) / 2, (P[0][1] + P[2][1]) / 2, (P[0][2] + P[2][2]) / 2], pts[i]), vt(i));
    }
    const tris = []; for (let k = 1; k < sides - 1; k++) tris.push([0, k, k + 1]);
    const nrm = [R.T[0] * sgn, R.T[1] * sgn, R.T[2] * sgn], cp = cross3(sub3(small[1], small[0]), sub3(small[2], small[0]));
    m.polygon(tex, dot3(cp, nrm) >= 0 ? small : small.slice().reverse(), nrm, small.map(() => [0.5, vt(i)]), dot3(cp, nrm) >= 0 ? tris : tris.map(([a, b, c]) => [a, c, b]), 0);
  }
  return m;
}
/**
 * A thin curtain of water between two points of a vertical section (r, y): a closed ring of revolution about the y axis, its
 * cross-section an octagon (a flat top and bottom, 45 degree facets, so no razor edge), th thick, v = its depth factor.
 */
export function curtain(m, tex, A, B, th, sides, v = 0.3, axis = [0, 0]) {
  const d = unit3([B[0] - A[0], B[1] - A[1], 0]), n = [-d[1], d[0]], h = th / 2, c = h * 0.6;
  const at = (P, a, b) => [P[0] + d[0] * a + n[0] * b, P[1] + d[1] * a + n[1] * b];
  const poly = [at(A, c, h), at(B, -c, h), at(B, 0, h - c), at(B, 0, -(h - c)), at(B, -c, -h), at(A, c, -h), at(A, 0, -(h - c)), at(A, 0, h - c)];
  if (poly.some((p) => p[0] < 0.2 * h)) return false;
  const cen = [poly.reduce((s, p) => s + p[0], 0) / poly.length, poly.reduce((s, p) => s + p[1], 0) / poly.length];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    for (let k = 0; k < sides; k++) {
      const t0 = (2 * Math.PI * k) / sides, t1 = (2 * Math.PI * (k + 1)) / sides, tm = (t0 + t1) / 2;
      const P = [[p[0] * Math.cos(t0), p[1], p[0] * Math.sin(t0)], [p[0] * Math.cos(t1), p[1], p[0] * Math.sin(t1)], [q[0] * Math.cos(t1), q[1], q[0] * Math.sin(t1)], [q[0] * Math.cos(t0), q[1], q[0] * Math.sin(t0)]];
      const fc = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
      faceV(m, tex, P.map((x) => [x[0] + axis[0], x[1], x[2] + axis[1]]), [(fc[0] - cen[0]) * Math.cos(tm), fc[1] - cen[1], (fc[0] - cen[0]) * Math.sin(tm)], v);
    }
  }
  return true;
}

/** Plan strip around a path: [[x, z], ..] centre points, w wide -> CCW outline loop (flat ends) or null when it folds. */
export function stripLoop(pts, w, closedPath = false) {
  const n = pts.length, left = [], right = [], hw = w / 2;
  const T = (i) => {
    const a = pts[closedPath ? (i - 1 + n) % n : Math.max(0, i - 1)], b = pts[closedPath ? (i + 1) % n : Math.min(n - 1, i + 1)];
    const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
    return [dx / l, dz / l];
  };
  for (let i = 0; i < n; i++) {
    const t = T(i), nrm = [-t[1], t[0]];
    // mitre: widen by 1 / cos of half the turn between the two segments at a corner (bounded)
    let k = 1;
    if (i > 0 && i < n - 1) {
      const a = pts[i - 1], b = pts[i], c = pts[i + 1], t1 = [b[0] - a[0], b[1] - a[1]], t2 = [c[0] - b[0], c[1] - b[1]], l1 = Math.hypot(...t1) || 1, l2 = Math.hypot(...t2) || 1;
      const cs = (t1[0] * t2[0] + t1[1] * t2[1]) / (l1 * l2);
      k = 1 / Math.max(0.5, Math.cos(Math.acos(Math.max(-1, Math.min(1, cs))) / 2));
    }
    left.push([pts[i][0] + nrm[0] * hw * k, pts[i][1] + nrm[1] * hw * k]);
    right.push([pts[i][0] - nrm[0] * hw * k, pts[i][1] - nrm[1] * hw * k]);
  }
  const loop = [...right, ...left.slice().reverse()];
  // left of travel is -x of the heading: the loop right -> left reversed runs CCW in (x, z) when heading +z... check the sign
  let a2 = 0;
  for (let i = 0; i < loop.length; i++) { const p = loop[i], q = loop[(i + 1) % loop.length]; a2 += p[0] * q[1] - q[0] * p[1]; }
  const out = a2 < 0 ? loop.slice().reverse() : loop;
  // simple polygon: no two non-adjacent edges cross
  const E = out.length, X = (p, q, r, s) => { const d = (q[0] - p[0]) * (s[1] - r[1]) - (q[1] - p[1]) * (s[0] - r[0]); if (Math.abs(d) < 1e-12) return false; const t = ((r[0] - p[0]) * (s[1] - r[1]) - (r[1] - p[1]) * (s[0] - r[0])) / d, u = ((r[0] - p[0]) * (q[1] - p[1]) - (r[1] - p[1]) * (q[0] - p[0])) / d; return t > 1e-6 && t < 1 - 1e-6 && u > 1e-6 && u < 1 - 1e-6; };
  for (let i = 0; i < E; i++) for (let j = i + 2; j < E; j++) { if (i === 0 && j === E - 1) continue; if (X(out[i], out[(i + 1) % E], out[j], out[(j + 1) % E])) return null; }
  return out;
}

/**
 * Collider markers (axis-aligned boxes, y0 .. y1) that fill a plan region: rows of boxes along x, each row where the
 * whole strip lies inside the region (so a box never pokes out). A pool, a planter or a fountain is not walkable: the
 * walk export carries these, a place preview takes their footprint out of the floor. Bounded at about cap boxes.
 */
export function colliderRows(loops, y0, y1, room, cap = 24) {
  const b = bbox2(loops[0]), c = Math.max(0.5 * UPM, b.d / cap), out = [], e = 0.01 * UPM, step = Math.max(0.1 * UPM, b.w / 200);
  for (let z0 = b.z0; z0 < b.z1 - 1e-6; z0 += c) {
    const z1 = Math.min(b.z1, z0 + c), zm = (z0 + z1) / 2;
    let run = null;
    const flush = () => { if (run && run[1] - run[0] >= 0.1 * UPM) out.push({ kind: 'collider', pos: [(run[0] + run[1]) / 2, (y0 + y1) / 2, zm], dir: [0, 0, 1], data: { room, w: run[1] - run[0], h: y1 - y0, d: z1 - z0 - 2 * e } }); run = null; };
    for (let x = b.x0; x <= b.x1 + 1e-6; x += step) {
      if (inRegion(loops, x, z0 + e) && inRegion(loops, x, zm) && inRegion(loops, x, z1 - e)) { if (!run) run = [x, x]; else run[1] = x; } else flush();
    }
    flush();
  }
  return out;
}

/** Least distance between two plan segments p-q and r-s (0 when they cross). */
export function segDist(p, q, r, s) {
  const pt = (a, b, c) => { const dx = c[0] - b[0], dz = c[1] - b[1], L2 = dx * dx + dz * dz, t = L2 < 1e-12 ? 0 : Math.max(0, Math.min(1, ((a[0] - b[0]) * dx + (a[1] - b[1]) * dz) / L2)); return Math.hypot(a[0] - b[0] - dx * t, a[1] - b[1] - dz * t); };
  const o = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  if (o(p, q, r) * o(p, q, s) < 0 && o(r, s, p) * o(r, s, q) < 0) return 0;
  return Math.min(pt(p, r, s), pt(q, r, s), pt(r, p, q), pt(s, p, q));
}
/** Least distance between non-adjacent segments of a plan polyline [[x, z], ..] (Infinity for under 3 segments). */
export function selfGap(pts) {
  let g = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) for (let j = i + 2; j + 1 < pts.length; j++) g = Math.min(g, segDist(pts[i], pts[i + 1], pts[j], pts[j + 1]));
  return g;
}

/** Plan point and unit tangent at arc length s along a plan polyline [[x, z], ..] (open). */
export function planAt(pts, s) {
  let acc = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (s <= acc + l + 1e-9 || i === pts.length - 2) { const f = l > 1e-9 ? (s - acc) / l : 0; return { p: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], t: l > 1e-9 ? [(b[0] - a[0]) / l, (b[1] - a[1]) / l] : [1, 0] }; }
    acc += l;
  }
  return { p: pts[pts.length - 1], t: [1, 0] };
}
/** Length of a plan polyline. */
export const planLen = (pts) => pts.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0);

/**
 * Visible same-facing overlaps of coplanar triangles of different materials (the flicker of z-fighting): triangles that
 * do not face down (a downward face is a hidden contact face), face the same way, lie within tol of one plane and overlap
 * in it, each pair in two different materials (two overlapping faces of one colour cannot flicker). -> [{area, at}]
 */
export function coplanarOverlaps(mesh, tol = 0.002 * UPM) {
  const tris = [];
  for (const [gk, g] of mesh.groups) {
    for (let i = 0; i < g.idx.length; i += 3) {
      const P = [0, 1, 2].map((k) => { const j = g.idx[i + k]; return [g.pos[j * 3], g.pos[j * 3 + 1], g.pos[j * 3 + 2]]; });
      const u = [P[1][0] - P[0][0], P[1][1] - P[0][1], P[1][2] - P[0][2]], v = [P[2][0] - P[0][0], P[2][1] - P[0][1], P[2][2] - P[0][2]];
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n);
      if (l < 1e-9) continue;
      const nn = n.map((x) => x / l);
      if (nn[1] < -0.5) continue;
      tris.push({ P, n: nn, g: gk, d: nn[0] * P[0][0] + nn[1] * P[0][1] + nn[2] * P[0][2], lo: [0, 1, 2].map((k) => Math.min(P[0][k], P[1][k], P[2][k])), hi: [0, 1, 2].map((k) => Math.max(P[0][k], P[1][k], P[2][k])) });
    }
  }
  const B = tol * 8, buckets = new Map();
  for (const t of tris) {
    const key = `${t.n.map((x) => Math.round(x * 50)).join(',')}|${Math.floor(t.d / B)}`;
    (buckets.get(key) || buckets.set(key, []).get(key)).push(t);
  }
  const hits = [], test = (a, b) => {
    if (a.g === b.g || Math.abs(a.d - b.d) > tol || a.n[0] * b.n[0] + a.n[1] * b.n[1] + a.n[2] * b.n[2] < 0.999) return;
    for (let k = 0; k < 3; k++) if (a.hi[k] < b.lo[k] - tol || b.hi[k] < a.lo[k] - tol) return;
    const ov = overlapArea(a, b);
    if (ov > 1e-6) hits.push({ area: ov, at: a.P[0], groups: [a.g, b.g], y: [a.P[0][1], b.P[0][1]] });
  };
  for (const [key, list] of buckets) {
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) test(list[i], list[j]);
    const [nk, dk] = key.split('|'), next = buckets.get(`${nk}|${Number(dk) + 1}`);
    if (next) for (const a of list) for (const b of next) test(a, b);
  }
  return hits;
}
/** Overlap area of two coplanar triangles (convex clip in the plane of a). */
function overlapArea(a, b) {
  // project on the two axes of the plane
  const n = a.n, ax = Math.abs(n[0]) > 0.9 ? 1 : 0, u = (() => { const e = ax ? [0, 1, 0] : [1, 0, 0]; const d = e[0] * n[0] + e[1] * n[1] + e[2] * n[2]; const w = [e[0] - n[0] * d, e[1] - n[1] * d, e[2] - n[2] * d]; const l = Math.hypot(...w); return w.map((x) => x / l); })();
  const v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
  const pr = (T) => T.P.map((p) => [p[0] * u[0] + p[1] * u[1] + p[2] * u[2], p[0] * v[0] + p[1] * v[1] + p[2] * v[2]]);
  const area = (P) => P.reduce((s, p, i) => { const q = P[(i + 1) % P.length]; return s + (p[0] * q[1] - q[0] * p[1]); }, 0) / 2;
  let A = pr(a), B = pr(b);
  if (area(A) < 0) A = A.slice().reverse();
  if (area(B) < 0) B = B.slice().reverse();
  let poly = A;
  for (let i = 0; i < B.length && poly.length; i++) {
    const p = B[i], q = B[(i + 1) % B.length], side = (x) => (q[0] - p[0]) * (x[1] - p[1]) - (q[1] - p[1]) * (x[0] - p[0]), out = [];
    for (let j = 0; j < poly.length; j++) {
      const c = poly[j], d = poly[(j + 1) % poly.length], sc = side(c), sd = side(d);
      if (sc >= 0) out.push(c);
      if ((sc > 0 && sd < 0) || (sc < 0 && sd > 0)) { const t = sc / (sc - sd); out.push([c[0] + (d[0] - c[0]) * t, c[1] + (d[1] - c[1]) * t]); }
    }
    poly = out;
  }
  return poly.length >= 3 ? Math.abs(area(poly)) : 0;
}
