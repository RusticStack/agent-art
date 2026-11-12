// Geometry helpers of the curved architecture parts (E2): closed solids from stacked plan loops,
// vertical sweeps along plan paths (sections stay upright on slopes), a 2D profile swept along a plan
// curve (stairs), boxes, frusta, extruded side profiles, walk rectangles, segment counts per class.
// Everything is in internal units (32 per metre in both styles). Every solid here is closed and wound
// outward: faces are oriented by an explicit outward direction, never by luck.
import { UPM } from './units.js'; // first: a leaf, ready before the import cycle through loft2 -> registry (X5)
export { UPM };
import { triangulate, triangulateShape, area2, pointInPoly } from '../poly2d.js';
import { add, sub, mul, dot, cross, len, norm, spineCurve, rmFrames } from '../model/frames.js';
import { loftCore } from '../model/loft2.js';
import { curClass } from '../model/style.js';
import { offsetPoly, maxOffset, bevelFmt } from '../model/bevel.js';
import { expandPath2D } from '../path2d.js';

export const Y = [0, 1, 0];
const D2R = Math.PI / 180;
const UV0 = (n) => Array.from({ length: n }, () => [0, 0]);
export const r3 = (v) => Math.round(v * 1000) / 1000;
/** Metres of an internal length, rounded for replies. */
export const m3 = (v) => r3(v / UPM);

// ---------- numbers ----------
export function num(v, d, name, { min = -Infinity, max = Infinity, gt } = {}) {
  if (v === undefined || v === null) return d;
  const x = Number(v);
  if (typeof v === 'boolean' || !Number.isFinite(x)) throw new Error(`${name} must be a number (got ${JSON.stringify(v)})`);
  if (gt !== undefined && !(x > gt)) throw new Error(`${name} must be > ${gt} (got ${x})`);
  if (x < min || x > max) throw new Error(`${name} must be ${min}..${max} (got ${x})`);
  return x;
}
/** A length option: like num, with the bounds and the value in the model's unit (metres in smooth). */
export function numL(v, d, name, { min = -Infinity, max = Infinity, gt } = {}) {
  if (v === undefined || v === null) return d;
  const x = Number(v);
  if (typeof v === 'boolean' || !Number.isFinite(x)) throw new Error(`${name} must be a length (got ${JSON.stringify(v)})`);
  if (gt !== undefined && !(x > gt)) throw new Error(`${name} must be more than ${bevelFmt(gt)} (got ${bevelFmt(x)})`);
  if (x < min) throw new Error(`${name} must be at least ${bevelFmt(min)} (got ${bevelFmt(x)})`);
  if (x > max) throw new Error(`${name} must be at most ${bevelFmt(max)} (got ${bevelFmt(x)})`);
  return x;
}
export function count(v, d, lo, hi, name) {
  if (v === undefined || v === null) return d;
  const x = Math.round(Number(v));
  if (!(x >= lo && x <= hi)) throw new Error(`${name} must be a whole number ${lo}..${hi} (got ${JSON.stringify(v)})`);
  return x;
}
export function oneOf(v, d, list, name) {
  if (v === undefined || v === null) return d;
  if (!list.includes(v)) throw new Error(`${name} must be ${list.map((x) => JSON.stringify(x)).join(' | ')} (got ${JSON.stringify(v)})`);
  return v;
}

// ---------- segment counts from the asset class ----------
// Chord error per class (metres): a structure-sized ring gets 8-10 degree steps, a prop finer ones.
const TOL_M = { fp_weapon: 0.002, hero_prop: 0.004, prop: 0.012, character: 0.006, vehicle_small: 0.02, vehicle_large: 0.05, structure: 0.04, interior: 0.02 };
export function tolerance() { return (TOL_M[curClass()] ?? 0.012) * UPM; }
/**
 * Segments of an arc of radius R (units) over sweep (rad): chord error <= the class tolerance, steps
 * between 3 and 15 degrees. full = segments for a whole circle (the part's segments option) overrides.
 */
export function arcSegs(R, sweep, full) {
  if (full) return Math.max(2, Math.round((full * sweep) / (2 * Math.PI)));
  const t = tolerance(), ratio = R > 0 ? Math.min(1, t / R) : 1;
  const step = Math.max(3 * D2R, Math.min(15 * D2R, 2 * Math.acos(1 - ratio)));
  return Math.max(2, Math.min(256, Math.ceil(sweep / step - 1e-9)));
}

// ---------- plan (x, z) curves ----------
/** Arc option: a sweep in degrees centred on +z, or [from, to] (0 = +x, 90 = +z). -> [a0, a1] degrees. */
export function arcOf(v, name = 'arc') {
  if (v === undefined || v === null) return [0, 360];
  if (typeof v === 'number' || (typeof v === 'string' && Number.isFinite(Number(v)))) {
    const s = Number(v);
    if (!(s > 0 && s <= 360)) throw new Error(`${name} must be a sweep 0..360 degrees (centred on +z) or [from, to] (0 = +x, 90 = +z); got ${JSON.stringify(v)}`);
    return s >= 360 ? [0, 360] : [90 - s / 2, 90 + s / 2];
  }
  if (Array.isArray(v) && v.length === 2 && v.every((x) => Number.isFinite(Number(x)))) {
    const a0 = Number(v[0]);
    let a1 = Number(v[1]);
    while (a1 <= a0) a1 += 360;
    if (a1 - a0 > 360) throw new Error(`${name} [from, to] spans more than 360 degrees`);
    return [a0, a1];
  }
  throw new Error(`${name} must be a sweep in degrees (centred on +z) or [from, to] (0 = +x, 90 = +z); got ${JSON.stringify(v)}`);
}
export const fullArc = (A) => A[1] - A[0] >= 360 - 1e-9;
/** Points on a circle arc in plan: [x, z]. closed full circle: n points; open arc: n + 1. */
export function arcPts(R, A, n, c = [0, 0]) {
  const full = fullArc(A), out = [];
  for (let k = 0; k < (full ? n : n + 1); k++) { const a = (A[0] + ((A[1] - A[0]) * k) / n) * D2R; out.push([c[0] + R * Math.cos(a), c[1] + R * Math.sin(a)]); }
  return out;
}
/** Angle of a plan point about the origin, degrees 0..360 (0 = +x, 90 = +z). */
export const angleOf = (x, z) => { const a = Math.atan2(z, x) / D2R; return a < 0 ? a + 360 : a; };
export const inGap = (deg, gaps) => gaps.some(([g0, g1]) => { let d = deg; while (d < g0) d += 360; while (d >= g0 + 360) d -= 360; return d <= g1; });
/** gaps option: [[from, to], ..] degrees about the part origin. */
export function gapsOf(v, name = 'gaps') {
  if (v === undefined || v === null) return [];
  const list = Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === 'number') ? [v] : v;
  if (!Array.isArray(list) || list.some((g) => !Array.isArray(g) || g.length !== 2 || g.some((x) => !Number.isFinite(Number(x))))) throw new Error(`${name} must be [[from, to], ..] in degrees about the part origin (0 = +x, 90 = +z), e.g. [[80, 100]] leaves an opening facing +z`);
  return list.map(([a, b]) => { const a0 = Number(a); let a1 = Number(b); while (a1 < a0) a1 += 360; return [a0, a1]; });
}

