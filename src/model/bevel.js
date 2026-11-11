// P1.2 bevels: the shared geometry behind bevel:{width, segments} | "auto" on box (with taper and
// insets), cylinder / cone rims, shape / loft outlines, sweep and tube ends and wing panels.
//
// A bevel replaces a sharp edge with `segments` strips on a quarter circle of radius `width` (1 = a flat
// chamfer). Bevel faces are tagged f.soft: the P1.1 normal pass shades them as a soft edge and never lets
// them bend the big flat faces next to them. Widths are clamped so a bevel never overlaps itself on a
// thin part (the reply says so); the meshes stay closed. A plain number keeps the old meaning on a box
// (one flat chamfer, the pixel path byte-identical).
import { add, sub, dot, len, norm } from './math.js';
import { triangulateShape } from '../poly2d.js';
import { nearestOption, unknownMessage } from './options.js';

// ---------- bevel:"auto" from the class and the part size ----------
/** Relative width on the thinnest side of the part (capped at 12 %). */
export const AUTO_REL = { fp_weapon: 0.10, hero_prop: 0.08, character: 0.06 };
const AUTO_REL_DEFAULT = 0.05;
/** Class floors in metres: no auto bevel is narrower (unless the part is too thin for it). */
export const AUTO_FLOOR_M = { fp_weapon: 0.0012, hero_prop: 0.004, prop: 0.006, character: 0.003, vehicle_small: 0.012, vehicle_large: 0.03, structure: 0.03, interior: 0.006 };
/** Segments once the width is 1.5 mm or more (one under that). */
export const AUTO_SEGMENTS = { fp_weapon: 3, hero_prop: 3 };
const AUTO_SEGMENTS_DEFAULT = 2;
/** The narrowest strip a geometric bevel may have (metres): narrower ones collapse in the 0.1 mm weld. */
export const MIN_STRIP_M = 0.0003;
/** bevel:"auto" from a class spec: floor and relative term (sized per part by fitBevel), segments. */
export function autoBevel(cls, unitsPerMetre) {
  return { _auto: true, floor: (AUTO_FLOOR_M[cls.name] ?? AUTO_FLOOR_M.prop) * unitsPerMetre, rel: AUTO_REL[cls.name] ?? AUTO_REL_DEFAULT, segments: AUTO_SEGMENTS[cls.name] ?? AUTO_SEGMENTS_DEFAULT, upm: unitsPerMetre };
}
// unit of the model being built (notes name it) and the segment cap of an over-budget rebuild
let UNIT = { k: 1, name: 'px', upm: 32, segCap: 12 };
/** Run fn with the bevel unit context: k = internal units per reported unit, name = "m" | "px". */
export function withBevelUnit(u, fn) { const prev = UNIT; UNIT = { ...prev, ...u }; try { return fn(); } finally { UNIT = prev; } }
const fmt = (v) => `${+(v / UNIT.k).toFixed(UNIT.name === 'm' ? 5 : 3)} ${UNIT.name}`;
export const bevelFmt = fmt;

const KEYS = ['width', 'segments'];
const FIX = 'bevel must be a width (number), {width, segments?:1..12} or "auto" (width and segments from the asset class and part size)';
/**
 * Parse a part's bevel option -> null (none) | {width, segments, legacy?} | {auto, floor, rel, segments,
 * upm}. A number is the old single chamfer (legacy: true). "auto" outside buildModel (builders called
 * directly) uses the prop class at 32 units per metre.
 */
