// bp_shape part builder (W3d): a blueprint outline lofted through its profile stations (edge-wise inset loops at
// depth positions), capped, optionally tapered along its length and intersected with outlines from other views.
// The profile maths and the blueprint side live in bpshape.js (no mesh imports there: blueprint.js loads it).
import { Mesh } from './mesh.js';
import { add, sub, dot, len, norm } from './math.js';
import { uvFace } from './faces.js';
import { triangulateShape } from '../poly2d.js';
import { robustBoolean } from '../meshbool.js';
import { clipToPrism } from './prismclip.js';
import { manifoldStats } from '../csg.js';
import { offsetEdges, loopOk, taperFn, taperCurved, area2, mul, insideLoop } from './bpshape.js';
import { weightedCollapse } from './offsetweighted.js';
/** Extra points on every edge so no edge spans more than st along u (collinear: the outline is unchanged). */
function resampleU(P, st) {
  const out = [];
  for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length], n = Math.max(1, Math.ceil(Math.abs(b[0] - a[0]) / st)); for (let k = 0; k < n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]); }
  return out;
}

const fin = (x) => typeof x === 'number' && Number.isFinite(x);
/** Per-edge inset of a loop (the offsetEdges rule: top / bottom / front / back weighted by the edge normal). */
function edgeInsets(L, [top, bottom, front, back]) {
  return L.map((a, i) => {
    const b = L[(i + 1) % L.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, n = [(b[1] - a[1]) / l, -(b[0] - a[0]) / l];
    return n[1] * n[1] * (n[1] > 0 ? top : bottom) + n[0] * n[0] * (n[0] > 0 ? front : back);
  });
}
/** A loop without repeated neighbours (merged offset points). */
function uniq(L) {
  const out = [];
  for (const q of L) { const p = out[out.length - 1]; if (!p || Math.hypot(q[0] - p[0], q[1] - p[1]) > 1e-9) out.push(q); }
  while (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= 1e-9) out.pop();
  return out;
}
// ---------- builder (internal units) ----------
const AX = { side: { u: 2, v: 1, d: 0 }, top: { u: 2, v: 0, d: 1 }, front: { u: 0, v: 1, d: 2 } };
function newell(P) {
  let n = [0, 0, 0];
  for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; n = add(n, [(a[1] - b[1]) * (a[2] + b[2]), (a[2] - b[2]) * (a[0] + b[0]), (a[0] - b[0]) * (a[1] + b[1])]); }
  return n;
}
function flatFace(m, tex, P, out, hard) {
  const emit = (Q) => {
    const g = newell(Q);
    if (len(g) < 1e-9) return;
    let n = norm(g);
    if (dot(n, out) < 0) n = mul(n, -1);
    const f = m.face(tex, Q, n, uvFace(Q, n, tex, true), n, 1);
    if (hard) f.hard = true;
  };
  const n = newell(P), l = len(n);
  if (l < 1e-12) return;
  const nn = mul(n, 1 / l), c = mul(P.reduce(add, [0, 0, 0]), 1 / P.length);
  const size = Math.max(len(sub(P[0], P[2])), len(sub(P[1], P[3])), 1e-6);
  if (Math.max(...P.map((p) => Math.abs(dot(sub(p, c), nn)))) > size * 0.004) { emit([P[0], P[1], P[2]]); emit([P[0], P[2], P[3]]); } else emit(P);
}
/**
 * bp_shape: {view:"side"|"top"|"front", points:[[u,v]..], holes?, depth:[d0,d1], stations?:[[x, top, bottom,
 * front, back], ..], taper?:[s0, s1], fit?:[{view, points, holes?, depth, stations?, taper?}], color, hard?}.
 * The outline lofted through its stations (each an edge-wise inset loop at depth x), capped at both ends;
 * fit outlines intersect it (robust boolean).
 */