/** A 3D path option ([[x,y,z],..] or plan [[x,z],..]) -> evenly resampled points along a smooth (or linear) curve. */
export function pathPts(spec, name, { closed = false, curve = 'catmull', segments } = {}) {
  if (!Array.isArray(spec) || spec.length < 2) throw new Error(`${name} must be [[x,y,z], ..] with 2+ points (plan [[x,z], ..] also works: y = 0)`);
  const P = spec.map((p, i) => {
    if (!Array.isArray(p) || (p.length !== 2 && p.length !== 3) || p.some((x) => !Number.isFinite(Number(x)))) throw new Error(`${name}[${i}] must be [x, y, z] (or [x, z]) numbers (got ${JSON.stringify(p)})`);
    return p.length === 2 ? [Number(p[0]), 0, Number(p[1])] : p.map(Number);
  });
  if (curve === 'linear' || P.length === 2) {
    if (segments !== undefined) throw new Error(`segments sets the count along a curve (r + arc, or a path of 3+ points with curve:"catmull"); this ${name} is straight lines, so it has nothing to divide. Fix: drop segments`);
    const out = P.slice();
    if (closed && out.length > 2 && len(sub(out[0], out[out.length - 1])) < 1e-6) out.pop();
    return { pts: out, closed: closed && out.length > 2, linear: true };
  }
  const C = spineCurve({ points: P, closed }, name);
  // turning angle in plan + length -> segment count from the class tolerance
  const K = 200;
  let turn = 0, prev = null;
  for (let k = 0; k <= K; k++) { const T = C.at(k / K).T, h = norm([T[0], 0, T[2]], [0, 0, 0]); if (prev && len(h) > 0.5) turn += Math.acos(Math.max(-1, Math.min(1, dot(prev, h)))); if (len(h) > 0.5) prev = h; }
  const spans = C.knots.length - 1;
  const n = segments !== undefined ? Math.max(2, Math.min(512, Math.round(Number(segments) * Math.max(turn, 1e-3) / (2 * Math.PI)) || 2)) : Math.max(spans * 2, turn > 1e-3 ? arcSegs(C.length / turn, turn) : 1, Math.ceil(C.length / (4 * UPM)));
  const out = [];
  for (let k = 0; k < (C.closed ? n : n + 1); k++) out.push(C.at(k / n).p);
  return { pts: out, closed: C.closed, linear: false };
}
/** Horizontal (plan) length of a polyline. */
export function planLength(pts, closed) { let L = 0; for (let i = 0; i < pts.length - (closed ? 0 : 1); i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; L += Math.hypot(b[0] - a[0], b[2] - a[2]); } return L; }
/** 3D length of a polyline. */
export function pathLength(pts, closed) { let L = 0; for (let i = 0; i < pts.length - (closed ? 0 : 1); i++) L += len(sub(pts[(i + 1) % pts.length], pts[i])); return L; }
/** Point and horizontal tangent at arc length s along a polyline (3D length). */
export function pointAt(pts, closed, s) {
  const n = pts.length, segs = closed ? n : n - 1;
  let acc = 0;
  for (let i = 0; i < segs; i++) {
    const a = pts[i], b = pts[(i + 1) % n], l = len(sub(b, a));
    if (s <= acc + l + 1e-9 || i === segs - 1) { const f = l > 1e-12 ? Math.max(0, Math.min(1, (s - acc) / l)) : 0; return { p: add(a, mul(sub(b, a), f)), T: norm(sub(b, a)) }; }
    acc += l;
  }
  return { p: pts[n - 1].slice(), T: norm(sub(pts[n - 1], pts[n - 2])) };
}
/** Sub-polyline between arc lengths s0 and s1 (both included as points). */
export function subPath(pts, closed, s0, s1) {
  const n = pts.length, segs = closed ? n : n - 1, out = [pointAt(pts, closed, s0).p];
  let acc = 0;
  for (let i = 0; i < segs; i++) { acc += len(sub(pts[(i + 1) % n], pts[i])); if (acc > s0 + 1e-6 && acc < s1 - 1e-6) out.push(pts[(i + 1) % n].slice()); }
  out.push(pointAt(pts, closed, s1).p);
  return out;
}