export function bevelSpec(v) {
  if (v === undefined || v === null || v === false || v === 0 || v === '0') return null;
  if (v === 'auto') return toAuto(autoBevel({ name: 'prop' }, 32));
  if (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)))) {
    const w = Number(v);
    return w > 0 ? { width: w, segments: 1, legacy: true } : null; // <= 0: no bevel (as before)
  }
  if (typeof v === 'object' && !Array.isArray(v)) {
    if (v._auto) return toAuto(v);
    const bad = Object.keys(v).filter((k) => !KEYS.includes(k));
    // the shared unknown-option message (P1.4 model/options.js): one "did you mean" for every option check
    if (bad.length) throw new Error(`${unknownMessage(bad.map((key) => ({ key, near: nearestOption(key, new Set(KEYS)) })), 'bevel')}: the keys are width (a length) and segments (1..12), or use bevel:"auto"`);
    const w = Number(v.width), s = v.segments === undefined ? 1 : Number(v.segments);
    if (!Number.isFinite(w) || w < 0) throw new Error(`bevel.width must be a length >= 0 (metres in style "smooth"); got ${JSON.stringify(v.width)}. ${FIX}`);
    if (!Number.isInteger(s) || s < 1 || s > 12) throw new Error(`bevel.segments must be a whole number 1..12 (1 = flat chamfer); got ${JSON.stringify(v.segments)}`);
    return w > 0 ? { width: w, segments: s } : null;
  }
  throw new Error(`${FIX}; got ${JSON.stringify(v)}`);
}
const toAuto = (v) => ({ auto: true, floor: Number(v.floor), rel: Number(v.rel), segments: Math.round(Number(v.segments ?? 2)), upm: Number(v.upm ?? 32) });
/**
 * Fit a bevel to a part. auto: max(class floor, rel x thinnest side), at most 12 % of it, segments from
 * the class (1 under 1.5 mm, fewer when a strip would be under 0.3 mm, none under 0.3 mm). An explicit
 * width is clamped to `max` (internal units) with a note; segments narrower than 0.3 mm are reduced, and a
 * bevel narrower than one 0.3 mm strip is not built (note). -> {e, seg, notes} or null.
 */
export function fitBevel(spec, thin, max, notes = []) {
  if (!spec) return null;
  const upm = spec.upm || UNIT.upm, minStrip = MIN_STRIP_M * upm;
  let e = spec.width, seg = spec.segments;
  if (spec.auto) {
    e = Math.min(Math.max(spec.floor, spec.rel * thin), 0.12 * thin);
    if (e < 0.0015 * upm) seg = 1;
  }
  if (e > max) {
    if (!spec.auto) notes.push(`bevel width ${fmt(spec.width)} clamped to ${fmt(max)} (the part is too thin: a wider bevel would overlap itself)`);
    e = max;
  }
  if (!(e >= minStrip)) {
    if (e > 0) notes.push(spec.auto ? `no auto bevel: at most ${fmt(Math.max(0, e))} fits this part, under the ${fmt(minStrip)} a strip needs; edges keep a hard crease` : `bevel width ${fmt(e)} is under the ${fmt(minStrip)} a strip needs (it would collapse in the 0.1 mm weld): not built, edges keep a hard crease; use a wider bevel or none`);
    return null;
  }
  const fits = Math.max(1, Math.floor(e / minStrip + 1e-9));
  if (seg > fits) { if (!spec.auto) notes.push(`bevel segments ${seg} -> ${fits} (strips of ${fmt(e / seg)} are under the ${fmt(minStrip)} minimum)`); seg = fits; }
  if (spec.auto && seg > UNIT.segCap) seg = Math.max(1, UNIT.segCap);
  return { e, seg: Math.max(1, Math.min(12, seg)), notes };
}
// ---------- convex hexahedron (box, tapered box) ----------
/** Face order of hexaFaces / FACE_NAMES: front (+z), back, right, left, top, bottom. */
export const HEXA_FACES = [[3, 2, 6, 7], [1, 0, 4, 5], [2, 1, 5, 6], [0, 3, 7, 4], [4, 5, 6, 7], [0, 1, 2, 3]];
/** Solve the 3x3 system rows n_i . x = d_i (Cramer). */
function solve3(n, d) {
  const [a, b, c] = n;
  const det = a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  if (Math.abs(det) < 1e-12) return null;
  const col = (k, v) => n.map((r, i) => r.map((x, j) => (j === k ? v[i] : x)));
  const D = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  return [D(col(0, d)) / det, D(col(1, d)) / det, D(col(2, d)) / det];
}
/** Outward unit normals and plane offsets of a convex hexahedron's 6 faces, or null if a face collapsed. */
function hexaPlanes(C) {
  const c = C.reduce(add).map((v) => v / 8);
  const out = [];
  for (const q of HEXA_FACES) {
    const P = q.map((i) => C[i]);
    let n = [0, 0, 0];
    for (let i = 0; i < 4; i++) { const a = P[i], b = P[(i + 1) % 4]; n = add(n, [(a[1] - b[1]) * (a[2] + b[2]), (a[2] - b[2]) * (a[0] + b[0]), (a[0] - b[0]) * (a[1] + b[1])]); }
    if (len(n) < 1e-9) return null;
    n = norm(n);
    const fc = P.reduce(add).map((v) => v / 4);
    if (dot(sub(fc, c), n) < 0) n = n.map((v) => -v);
    // a non-planar quad (twisted taper) cannot be offset as one plane
    if (P.some((p) => Math.abs(dot(sub(p, P[0]), n)) > 1e-6 * (1 + len(sub(P[2], P[0]))))) return null;
    out.push({ n, d: dot(n, P[0]) });
  }
  return out;
}
/** Largest bevel width that keeps the inner hexahedron un-inverted (binary search, 0 if none). */
export function hexaMaxBevel(C) {
  const pl = hexaPlanes(C);
  if (!pl) return 0;
  const ok = (e) => { const I = innerCorners(C, pl, e); return I && HEXA_EDGES.every(([i, j]) => dot(sub(I[j], I[i]), sub(C[j], C[i])) > 1e-9); };
  let lo = 0, hi = Math.max(...C.map((p) => len(p))) * 2 + 1;
  for (let k = 0; k < 40; k++) { const mid = (lo + hi) / 2; if (ok(mid)) lo = mid; else hi = mid; }
  return lo;
}
const HEXA_EDGES = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
const facesOf = (i) => HEXA_FACES.map((q, k) => (q.includes(i) ? k : -1)).filter((k) => k >= 0);
function innerCorners(C, pl, e) {
  const I = [];
  for (let i = 0; i < 8; i++) {
    const fs = facesOf(i), p = solve3(fs.map((k) => pl[k].n), fs.map((k) => pl[k].d - e));
    if (!p) return null;
    I.push(p);
  }
  return I;
}
/** Normalised blend of unit vectors with weights. */
const blend = (ns, ws) => norm(ns.reduce((s, n, k) => add(s, n.map((v) => v * ws[k])), [0, 0, 0]));
/**
 * Rounded (seg > 1) or chamfered (seg 1) convex hexahedron: 6 shrunken flat faces, 12 edge strips and 8
 * corner patches, every corner of every strip shared exactly (watertight). skip: face indices (HEXA_FACES
 * order) the caller fills itself (inset panels). -> false when the shape cannot be bevelled (collapsed or
 * twisted face), else true. Faces: emit(P, N, nominal, soft) returns the face record.
 */