export function bpShape(a, ctx) {
  const m = shapeMesh(a, ctx);
  let out = m;
  const used = [];
  for (const [i, f] of (Array.isArray(a.fit) ? a.fit : []).entries()) {
    if (!f || typeof f !== 'object') throw new Error(`bp_shape fit[${i}] must be {view, points, depth, ..}`);
    // Z1 (L10): a straight outline (no profile across its depth, no taper) trims by plane clips with caps: exact and fast.
    // A shaped one, fit_method:"boolean", or a section that does not close: the robust boolean as before.
    const plain = !f.taper && (!Array.isArray(f.stations) || f.stations.every((r) => r.slice(1).every((v) => !(Number(v) > 0))));
    let fast = null;
    if (plain && a.fit_method !== 'boolean' && AX[f.view ?? 'side'] && Array.isArray(f.points) && f.points.length >= 3) {
      try { fast = clipToPrism(out, { ax: AX[f.view ?? 'side'], outer: f.points.map((q) => [Number(q[0]), Number(q[1])]), holes: (f.holes ?? []).map((h) => h.map((q) => [Number(q[0]), Number(q[1])])), depth: Array.isArray(f.depth) ? f.depth.map(Number) : null }, ctx.tex(a.color ?? a.texture ?? '#9aa0a8'), a.hard !== false); } catch { fast = null; }
      // the clip result is used only when it checks out as a closed, manifold, consistently wound solid
      if (fast) { const st = manifoldStats(fast); if (st.open || st.nonManifold || st.flipped || !fast.triangles) fast = null; }
    }
    out = fast ?? robustBoolean('intersect', out, shapeMesh({ ...f, color: a.color, texture: a.texture, hard: a.hard }, ctx)).mesh;
    used.push(fast ? 'clip' : 'boolean');
  }
  if (out !== m && a.hard !== false) for (const { f } of out.faces) f.hard = true;
  if (m.notes) out.notes = m.notes;
  if (used.length) out.trim = used; // per fit: "clip" | "boolean"
  return out;
}
export function shapeMesh(a, ctx) {
  const view = a.view ?? 'side', ax = AX[view];
  if (!ax) throw new Error('bp_shape view must be "side", "top" or "front"');
  const pt2 = (q, w) => { if (!Array.isArray(q) || q.length < 2 || !fin(Number(q[0])) || !fin(Number(q[1]))) throw new Error(`bp_shape ${w} must be [[u, v], ..]`); return [Number(q[0]), Number(q[1])]; };
  let P = (a.points ?? []).map((q) => pt2(q, 'points'));
  if (P.length < 3) throw new Error('bp_shape points must be 3 or more [u, v] (the outline in its view)');
  if (area2(P) < 0) P = P.reverse();
  let H = (a.holes ?? []).map((h) => { const Q = h.map((q) => pt2(q, 'holes')); return area2(Q) > 0 ? Q.reverse() : Q; });
  // T2 (L10): a curved taper: the outline gets points every 1/24 of its length along u, so walls and caps follow the curve
  if (taperCurved(a.taper)) { const us = P.map((q) => q[0]), st = (Math.max(...us) - Math.min(...us)) / 24; if (st > 0) { P = resampleU(P, st); H = H.map((h) => resampleU(h, st)); } }
  const depth = Array.isArray(a.depth) ? a.depth.map(Number) : [-Number(a.depth ?? 1) / 2, Number(a.depth ?? 1) / 2];
  if (!(depth[1] > depth[0])) throw new Error('bp_shape depth must be [d0, d1] with d1 > d0');
  const S = Array.isArray(a.stations) && a.stations.length >= 2 ? a.stations.map((r) => r.map(Number)).sort((p, q) => p[0] - q[0]) : [[depth[0], 0, 0, 0, 0], [depth[1], 0, 0, 0, 0]];
  const mid = (depth[0] + depth[1]) / 2, sc = taperFn(a.taper, P);
  const to3 = ([u, v], x) => { const q = [0, 0, 0]; q[ax.u] = u; q[ax.v] = v; q[ax.d] = sc ? mid + (x - mid) * sc(u) : x; return q; };
  const dir = (u2, d) => { const q = [0, 0, 0]; q[ax.u] = u2[0]; q[ax.v] = u2[1]; q[ax.d] = d; return q; };
  const notes = [];
  let merged = 0;
  // station loops (outer + holes), each edge pulled in by its inset; a station that folds is eased back
  const rings = S.map(([x, ...ins0]) => {
    let ins = ins0.map((v) => Math.max(0, v || 0)), k = 0, O, Hs;
    // K3 (L9): a station whose plain inset folds (a tight curve, a narrow outline) is offset edge by edge with
    // merging (weightedCollapse), so the chamfer keeps its size and follows the curve; easing is the last resort
    {
      const O1 = offsetEdges(P, ins), H1 = H.map((h) => offsetEdges(h, ins));
      const good = (o, hs) => loopOk(o, P) && hs.every((h, i) => loopOk(h, H[i]) && h.every((q) => insideLoop(q, o)) && o.every((q) => !insideLoop(q, h)));
      if (!good(O1, H1)) {
        const wc = (L) => { const D = weightedCollapse(L, edgeInsets(L, ins)); return L.map((q, i) => [q[0] + D[i][0], q[1] + D[i][1]]); };
        const O2 = wc(P), H2 = H.map(wc);
        if (good(uniq(O2), H2.map(uniq))) { merged += O2.length - uniq(O2).length; return { x, loops: [O2, ...H2] }; }
      }
    }
    for (; k < 6; k++) {
      O = offsetEdges(P, ins); Hs = H.map((h) => offsetEdges(h, ins));
      if (loopOk(O, P) && Hs.every((h, i) => loopOk(h, H[i]) && h.every((q) => insideLoop(q, O)) && O.every((q) => !insideLoop(q, h)))) break;
      ins = ins.map((v) => v * 0.5);
    }
    if (k === 6) { O = P; Hs = H; ins = [0, 0, 0, 0]; }
    if (k > 0) notes.push(`station at ${+x.toFixed(4)}: insets eased to ${Math.round(100 * 0.5 ** Math.min(k, 6))}% (the outline is too narrow there)`);
    return { x, loops: [O, ...Hs] };
  });
  const tex = ctx.tex(a.color ?? a.texture ?? '#9aa0a8'), hard = a.hard !== false, m = new Mesh();
  // walls between stations
  for (let li = 0; li < 1 + H.length; li++) {
    const L0 = li === 0 ? P : H[li - 1], N = L0.length;
    for (let r = 0; r + 1 < rings.length; r++) for (let i = 0; i < N; i++) {
      const i1 = (i + 1) % N, A = rings[r].loops[li], B = rings[r + 1].loops[li];
      const Q = [to3(A[i], rings[r].x), to3(A[i1], rings[r].x), to3(B[i1], rings[r + 1].x), to3(B[i], rings[r + 1].x)];
      const e = [L0[i1][0] - L0[i][0], L0[i1][1] - L0[i][1]];
      flatFace(m, tex, Q, dir([e[1], -e[0]], 0), hard);
    }
  }
  // caps at both ends (planar: a taper is linear in u)
  for (const [ring, s] of [[rings[0], -1], [rings[rings.length - 1], 1]]) {
    const [O, ...Hs] = ring.loops.map(uniq);
    const key = (q) => `${q[0].toFixed(9)},${q[1].toFixed(9)}`, back = new Map();
    for (const L of ring.loops) for (const q of L) back.set(key(q), to3(q, ring.x));
    const r = triangulateShape({ outer: O, holes: Hs });
    const pts3 = r.pts.map((q) => back.get(key(q)) ?? to3(q, ring.x));
    let n = norm(newell(O.map((q) => to3(q, ring.x))));
    if (n[ax.d] * s < 0) n = mul(n, -1);
    if (!r.tris.length) continue;
    const f = m.polygon(tex, pts3, n, uvFace(pts3, n, tex, true), r.tris, 1);
    if (hard) f.hard = true;
  }
  if (merged) notes.push(`profile followed the curve: ${merged} inset point${merged > 1 ? 's' : ''} met where the outline is tighter than the inset`);
  if (notes.length) m.notes = notes.slice(0, 3);
  return m;
}