// ---------- plan outlines (platforms, towers) ----------
/** Ensure a 2D loop is CCW (area > 0) or CW. */
export const ccw = (L) => (area2(L) < 0 ? L.slice().reverse() : L);
export const cw = (L) => (area2(L) > 0 ? L.slice().reverse() : L);
/** Ellipse loop (CCW) with semi-axes a (x), b (z). */
export function ellipsePts(a, b, full) { const R = Math.max(a, b), n = arcSegs(R, 2 * Math.PI, full); const out = []; for (let k = 0; k < n; k++) { const t = (2 * Math.PI * k) / n; out.push([a * Math.cos(t), b * Math.sin(t)]); } return out; }
/** Rounded rectangle loop (CCW) through the path2d grammar. */
export function roundRectPts(w, d, r, full) {
  const rr = Math.max(0, Math.min(r, w / 2 - 1e-3, d / 2 - 1e-3));
  const pts = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]];
  if (rr <= 1e-6) return pts;
  const n = Math.max(2, arcSegs(rr, Math.PI / 2, full ? Math.max(8, full) : undefined));
  const out = [];
  for (const [cx, cz, a0] of [[w / 2 - rr, -d / 2 + rr, -90], [w / 2 - rr, d / 2 - rr, 0], [-w / 2 + rr, d / 2 - rr, 90], [-w / 2 + rr, -d / 2 + rr, 180]]) for (let k = 0; k <= n; k++) { const a = (a0 + (90 * k) / n) * D2R; out.push([cx + rr * Math.cos(a), cz + rr * Math.sin(a)]); }
  return out;
}
/** A custom outline in plan (P1.3 rounded 2D input: [x, z, r?]) -> CCW loop. */
export function customLoop(points, a, name) {
  const ex = expandPath2D(points, a, { closed: true, name, arcSegments: (R, sweep) => arcSegs(R, sweep, a.segments) });
  let P = ex.plain ? points.map((p, i) => { if (!Array.isArray(p) || p.length < 2 || !Number.isFinite(Number(p[0])) || !Number.isFinite(Number(p[1]))) throw new Error(`${name}[${i}] must be [x, z] or [x, z, r]`); return [Number(p[0]), Number(p[1])]; }) : ex.pts.map((p) => [p[0], p[1]]);
  if (P.length > 3 && Math.hypot(P[0][0] - P[P.length - 1][0], P[0][1] - P[P.length - 1][1]) < 1e-6) P = P.slice(0, -1);
  if (P.length < 3) throw new Error(`${name} needs 3+ points [[x, z], ..] (plan, metres in smooth)`);
  if (Math.abs(area2(P)) < 1e-6) throw new Error(`${name} encloses no area (points on a line?)`);
  return { loop: ccw(P), notes: ex.notes || [] };
}
/** Inward offset of a region (outer CCW, holes CW): the outer loop shrinks, the holes grow. */
export function offsetLoops(loops, o) {
  return loops.map((L, k) => (k === 0 ? offsetPoly(L, o) : offsetPoly(L.slice().reverse(), -o).reverse()));
}
/** Largest safe inward offset of a region (before an edge flips or a hole meets the outer loop). */
export function maxInset(loops) {
  let best = maxOffset(loops[0]);
  for (const h of loops.slice(1)) {
    let dmin = Infinity;
    for (const p of loops[0]) for (const q of h) dmin = Math.min(dmin, Math.hypot(p[0] - q[0], p[1] - q[1]));
    best = Math.min(best, dmin / 2);
  }
  return Number.isFinite(best) ? best : 0;
}
/** Is the plan point inside the region (inside the outer loop, outside every hole)? */
export const inRegion = (loops, x, z) => pointInPoly(loops[0], x, z) && !loops.slice(1).some((h) => pointInPoly(h, x, z));
export function bbox2(L) { let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity; for (const p of L) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); } return { x0, x1, z0, z1, w: x1 - x0, d: z1 - z0 }; }
export function centroid2(L) { let a = 0, cx = 0, cz = 0; for (let j = 0; j < L.length; j++) { const p = L[j], q = L[(j + 1) % L.length], c = p[0] * q[1] - q[0] * p[1]; a += c; cx += (p[0] + q[0]) * c; cz += (p[1] + q[1]) * c; } return Math.abs(a) > 1e-9 ? [cx / (3 * a), cz / (3 * a)] : [0, 0]; }

/**
 * Vertex normals that face away from their own triangle (a shading normal averaged across a sharp tip)
 * take the triangle's normal. Faces keep their own vertices, so nothing else moves. GPU members too.
 * notes (option notes) join the reply notes.
 */
export function finish(m, notes = []) {
  if (notes.length) m.notes = [...new Set([...(m.notes || []), ...notes])];
  const fix = (mesh) => {
    for (const g of mesh.groups.values()) {
      for (let i = 0; i < g.idx.length; i += 3) {
        const a = g.idx[i], b = g.idx[i + 1], c = g.idx[i + 2], P = (j) => [g.pos[j * 3], g.pos[j * 3 + 1], g.pos[j * 3 + 2]];
        const n = cross(sub(P(b), P(a)), sub(P(c), P(a)));
        if (len(n) < 1e-12) continue;
        const u = norm(n);
        for (const j of [a, b, c]) if (dot([g.nrm[j * 3], g.nrm[j * 3 + 1], g.nrm[j * 3 + 2]], u) <= 1e-6) { g.nrm[j * 3] = u[0]; g.nrm[j * 3 + 1] = u[1]; g.nrm[j * 3 + 2] = u[2]; }
      }
    }
  };
  fix(m);
  for (const it of m.gpu || []) fix(it.mesh);
  return m;
}

// ---------- closed solids ----------
const orientN = (P, nom) => {
  let c = [0, 0, 0];
  for (let i = 1; i < P.length - 1; i++) c = add(c, cross(sub(P[i], P[0]), sub(P[i + 1], P[0])));
  if (len(c) < 1e-12) return null;
  return dot(c, nom) < 0 ? mul(norm(c), -1) : norm(c);
};
/** One planar-ish face oriented along the outward direction nom (world-tiled UVs, mode 1). */
export function faceOut(m, tex, P, nom) {
  const n = orientN(P, nom);
  if (!n) return null;
  return m.face(tex, P, n, UV0(P.length), n, 1);
}
/**
 * Closed solid from stacked plan loops, top layer first: layers [{y, loops:[outer CCW, holes CW..], tex}]
 * (tex = the band from this layer down to the next), every layer with the same loop point counts. The
 * top layer is capped facing up, the last one facing down. Band faces are oriented from the profile:
 * walking down the stack, a band moving outward faces up (a ledge), inward faces down (an overhang).
 */