export function bevelHexa(C, e, seg, emit, skip = new Set()) {
  const pl = hexaPlanes(C);
  if (!pl) return false;
  const I = innerCorners(C, pl, e);
  if (!I) return false;
  const at = (i, n) => add(I[i], n.map((v) => v * e));
  for (let k = 0; k < 6; k++) {
    if (skip.has(k)) continue;
    const n = pl[k].n;
    emit(HEXA_FACES[k].map((i) => at(i, n)), n, n, false);
  }
  // edges: faces a, b meeting along corners i - j
  for (const [i, j] of HEXA_EDGES) {
    const [fa, fb] = facesOf(i).filter((k) => facesOf(j).includes(k));
    const na = pl[fa].n, nb = pl[fb].n;
    const dir = (s) => blend([na, nb], [seg - s, s]);
    for (let s = 0; s < seg; s++) {
      const d0 = dir(s), d1 = dir(s + 1);
      emit([at(i, d0), at(j, d0), at(j, d1), at(i, d1)], [d0, d0, d1, d1], blend([d0, d1], [1, 1]), true);
    }
  }
  // corners: a triangular patch over the three face normals (seg rows)
  for (let i = 0; i < 8; i++) {
    const [fa, fb, fc] = facesOf(i), N = [pl[fa].n, pl[fb].n, pl[fc].n];
    const d = (p, q) => blend(N, [p, q, seg - p - q]);
    const P = (p, q) => at(i, d(p, q));
    for (let p = 0; p < seg; p++) for (let q = 0; q < seg - p; q++) {
      emit([P(p, q), P(p + 1, q), P(p, q + 1)], [d(p, q), d(p + 1, q), d(p, q + 1)], blend(N, [1, 1, 1]), true);
      if (q + 1 < seg - p) emit([P(p + 1, q), P(p + 1, q + 1), P(p, q + 1)], [d(p + 1, q), d(p + 1, q + 1), d(p, q + 1)], blend(N, [1, 1, 1]), true);
    }
  }
  return true;
}

