// Z2 (C10, C12): exact cuts for figure shells. A shell used to keep or drop whole host faces (by their centre), so a
// helmet rim and a visor opening followed the host's facets (a jagged rim, streaks left across the visor). Here the
// host triangles are cut along the keep planes and along the drawn visor outline, so both edges are the drawn lines
// whatever the host's facet size. Points are [x, y, z] arrays that carry their shell normal as p.n.
import { triangulate } from '../poly2d.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const EPS = 1e-7;

function mix(a, b, t) {
  const p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  if (a.n && b.n) { const n = [a.n[0] + (b.n[0] - a.n[0]) * t, a.n[1] + (b.n[1] - a.n[1]) * t, a.n[2] + (b.n[2] - a.n[2]) * t], l = len(n); p.n = l > 1e-12 ? [n[0] / l, n[1] / l, n[2] / l] : a.n; }
  p.cut = true;
  return p;
}
/** Split a convex polygon by f (signed distance): -> {in (f >= 0), out (f < 0)}; either may be null. */
export function splitPoly(poly, f) {
  const d = poly.map(f);
  if (d.every((v) => v >= -EPS)) return { in: poly, out: null };
  if (d.every((v) => v <= EPS)) return { in: null, out: poly };
  const A = [], B = [];
  for (let i = 0; i < poly.length; i++) {
    const j = (i + 1) % poly.length, a = poly[i], b = poly[j], da = d[i], db = d[j];
    if (da >= -EPS) A.push(a);
    if (da <= EPS) B.push(a);
    if ((da > EPS && db < -EPS) || (da < -EPS && db > EPS)) { const m = mix(a, b, da / (da - db)); A.push(m); B.push(m); }
  }
  return { in: A.length >= 3 ? A : null, out: B.length >= 3 ? B : null };
}
const area3 = (P) => { let s = [0, 0, 0]; for (let i = 1; i + 1 < P.length; i++) { const c = cross(sub(P[i], P[0]), sub(P[i + 1], P[0])); s = [s[0] + c[0], s[1] + c[1], s[2] + c[2]]; } return len(s) / 2; };
/** Fan a convex polygon into triangles (slivers dropped). */
export function fan(poly, out, minArea = 1e-9) {
  for (let i = 1; i + 1 < poly.length; i++) { const T = [poly[0], poly[i], poly[i + 1]]; if (area3(T) > minArea) out.push(T); }
  return out;
}
/** Keep the part of a triangle on the positive side of every plane function. -> convex polygon or null */
export function clipKeep(tri, planes) {
  let cur = tri;
  for (const f of planes) { cur = splitPoly(cur, f).in; if (!cur) return null; }
  return cur;
}
/**
 * A drawn outline (2D, any simple polygon) as convex pieces, each a list of edge functions of a 3D point projected by
 * uv(p) -> [u, v]: positive inside.
 */
export function outlinePieces(loop, uv) {
  let L = loop.slice();
  let a = 0;
  for (let i = 0; i < L.length; i++) { const p = L[i], q = L[(i + 1) % L.length]; a += p[0] * q[1] - q[0] * p[1]; }
  if (a < 0) L.reverse();
  const convex = L.every((p, i) => { const q = L[(i + 1) % L.length], r = L[(i + 2) % L.length]; return (q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0]) >= -1e-12; });
  const polys = convex ? [L] : triangulate(L).map((t) => t.map((i) => L[i]));
  return polys.map((P) => P.map((p, i) => {
    const q = P[(i + 1) % P.length], ex = q[0] - p[0], ey = q[1] - p[1], l = Math.hypot(ex, ey) || 1;
    return (pt) => { const [u, v] = uv(pt); return (ex * (v - p[1]) - ey * (u - p[0])) / l; };
  }));
}
/** Split a triangle by an outline (its convex pieces): -> {inside: [polygons], outside: [polygons]} */
export function splitByOutline(tri, pieces) {
  let rest = [tri];
  const inside = [];
  for (const edges of pieces) {
    const next = [];
    for (const R of rest) {
      let cur = R;
      for (const f of edges) {
        const s = splitPoly(cur, f);
        if (s.out) next.push(s.out);
        cur = s.in;
        if (!cur) break;
      }
      if (cur) inside.push(cur);
    }
    rest = next;
  }
  return { inside, outside: rest };
}
/**
 * Close the T-junctions the cuts leave: a cut point lying inside another triangle's edge splits that triangle, so
 * every edge is shared point for point again (the rim finder counts an edge used once as an open border).
 */
export function weld(tris, tol = 2e-3) {
  if (!tris.some((T) => T.some((p) => p.cut))) return tris;
  // one point object per place: the same cut reached by two routes differs in the last bits, and a rounding
  // boundary between them would read as two points (an open edge)
  const cell = 4 * tol, grid = new Map(), cuts = [];
  const canon = (p) => {
    const c = p.map((v) => Math.floor(v / cell));
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      const L = grid.get(`${c[0] + dx},${c[1] + dy},${c[2] + dz}`);
      if (L) for (const q of L) if (Math.abs(q[0] - p[0]) < tol && Math.abs(q[1] - p[1]) < tol && Math.abs(q[2] - p[2]) < tol) return q;
    }
    const k = c.join(','), L = grid.get(k);
    if (L) L.push(p); else grid.set(k, [p]);
    if (p.cut) cuts.push(p);
    return p;
  };
  // host points first, so a cut that lands on one takes the host point's place
  for (const T of tris) for (const p of T) if (!p.cut) canon(p);
  tris = tris.map((T) => T.map(canon)).filter((T) => T[0] !== T[1] && T[1] !== T[2] && T[0] !== T[2]);
  const out = [];
  const onEdge = (a, b, p) => {
    const e = sub(b, a), l2 = e[0] * e[0] + e[1] * e[1] + e[2] * e[2];
    if (l2 < 1e-12) return -1;
    const w = sub(p, a), t = (w[0] * e[0] + w[1] * e[1] + w[2] * e[2]) / l2;
    if (t <= 1e-4 || t >= 1 - 1e-4) return -1;
    const d = len(sub(w, [e[0] * t, e[1] * t, e[2] * t]));
    if (d > tol || len(w) < tol || len(sub(p, b)) < tol) return -1;
    return t;
  };
  const fix = (T, depth) => {
    if (depth < 12) for (let q = 0; q < 3; q++) {
      const a = T[q], b = T[(q + 1) % 3], c = T[(q + 2) % 3];
      const lo = [Math.min(a[0], b[0]) - tol, Math.min(a[1], b[1]) - tol, Math.min(a[2], b[2]) - tol], hi = [Math.max(a[0], b[0]) + tol, Math.max(a[1], b[1]) + tol, Math.max(a[2], b[2]) + tol];
      const on = [];
      for (const p of cuts) {
        if (p[0] < lo[0] || p[0] > hi[0] || p[1] < lo[1] || p[1] > hi[1] || p[2] < lo[2] || p[2] > hi[2]) continue;
        const t = onEdge(a, b, p);
        if (t > 0) on.push([t, p]);
      }
      if (!on.length) continue;
      on.sort((x, y) => x[0] - y[0]);
      const chain = [a, ...on.map((x) => x[1]), b];
      for (let i = 0; i + 1 < chain.length; i++) fix([chain[i], chain[i + 1], c], depth + 1);
      return;
    }
    if (area3(T) > 1e-9) out.push(T);
  };
  for (const T of tris) fix(T, 0);
  return out;
}