export function layeredSolid(m, layers, { top, bottom }) {
  const P3 = (p, y) => [p[0], y, p[1]];
  for (let li = 0; li < layers.length - 1; li++) {
    const A = layers[li], B = layers[li + 1];
    A.loops.forEach((la, k) => {
      const lb = B.loops[k], n = la.length;
      for (let j = 0; j < n; j++) {
        const j1 = (j + 1) % n, a0 = la[j], a1 = la[j1], b0 = lb[j], b1 = lb[j1];
        const ex = a1[0] - a0[0], ez = a1[1] - a0[1], el = Math.hypot(ex, ez) || 1, ox = ez / el, oz = -ex / el;
        const dr = ((b0[0] + b1[0] - a0[0] - a1[0]) / 2) * ox + ((b0[1] + b1[1] - a0[1] - a1[1]) / 2) * oz, dy = B.y - A.y;
        const nom = [ox * -dy, dr, oz * -dy];
        if (len(nom) < 1e-9) continue;
        faceOut(m, A.tex, [P3(a0, A.y), P3(a1, A.y), P3(b1, B.y), P3(b0, B.y)], nom);
      }
    });
  }
  const cap = (L, tex, up) => {
    const { pts, tris } = triangulateShape({ outer: L.loops[0], holes: L.loops.slice(1) });
    if (tris.length) m.polygon(tex, pts.map((p) => P3(p, L.y)), up ? [0, 1, 0] : [0, -1, 0], UV0(pts.length), tris, 1);
  };
  cap(layers[0], top, true);
  cap(layers[layers.length - 1], bottom, false);
  return m;
}

/**
 * Vertical sweep: a section [[x (right), y (up)], ..] (CCW) carried along a path that stays upright
 * (sections are sheared on slopes, never tilted: decks stay level across, walls stay plumb). ring2d(i)
 * may vary along the path (same point count). Sharp plan corners are mitred. caps: flat | round | open.
 * soft: an open sweep's flat ends get a 45 degree chamfer of that width (the end section shrinks by it
 * over the last soft of the path), so the cap rim is not a razor edge.
 * -> {mesh (closed when caps are not open), notes}
 */
export function vsweep(m, tex, pts0, ring0, { closed = false, caps = 'flat', cap, capLen, crease = 40, capPlan = true, soft = 0 } = {}) {
  let pts = pts0, ring2d = ring0;
  if (soft > 0 && !closed && caps === 'flat' && pts0.length >= 2) {
    // at most 12 % of the section's smaller side: the chamfer stays a narrow strip (a bevel, not a facet)
    const R0 = ring0(0), xs = R0.map((p) => p[0]), ys = R0.map((p) => p[1]), thin = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    const L = pathLength(pts0, false), e = Math.min(soft, L / 4, 0.12 * thin);
    if (e > 1e-6) {
      // stations at e from both ends (full section); the end stations take the section shrunk by e
      const a = pointAt(pts0, false, e).p, b = pointAt(pts0, false, L - e).p;
      const cum = [0];
      for (let i = 1; i < pts0.length; i++) cum.push(cum[i - 1] + len(sub(pts0[i], pts0[i - 1])));
      const mid = pts0.map((p, i) => ({ p, i })).filter(({ i }) => cum[i] > e + 1e-6 && cum[i] < L - e - 1e-6);
      const src = [0, null, ...mid.map((x) => x.i), null, pts0.length - 1];
      pts = [pts0[0], a, ...mid.map((x) => x.p), b, pts0[pts0.length - 1]];
      const near = (k) => (src[k] !== null ? src[k] : k === 1 ? 0 : pts0.length - 1);
      ring2d = (k) => {
        const r = ring0(near(k)), R = area2(r) < 0 ? r.slice().reverse() : r;
        if (k !== 0 && k !== pts.length - 1) return R;
        const s = offsetPoly(R, Math.min(e, 0.45 * maxOffset(R)));
        return area2(r) < 0 ? s.slice().reverse() : s;
      };
    }
  }
  const n = pts.length;
  if (n < 2) throw new Error('a path needs 2+ points');
  const hT = (a, b) => norm([b[0] - a[0], 0, b[2] - a[2]], [0, 0, 1]);
  const F = [], mitre = [];
  for (let i = 0; i < n; i++) {
    const a = closed ? pts[(i - 1 + n) % n] : pts[Math.max(0, i - 1)], b = closed ? pts[(i + 1) % n] : pts[Math.min(n - 1, i + 1)];
    const T = norm(sub(b, a));
    let S = cross(Y, T);
    S = len(S) > 1e-9 ? norm(S) : [1, 0, 0];
    F.push({ p: pts[i], T, N: Y, S });
    // mitre: the lateral stretch at a plan corner (1 / cos of half the turn)
    const hasIn = closed || i > 0, hasOut = closed || i < n - 1;
    if (hasIn && hasOut) {
      const tin = hT(closed ? pts[(i - 1 + n) % n] : pts[i - 1], pts[i]), tout = hT(pts[i], closed ? pts[(i + 1) % n] : pts[i + 1]);
      const c = Math.max(-1, Math.min(1, dot(tin, tout)));
      mitre.push(c < 0.9998 ? { dir: S, k: 1 / Math.max(0.3, Math.cos(Math.acos(c) / 2)) } : null);
    } else mitre.push(null);
  }
  const arc = [0];
  for (let i = 1; i < n; i++) arc.push(arc[i - 1] + len(sub(pts[i], pts[i - 1])));
  const R0 = ring2d(0), M = R0.length;
  const rings = pts.map((_, i) => { const r = i === 0 ? R0 : ring2d(i); return area2(r) < 0 ? r.slice().reverse() : r; });
  const cl = capLen ?? { start: 0, end: 0 };
  const lm = loftCore({ F, M, closed, arc, ring2d: (i) => rings[i], secOf: () => 0, caps: closed ? { start: 'open', end: 'open' } : { start: caps, end: caps }, capLen: cl, capPlan, mitre, side: tex, cap: cap ?? tex, crease, sOf: (i) => i / Math.max(1, n - 1) });
  m.add(lm);
  return { notes: lm.notes || [] };
}