// ---------- 2D outlines ----------
/** Inward miter offset of a closed CCW polygon by o (miter length capped at 4 o). */
export function offsetPoly(pts, o) {
  if (!o) return pts.map((p) => p.slice());
  return pts.map((p, i) => {
    const m = miter(pts, i);
    return [p[0] - m[0] * o, p[1] - m[1] * o];
  });
}
function edgeOut(pts, i) { const a = pts[i], b = pts[(i + 1) % pts.length], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1; return [dy / l, -dx / l]; }
/** Outward miter vector at vertex i of a CCW polygon (length 1 / cos of half the turn, capped at 4). */
function miter(pts, i) {
  const n = pts.length, a = edgeOut(pts, (i + n - 1) % n), b = edgeOut(pts, i);
  let bx = a[0] + b[0], by = a[1] + b[1];
  const bl = Math.hypot(bx, by);
  if (bl < 1e-9) return a;
  bx /= bl; by /= bl;
  const c = Math.max(0.25, bx * b[0] + by * b[1]);
  return [bx / c, by / c];
}
/** Unit outward 2D normal at vertex i (the miter direction). */
export function vertexOut(pts, i) { const m = miter(pts, i), l = Math.hypot(m[0], m[1]) || 1; return [m[0] / l, m[1] / l]; }
/** Largest inward offset before an edge of the CCW polygon reverses. */
export function maxOffset(pts) {
  const n = pts.length;
  let best = Infinity;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n], d = [b[0] - a[0], b[1] - a[1]], L = Math.hypot(d[0], d[1]);
    if (L < 1e-9) continue;
    const ma = miter(pts, i), mb = miter(pts, (i + 1) % n);
    // offset edge = (b - o mb) - (a - o ma): it reverses when o * (mb - ma) . d / L >= L
    const r = ((mb[0] - ma[0]) * d[0] + (mb[1] - ma[1]) * d[1]) / L;
    if (r > 1e-9) best = Math.min(best, L / r);
  }
  return best;
}
/**
 * Round (seg > 1) or chamfer (seg 1) every corner of a closed polygon: a circular fillet with setback tl
 * along both edges (clamped to 45 % of the shorter edge). -> {pts, arc: [bool per edge i -> i + 1]}.
 */
export function filletPolygon(pts, tl, seg) {
  const n = pts.length, out = [], arc = [];
  for (let i = 0; i < n; i++) {
    const c = pts[i], a = pts[(i + n - 1) % n], b = pts[(i + 1) % n];
    const la = Math.hypot(a[0] - c[0], a[1] - c[1]), lb = Math.hypot(b[0] - c[0], b[1] - c[1]);
    const u1 = [(a[0] - c[0]) / la, (a[1] - c[1]) / la], u2 = [(b[0] - c[0]) / lb, (b[1] - c[1]) / lb];
    const cosA = u1[0] * u2[0] + u1[1] * u2[1];
    const t = Math.min(tl, 0.45 * la, 0.45 * lb);
    if (!(la > 1e-9 && lb > 1e-9) || cosA < -0.9999 || t < 1e-6) { out.push(c.slice()); arc.push(false); continue; }
    const P = filletArc(c, u1, u2, t, seg);
    P.forEach((p, k) => { out.push(p); arc.push(k < P.length - 1); });
  }
  return { pts: out, arc };
}
/** Points of a circular fillet at corner c between unit directions u1 (back) and u2 (forward), setback t. */
export function filletArc(c, u1, u2, t, seg) {
  const T1 = [c[0] + u1[0] * t, c[1] + u1[1] * t], T2 = [c[0] + u2[0] * t, c[1] + u2[1] * t];
  if (seg <= 1) return [T1, T2];
  const cosA = Math.max(-1, Math.min(1, u1[0] * u2[0] + u1[1] * u2[1])), half = Math.acos(cosA) / 2;
  let bx = u1[0] + u2[0], by = u1[1] + u2[1];
  const bl = Math.hypot(bx, by) || 1;
  bx /= bl; by /= bl;
  const dC = t / Math.cos(half), r = t * Math.tan(half), O = [c[0] + bx * dC, c[1] + by * dC];
  const a0 = Math.atan2(T1[1] - O[1], T1[0] - O[0]);
  let da = Math.atan2(T2[1] - O[1], T2[0] - O[0]) - a0;
  while (da > Math.PI) da -= 2 * Math.PI;
  while (da < -Math.PI) da += 2 * Math.PI;
  const out = [];
  for (let k = 0; k <= seg; k++) { const an = a0 + (da * k) / seg; out.push(k === 0 ? T1 : k === seg ? T2 : [O[0] + r * Math.cos(an), O[1] + r * Math.sin(an)]); }
  return out;
}
/** Bevel profile of a rim: k = 0 (wall) .. seg (cap): {o: inward offset, b: distance back from the cap}. */
export function rimProfile(e, seg) {
  const out = [];
  for (let k = 0; k <= seg; k++) { const be = (Math.PI / 2) * (k / seg); out.push({ o: e * (1 - Math.cos(be)), back: e - e * Math.sin(be), be }); }
  return out;
}

