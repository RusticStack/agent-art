// bp_loft part builder (HS1): cross-section rings along a blueprint part's length, lofted and capped; optional
// trims (the outline drawn in its view, exact by the robust boolean). Soft section points get smooth normals
// across the section (the builder's own normals); every other edge stays a hard crease.
// The blueprint side (sections, presets, wraps, ring placement in metres) is bpsection.js.
import { Mesh } from './mesh.js';
import { add, sub, cross, len, norm, dot } from './math.js';
import { uvFace } from './faces.js';
import { triangulateShape } from '../poly2d.js';
import { robustBoolean } from '../meshbool.js';
import { shapeMesh } from './bpshapemesh.js';

const AX = { side: { u: 2, v: 1, d: 0 }, top: { u: 2, v: 0, d: 1 }, front: { u: 0, v: 1, d: 2 } };
const fin = (x) => typeof x === 'number' && Number.isFinite(x);
const area2 = (P) => { let s = 0; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; };

/**
 * bp_loft: {view:"side"|"top"|"front", rings:[[u, x0, y0, x1, y1, ..], ..] (u along the view's u axis; each ring a
 * closed section loop, x along the view's depth axis, y along its v axis; every ring the same point count),
 * soft?:[0|1 per point], fit?:[{view, points, holes?, depth}] (intersected), color, hard?}.
 */
export function bpLoft(a, ctx) {
  const view = a.view ?? 'side', ax = AX[view];
  if (!ax) throw new Error('bp_loft view must be "side", "top" or "front"');
  if (a.rings === undefined) { // a hand-written part with no rings: points (or a unit square) as one section, 8 long
    const S = Array.isArray(a.points) && a.points.length >= 3 ? a.points.map((q) => [Number(q[0]), Number(q[1])]) : [[0, 0], [1, 0], [1, 1], [0, 1]];
    a = { ...a, rings: [[0, ...S.flat()], [Number(a.length ?? 8), ...S.flat()]] };
  }
  if (!Array.isArray(a.rings) || a.rings.length < 2) throw new Error('bp_loft rings must be 2 or more [u, x0, y0, x1, y1, ..] rows');
  let R = a.rings.map((r, i) => {
    if (!Array.isArray(r) || r.length < 7 || r.length % 2 !== 1 || !r.every((x) => fin(Number(x)))) throw new Error(`bp_loft rings[${i}] must be [u, x0, y0, x1, y1, ..] (3 or more points)`);
    const L = [];
    for (let k = 1; k < r.length; k += 2) L.push([Number(r[k]), Number(r[k + 1])]);
    return { u: Number(r[0]), L };
  }).sort((p, q) => p.u - q.u);
  const n = R[0].L.length;
  if (R.some((r) => r.L.length !== n)) throw new Error('bp_loft: every ring needs the same number of points');
  let soft = Array.from({ length: n }, (_, k) => !!(Array.isArray(a.soft) && a.soft[k]));
  if (area2(R[Math.floor(R.length / 2)].L) < 0) { R = R.map((r) => ({ u: r.u, L: r.L.slice().reverse() })); soft = soft.reverse(); }
  const to3 = (u, [x, y]) => { const q = [0, 0, 0]; q[ax.u] = u; q[ax.v] = y; q[ax.d] = x; return q; };
  const tex = ctx.tex(a.color ?? a.texture ?? '#9aa0a8'), hard = a.hard !== false, m = new Mesh();
  // walls: quad (ring r, point i) .. (ring r+1, point i+1); normals per band, smooth across soft points
  const Q = [], NQ = [];
  for (let r = 0; r + 1 < R.length; r++) {
    Q.push([]); NQ.push([]);
    for (let i = 0; i < n; i++) {
      const i1 = (i + 1) % n, A = R[r], B = R[r + 1];
      const P = [to3(A.u, A.L[i]), to3(A.u, A.L[i1]), to3(B.u, B.L[i1]), to3(B.u, B.L[i])];
      const e = [A.L[i1][0] - A.L[i][0] + B.L[i1][0] - B.L[i][0], A.L[i1][1] - A.L[i][1] + B.L[i1][1] - B.L[i][1]];
      const out = to3(0, [e[1], -e[0]]); // right of the run (counter-clockwise loop) = outward
      let g = add(cross(sub(P[1], P[0]), sub(P[2], P[0])), cross(sub(P[2], P[0]), sub(P[3], P[0])));
      if (dot(g, out) < 0) g = g.map((x) => -x);
      Q[r].push(P); NQ[r].push(len(g) > 1e-12 ? norm(g) : len(out) > 1e-12 ? norm(out) : [0, 1, 0]);
    }
  }
  for (let r = 0; r < Q.length; r++) for (let i = 0; i < n; i++) {
    const i1 = (i + 1) % n, nf = NQ[r][i];
    const P = Q[r][i];
    if (len(cross(sub(P[1], P[0]), sub(P[2], P[0]))) < 1e-12 && len(cross(sub(P[2], P[0]), sub(P[3], P[0]))) < 1e-12) continue;
    if (!soft[i] && !soft[i1]) { const f = m.face(tex, P, nf, uvFace(P, nf, tex, true), nf, 1); if (hard) f.hard = true; continue; }
    const vn = (k) => (soft[k] ? norm(add(NQ[r][(k + n - 1) % n], NQ[r][k])) : nf);
    const N = [vn(i), vn(i1), vn(i1), vn(i)];
    const f = m.face(tex, P, N, uvFace(P, nf, tex, true), nf, 1);
    f.nm = 'source';
  }
  // caps
  for (const [ring, s] of [[R[0], -1], [R[R.length - 1], 1]]) {
    const key = (q) => `${q[0].toFixed(9)},${q[1].toFixed(9)}`, back = new Map();
    for (const q of ring.L) back.set(key(q), to3(ring.u, q));
    const t = triangulateShape({ outer: ring.L, holes: [] });
    if (!t.tris.length) continue;
    const pts3 = t.pts.map((q) => back.get(key(q)) ?? to3(ring.u, q));
    const nn = [0, 0, 0]; nn[ax.u] = s;
    const f = m.polygon(tex, pts3, nn, uvFace(pts3, nn, tex, true), t.tris, 1);
    if (hard) f.hard = true;
  }
  let out = m;
  for (const [i, f] of (Array.isArray(a.fit) ? a.fit : []).entries()) {
    if (!f || typeof f !== 'object') throw new Error(`bp_loft fit[${i}] must be {view, points, depth, ..}`);
    out = robustBoolean('intersect', out, shapeMesh({ ...f, color: a.color, texture: a.texture, hard: true }, ctx)).mesh;
  }
  if (out !== m) {
    const anySoft = soft.some(Boolean);
    for (const { f } of out.faces) { if (anySoft) { f.nm = 'smooth'; f.crease = 35; } else if (hard) f.hard = true; }
  }
  return out;
}