/** Oriented box between points a and b: w across (horizontal-ish), h along up. */
export function beamBox(m, tex, a, b, w, h, up = Y) {
  const T = norm(sub(b, a));
  let U = sub(up, mul(T, dot(up, T)));
  U = len(U) > 1e-6 ? norm(U) : norm(cross(T, [1, 0, 0]), [0, 0, 1]);
  const S = norm(cross(U, T));
  const C = [];
  for (const e of [a, b]) for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) C.push(add(e, add(mul(S, (sx * w) / 2), mul(U, (sy * h) / 2))));
  // C: 0-3 ring at a, 4-7 ring at b
  return hexa(m, tex, C);
}
/** Hexahedron from 8 corners (0-3 one ring, 4-7 the other, same order). */
export function hexa(m, tex, C) {
  const cen = mul(C.reduce((s, p) => add(s, p), [0, 0, 0]), 1 / 8);
  for (const q of [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]) {
    const P = q.map((i) => C[i]), fc = mul(P.reduce((s, p) => add(s, p), [0, 0, 0]), 1 / 4);
    faceOut(m, tex, P, sub(fc, cen));
  }
  return m;
}
/** Closed frustum from a (radius r0) to b (radius r1), sides segments; r1 = 0 = cone. Smooth sides. */
export function frustum(m, tex, a, b, r0, r1, sides, capTex = tex) {
  const T = norm(sub(b, a)), U = norm(cross(T, Math.abs(T[1]) > 0.9 ? [1, 0, 0] : Y)), V = cross(T, U);
  const ring = (c, r) => Array.from({ length: sides }, (_, k) => { const t = (2 * Math.PI * k) / sides; return add(c, add(mul(U, r * Math.cos(t)), mul(V, r * Math.sin(t)))); });
  const A = ring(a, r0), B = ring(b, r1), L = len(sub(b, a)), slope = (r0 - r1) / (L || 1);
  for (let k = 0; k < sides; k++) {
    const k1 = (k + 1) % sides;
    const P = [A[k], A[k1], B[k1], B[k]];
    const rad = (j) => { const t = (2 * Math.PI * j) / sides; return norm(add(add(mul(U, Math.cos(t)), mul(V, Math.sin(t))), mul(T, slope))); };
    const nom = rad(k + 0.5);
    const N = [rad(k), rad(k1), rad(k1), rad(k)];
    let c = [0, 0, 0];
    for (let i = 1; i < 3; i++) c = add(c, cross(sub(P[i], P[0]), sub(P[i + 1], P[0])));
    if (len(c) < 1e-12) continue;
    m.face(tex, P, N, UV0(4), nom, 1);
  }
  const fan = (R, n) => { if (r0 <= 1e-9 && R === A) return; if (r1 <= 1e-9 && R === B) return; const tris = []; for (let k = 1; k < sides - 1; k++) tris.push([0, k, k + 1]); m.polygon(capTex, R, n, UV0(sides), tris, 1); };
  fan(A, mul(T, -1));
  fan(B, T);
  return m;
}
/**
 * One closed solid of revolution about the axis a -> b: prof [[r, t, tex?], ..] from the a end (t = 0) to
 * the b end (t = 1), r >= 0; each band takes the texture of its lower row (default tex). Ends with r > 0
 * are capped. Stacked frusta that share a rim would be non-manifold; this is one surface.
 */
export function lathe(m, tex, a, b, prof, sides) {
  const T = norm(sub(b, a)), U = norm(cross(T, Math.abs(T[1]) > 0.9 ? [1, 0, 0] : Y)), V = cross(T, U), L = len(sub(b, a));
  const dir = (k) => { const t = (2 * Math.PI * k) / sides; return add(mul(U, Math.cos(t)), mul(V, Math.sin(t))); };
  const ring = (r, t) => { const c = add(a, mul(T, t * L)); return Array.from({ length: sides }, (_, k) => add(c, mul(dir(k), r))); };
  const R = prof.map(([r, t]) => ring(r, t));
  for (let i = 0; i < prof.length - 1; i++) {
    const [r0, t0] = prof[i], [r1, t1] = prof[i + 1], tx = prof[i][2] ?? tex;
    const dr = r1 - r0, dt = (t1 - t0) * L;
    if (Math.abs(dr) < 1e-9 && Math.abs(dt) < 1e-9) continue;
    // outward normal of the band in (radial, axial): (dt, -dr) for a profile walking up the axis
    const nrm = (k) => norm(add(mul(dir(k), dt), mul(T, -dr)));
    const smooth = Math.abs(dt) > 1e-9 && Math.abs(dr / dt) < 3; // near-horizontal bands (shoulders) stay flat
    for (let k = 0; k < sides; k++) {
      const k1 = (k + 1) % sides, P = [R[i][k], R[i][k1], R[i + 1][k1], R[i + 1][k]];
      const nom = nrm(k + 0.5);
      if (r0 < 1e-9 && r1 < 1e-9) continue;
      m.face(tx, P, smooth ? [nrm(k), nrm(k1), nrm(k1), nrm(k)] : nom, UV0(4), nom, 1);
    }
  }
  const fan = (i, n, tx) => { if (prof[i][0] < 1e-9) return; const tris = []; for (let k = 1; k < sides - 1; k++) tris.push([0, k, k + 1]); m.polygon(tx, R[i], n, UV0(sides), tris, 1); };
  fan(0, mul(T, -1), prof[0][2] ?? tex);
  fan(prof.length - 1, T, prof[prof.length - 2]?.[2] ?? tex);
  return m;
}
/**
 * A side profile [[u, y], ..] (closed, any winding) extruded th across: the plane through O spanned by U
 * (horizontal) and world up, thickness along W. Ribs, fins, keels. ch > 0 chamfers the two flat faces'
 * rims by ch (45 degrees), so the blade has no razor edge. taper(p) scales the thickness at profile point p
 * (a member that thins toward its tip).
 */