/**
 * Prism / loft of a closed CCW outline from z0 to z1 with both cap rims bevelled (width e, seg strips).
 * end / start: {s:[sx,sy], t:[x,y]} cross-section transforms about `about` (identity for a plain prism);
 * smooth: per-vertex flags (rounded outline points keep a smooth wall). emit(P, N, nominal, soft, cap)
 * returns a face record; capEmit(P, n, tris) emits a cap polygon.
 */
export function bevelOutline(pts, smooth, z0, z1, e, seg, end, start, about, emit, capEmit) {
  const n = pts.length;
  const prof = rimProfile(e, seg);
  const lerpE = (u) => ({ s: [start.s[0] + (end.s[0] - start.s[0]) * u, start.s[1] + (end.s[1] - start.s[1]) * u], t: [start.t[0] + (end.t[0] - start.t[0]) * u, start.t[1] + (end.t[1] - start.t[1]) * u] });
  const at = (p, E, z) => [about[0] + (p[0] - about[0]) * E.s[0] + E.t[0], about[1] + (p[1] - about[1]) * E.s[1] + E.t[1], z];
  // rings from the start cap rim to the end cap rim: {z, o, nz (normal z part), cos (normal xy part), soft}
  const rings = [];
  for (let k = seg; k >= 0; k--) { const r = prof[k]; rings.push({ z: z0 + r.back, o: r.o, nz: -Math.sin(r.be), nxy: Math.cos(r.be), soft: true }); }
  for (let k = 0; k <= seg; k++) { const r = prof[k]; rings.push({ z: z1 - r.back, o: r.o, nz: Math.sin(r.be), nxy: Math.cos(r.be), soft: true }); }
  const span = z1 - z0 || 1;
  const R = rings.map((r) => { const E = lerpE((r.z - z0) / span), q = offsetPoly(pts, r.o); return { ...r, P: q.map((p) => at(p, E, r.z)) }; });
  const vout = pts.map((_, i) => vertexOut(pts, i));
  for (let k = 0; k + 1 < R.length; k++) {
    const A = R[k], B = R[k + 1], wall = k === seg; // ring seg -> seg + 1 is the straight wall
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, eo = edgeOut(pts, i);
      const vn = (ring, v) => { const o2 = smooth && smooth[v] ? vout[v] : eo; return norm([o2[0] * ring.nxy, o2[1] * ring.nxy, ring.nz]); };
      const Q = [A.P[i], A.P[j], B.P[j], B.P[i]];
      const N = [vn(A, i), vn(A, j), vn(B, j), vn(B, i)];
      const nominal = norm([eo[0] * (A.nxy + B.nxy), eo[1] * (A.nxy + B.nxy), A.nz + B.nz]);
      // non-uniform loft scaling bends a quad: two triangles
      const planar = Math.abs(dot(sub(Q[3], Q[0]), norm(crossv(sub(Q[1], Q[0]), sub(Q[2], Q[0]))))) < 1e-6 * (1 + len(sub(Q[2], Q[0])));
      if (planar) emit(Q, N, nominal, !wall);
      else { emit([Q[0], Q[1], Q[2]], [N[0], N[1], N[2]], nominal, !wall); emit([Q[0], Q[2], Q[3]], [N[0], N[2], N[3]], nominal, !wall); }
    }
  }
  // caps: the innermost ring at each end
  const inner = offsetPoly(pts, e);
  const { tris } = triangulateShape({ outer: inner, holes: [] });
  capEmit(R[0].P, [0, 0, -1], tris);
  capEmit(R[R.length - 1].P, [0, 0, 1], tris);
}
const crossv = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