export function prism2d(m, tex, prof0, O, U, W, th, ch = 0, taper = null) {
  const prof = area2(prof0) < 0 ? prof0.slice().reverse() : prof0;
  // a thin or folded profile takes a smaller chamfer (half its safe inset), never an inverted rim
  const c = ch > 0 ? Math.max(0, Math.min(ch, th * 0.4, maxOffset(prof) * 0.5)) : 0;
  const ins = c > 0 ? offsetPoly(prof, c) : prof;
  const at = (p, w) => add(O, add(add(mul(U, p[0]), mul(Y, p[1])), mul(W, taper ? w * taper(p) : w)));
  const tris = triangulate(prof);
  // the profile plane's own normal: U x Y; front face along +W when W agrees with it
  const pn = cross(U, Y), sgn = dot(pn, W) >= 0 ? 1 : -1;
  m.polygon(tex, ins.map((p) => at(p, th / 2)), mul(W, 1), UV0(ins.length), sgn > 0 ? tris : tris.map(([a, b, cc]) => [a, cc, b]), 1);
  m.polygon(tex, ins.map((p) => at(p, -th / 2)), mul(W, -1), UV0(ins.length), tris, 1);
  const h = th / 2 - c;
  for (let j = 0; j < prof.length; j++) {
    const j1 = (j + 1) % prof.length, a = prof[j], b = prof[j1], du = b[0] - a[0], dy = b[1] - a[1];
    const out = norm(add(mul(U, dy), mul(Y, -du)));
    faceOut(m, tex, [at(a, h), at(b, h), at(b, -h), at(a, -h)], out);
    if (c > 0) {
      faceOut(m, tex, [at(ins[j], th / 2), at(ins[j1], th / 2), at(b, h), at(a, h)], add(out, W));
      faceOut(m, tex, [at(a, -h), at(b, -h), at(ins[j1], -th / 2), at(ins[j], -th / 2)], add(out, mul(W, -1)));
    }
  }
  return m;
}
/**
 * A side profile between two chains over s (plan arc length): top and bot, both [[s, y], ..] in
 * increasing s (vertical runs allowed), starting at the same point and ending at the same s (top above
 * bot there). Swept across width w along the plan curve plan(s) -> {p:[x, z], t:[tx, tz]}: stairs. The
 * sides are cut into one piece per s interval, so a curved plan never makes a long sliver face. texOf(kind)
 * picks the texture: "side", "top" (faces up), "riser", "under".
 */
export function chainsAlong(m, texOf, top0, bot0, plan, w) {
  const E = 1e-6;
  // both chains get a vertex at every s of the other (no T-junctions between sides and tops)
  const xs = [...top0, ...bot0].map((p) => p[0]).sort((a, b) => a - b).filter((x, i, A) => i === 0 || x - A[i - 1] > E);
  const refine = (C) => {
    const out = [];
    for (let i = 0; i < C.length; i++) {
      out.push(C[i]);
      if (i + 1 < C.length && C[i + 1][0] - C[i][0] > E) for (const x of xs) if (x > C[i][0] + E && x < C[i + 1][0] - E) out.push([x, C[i][1] + ((C[i + 1][1] - C[i][1]) * (x - C[i][0])) / (C[i + 1][0] - C[i][0])]);
    }
    return out.filter((p, i) => i === 0 || Math.hypot(p[0] - out[i - 1][0], p[1] - out[i - 1][1]) > E);
  };
  const top = refine(top0), bot = refine(bot0);
  const lim = (C, s, dir) => {
    if (dir < 0) { for (let i = C.length - 1; i >= 0; i--) if (Math.abs(C[i][0] - s) < E) { let j = i; while (j > 0 && Math.abs(C[j - 1][0] - s) < E) j--; return C[j][1]; } }
    else for (let i = 0; i < C.length; i++) if (Math.abs(C[i][0] - s) < E) { let j = i; while (j + 1 < C.length && Math.abs(C[j + 1][0] - s) < E) j++; return C[j][1]; }
    return null;
  };
  const at = (s) => [...top, ...bot].filter((p) => Math.abs(p[0] - s) < E).map((p) => p[1]);
  const V = (s, y, side) => { const f = plan(s), r = [f.t[1], -f.t[0]]; return [f.p[0] + (side * w * r[0]) / 2, y, f.p[1] + (side * w * r[1]) / 2]; };
  // sides
  for (let i = 0; i + 1 < xs.length; i++) {
    const sA = xs[i], sB = xs[i + 1];
    const bl = lim(bot, sA, 1), br = lim(bot, sB, -1), tr = lim(top, sB, -1), tl = lim(top, sA, 1);
    const right = [...new Set(at(sB))].filter((y) => y > br + E && y < tr - E).sort((a, b) => a - b);
    const left = [...new Set(at(sA))].filter((y) => y > bl + E && y < tl - E).sort((a, b) => b - a);
    const poly = [[sA, bl], [sB, br], ...right.map((y) => [sB, y]), [sB, tr], [sA, tl], ...left.map((y) => [sA, y])].filter((p, k, A) => Math.hypot(p[0] - A[(k + A.length - 1) % A.length][0], p[1] - A[(k + A.length - 1) % A.length][1]) > E);
    if (poly.length < 3) continue;
    const tri = triangulate(area2(poly) < 0 ? poly.reverse() : poly);
    const f = plan((sA + sB) / 2);
    for (const side of [1, -1]) for (const t of tri) faceOut(m, texOf('side'), t.map((k) => V(poly[k][0], poly[k][1], side)), [f.t[1] * side, 0, -f.t[0] * side]);
  }
  // edges across the width: the top chain (treads, risers), the end, the bottom chain back
  const prof = [...top, ...bot.slice().reverse()].filter((p, k, A) => Math.hypot(p[0] - A[(k + A.length - 1) % A.length][0], p[1] - A[(k + A.length - 1) % A.length][1]) > E);
  const sgn = area2(prof) < 0 ? 1 : -1; // outward of a clockwise (top then bottom back) profile: left of travel
  for (let j = 0; j < prof.length; j++) {
    const a = prof[j], b = prof[(j + 1) % prof.length], ds = b[0] - a[0], dy = b[1] - a[1];
    const f = plan((a[0] + b[0]) / 2), T = [f.t[0], 0, f.t[1]];
    const nom = mul(add(mul(T, -dy), mul(Y, ds)), sgn);
    const kind = Math.abs(dy) < 1e-6 ? (nom[1] > 0 ? 'top' : 'under') : Math.abs(ds) < 1e-6 ? 'riser' : 'under';
    faceOut(m, texOf(kind), [V(a[0], a[1], -1), V(b[0], b[1], -1), V(b[0], b[1], 1), V(a[0], a[1], 1)], nom);
  }
  return m;
}

/** Frames along a 3D polyline with a preferred up (arches: up = the arch plane normal). */
export function framesFor(pts, up, closed = false) {
  const n = pts.length;
  const samples = pts.map((p, i) => { const a = closed ? pts[(i - 1 + n) % n] : pts[Math.max(0, i - 1)], b = closed ? pts[(i + 1) % n] : pts[Math.min(n - 1, i + 1)]; return { p, T: norm(sub(b, a)) }; });
  return rmFrames(samples, { up, closed });
}
/** A section swept along given frames (loftCore), flat caps unless closed. */
export function frameSweep(m, tex, F, ring, { closed = false, crease = 40 } = {}) {
  const r = area2(ring) < 0 ? ring.slice().reverse() : ring;
  const arc = [0];
  for (let i = 1; i < F.length; i++) arc.push(arc[i - 1] + len(sub(F[i].p, F[i - 1].p)));
  const lm = loftCore({ F, M: r.length, closed, arc, ring2d: () => r, secOf: () => 0, caps: closed ? { start: 'open', end: 'open' } : { start: 'flat', end: 'flat' }, capLen: { start: 0, end: 0 }, side: tex, cap: tex, crease, sOf: (i) => i / Math.max(1, F.length - 1) });
  m.add(lm);
  return lm.notes || [];
}

/**
 * Round the corners at indices idx of an open 2D polyline [[x, y, ...extra], ..] with radius r in n
 * segments (the radius shrinks where the neighbouring runs are short; the corner's extra fields ride
 * on its arc points). Soft edges: an edge between two arc segments turns by at most 90 / n degrees.
 */
export function filletPts(P, idx, r, n = 2) {
  const out = [];
  P.forEach((B, i) => {
    if (!idx.includes(i) || i === 0 || i === P.length - 1 || !(r > 0)) { out.push(B); return; }
    const A = P[i - 1], C = P[i + 1];
    const u1 = [A[0] - B[0], A[1] - B[1]], u2 = [C[0] - B[0], C[1] - B[1]], l1 = Math.hypot(...u1), l2 = Math.hypot(...u2);
    if (l1 < 1e-9 || l2 < 1e-9) { out.push(B); return; }
    u1[0] /= l1; u1[1] /= l1; u2[0] /= l2; u2[1] /= l2;
    const half = Math.acos(Math.max(-1, Math.min(1, u1[0] * u2[0] + u1[1] * u2[1]))) / 2;
    if (half < 1e-3 || half > Math.PI / 2 - 1e-3) { out.push(B); return; }
    let d = r / Math.tan(half), rr = r;
    const dMax = 0.45 * Math.min(l1, l2);
    if (d > dMax) { d = dMax; rr = d * Math.tan(half); }
    const bl = Math.hypot(u1[0] + u2[0], u1[1] + u2[1]), bis = [(u1[0] + u2[0]) / bl, (u1[1] + u2[1]) / bl], cd = rr / Math.sin(half);
    const c = [B[0] + bis[0] * cd, B[1] + bis[1] * cd];
    const a1 = Math.atan2(B[1] + u1[1] * d - c[1], B[0] + u1[0] * d - c[0]), a2 = Math.atan2(B[1] + u2[1] * d - c[1], B[0] + u2[0] * d - c[0]);
    let da = a2 - a1;
    while (da > Math.PI) da -= 2 * Math.PI;
    while (da < -Math.PI) da += 2 * Math.PI;
    for (let k = 0; k <= n; k++) { const a = a1 + (da * k) / n; out.push([c[0] + rr * Math.cos(a), c[1] + rr * Math.sin(a), ...B.slice(2)]); }
  });
  return out;
}

// ---------- sections ----------
/** Rounded rectangle section (CCW, starts top centre), w x h, corner radius r, na arc segments per corner. */
export function rrect(w, h, r, na = 2, cy = 0, cx = 0) {
  const hw = w / 2, hh = h / 2, rr = Math.max(0, Math.min(r, hw * 0.999, hh * 0.999));
  if (rr < 1e-6) return [[cx - hw, cy - hh], [cx + hw, cy - hh], [cx + hw, cy + hh], [cx - hw, cy + hh]];
  const out = [];
  for (const [ox, oy, a0] of [[-hw + rr, hh - rr, 90], [-hw + rr, -hh + rr, 180], [hw - rr, -hh + rr, 270], [hw - rr, hh - rr, 0]]) for (let k = 0; k <= na; k++) { const a = (a0 + (90 * k) / na) * D2R; out.push([cx + ox + rr * Math.cos(a), cy + oy + rr * Math.sin(a)]); }
  return out;
}
/** Circle section (CCW). */
export const circle2 = (r, n, cx = 0, cy = 0) => Array.from({ length: n }, (_, k) => [cx + r * Math.cos((2 * Math.PI * k) / n), cy + r * Math.sin((2 * Math.PI * k) / n)]);

// ---------- walk areas ----------
/**
 * Walk rectangles covering a plan region at height y, shrunk by margin: a band of quads along every
 * edge (1.5 m deep, or 0.75 m where that does not fit), so whatever arrives at an edge lands on an
 * area, plus rows over the rest. Bounded at about 2 x cap quads at any size (longer band pieces and
 * deeper rows on a big deck). kind "walk" markers for walk_check and place previews.
 */
export function walkRects(loops, y, { margin = 0.3 * UPM, room = 'deck', cap = 96 } = {}) {
  const inner = margin > 0 ? offsetLoops(loops, Math.min(margin, 0.45 * maxInset(loops))) : loops;
  const out = [];
  const inside = (P) => P.every(([x, z]) => inRegion(inner, x, z));
  const quad = (cx, cz, fx, fz, w, d) => ({ kind: 'walk', pos: [cx, y, cz], dir: [fx, 0, fz], data: { w, d, room } });
  // 1. a band of quads along every edge (outer and holes), so an arrival anywhere on the edge lands on an area
  const bd0 = 1.5 * UPM;
  const per = inner.reduce((s, L) => s + L.reduce((t, p, i) => t + Math.hypot(L[(i + 1) % L.length][0] - p[0], L[(i + 1) % L.length][1] - p[1]), 0), 0);
  const seg = Math.max(1.5 * UPM, per / cap);
  const e = 0.02 * UPM;
  for (const L of inner) {
    // stations every ~seg of arc length; each chord carries the loop points it cuts off
    const cum = [0];
    for (let i = 0; i < L.length; i++) cum.push(cum[i] + Math.hypot(L[(i + 1) % L.length][0] - L[i][0], L[(i + 1) % L.length][1] - L[i][1]));
    const P = cum[L.length], ns = Math.max(3, Math.round(P / seg)), st = [];
    for (let k = 0, j = 0; k < ns; k++) {
      const s = (k * P) / ns;
      while (cum[j + 1] < s) j++;
      const f = cum[j + 1] > cum[j] ? (s - cum[j]) / (cum[j + 1] - cum[j]) : 0, p = L[j], q = L[(j + 1) % L.length];
      st.push({ p: [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f], j });
    }
    for (let i = 0; i < ns; i++) {
      const S0 = st[i], S1 = st[(i + 1) % ns], A = S0.p, B = S1.p, dx = B[0] - A[0], dz = B[1] - A[1], l = Math.hypot(dx, dz);
      if (l < 0.75 * UPM) continue;
      let n = [-dz / l, dx / l];
      const M = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2], t = [dx / l, dz / l];
      const mids = [];
      for (let j = (S0.j + 1) % L.length, g = 0; g < L.length && j !== (S1.j + 1) % L.length; j = (j + 1) % L.length, g++) mids.push(L[j]);
      // the region side: the loop is CCW (outer) or CW (hole) with the region on its left
      if (!inRegion(inner, M[0] + n[0] * 0.3 * UPM, M[1] + n[1] * 0.3 * UPM) && inRegion(inner, M[0] - n[0] * 0.3 * UPM, M[1] - n[1] * 0.3 * UPM)) n = [-n[0], -n[1]];
      // a chord across a concave stretch (a hole's rim) starts where the rim is
      const sh = Math.max(0, ...mids.map((p) => (p[0] - A[0]) * n[0] + (p[1] - A[1]) * n[1]));
      for (const bd of [bd0, Math.max(0.75 * UPM, bd0 / 2)]) {
        const pts = [0, 0.5, 1].flatMap((f) => [0, 0.5, 1].map((g) => { const a = (f - 0.5) * (l - 2 * e), b = sh + e + g * (bd - 2 * e); return [M[0] + t[0] * a + n[0] * b, M[1] + t[1] * a + n[1] * b]; }));
        if (inside(pts)) { out.push(quad(M[0] + n[0] * (sh + bd / 2), M[1] + n[1] * (sh + bd / 2), n[0], n[1], l, bd)); break; }
      }
    }
  }
  // 2. rows over the rest, overlapping the band; deeper rows on a big deck keep the count bounded
  {
    const b = bbox2(inner[0]);
    const c = Math.max(0.75 * UPM, Math.min(2 * UPM, Math.max(b.w, b.d) / 24), b.d / cap);
    const step = Math.min(c, 1 * UPM) / 4;
    for (let z0 = b.z0; z0 < b.z1 - 1e-6; z0 += c) {
      const z1 = Math.min(b.z1, z0 + c), zm = (z0 + z1) / 2, d = z1 - z0;
      if (d < 0.75 * UPM) continue;
      let run = null;
      const flush = () => { if (run && run[1] - run[0] >= 0.75 * UPM) out.push(quad((run[0] + run[1]) / 2, zm, 0, 1, run[1] - run[0], d)); run = null; };
      // a row runs where the whole strip is on the deck (the band covers the ragged ends)
      for (let x = b.x0; x <= b.x1 + 1e-6; x += step) {
        const ok = inside([[x, z0 + e], [x, zm], [x, z1 - e]]);
        if (ok) { if (!run) run = [x, x]; else run[1] = x; } else flush();
      }
      flush();
    }
  }
  return out;
}
/** One sloped walk quad from a to b (centre line), width w. */
export function walkQuad(a, b, w, room) {
  const d = sub(b, a);
  return { kind: 'walk', pos: mul(add(a, b), 0.5), dir: norm(d), data: { w, d: len(d), room } };
}
