// Loft v2 and ribbons (P1.4): N sections placed along a spine (polyline, spline, Bezier or points
// with tangents), each with its own 2D outline (any P1.3 outline or a named shape), scale, twist and
// offset; scale and twist may also be curves along the spine. Rotation-minimising frames (frames.js),
// sections resampled to one point count and aligned at the top centre (sections.js), caps flat |
// round | point | open, consistent winding, UVs around (u) and along (v) at world scale, and face
// tags for later bevel / panel work: f.region = "side" | "cap_start" | "cap_end", f.ring = span index
// along the spine, f.section = index of the section that span starts from.
//
// type "loft" uses this builder when it has sections or a spine (the old two-section loft is
// unchanged otherwise); type "ribbon" is a loft of a thin rounded rectangle whose width and
// thickness vary along the path (roofs, canopies, architectural bands).
import { Mesh } from './mesh.js';
import { triangulate } from '../poly2d.js';
import { manifoldStats } from '../csg.js';
import { curve } from '../hull.js';
import { curTexelScale, curClass } from './style.js';
import { spineCurve, rmFrames, add, sub, mul, dot, cross, len, norm } from './frames.js';
import { sectionOutline, resample, box2 } from './sections.js';
import { unknownOptions, unknownMessage, anyTypeOption } from './options.js';
import { PART_DOCS, PART_COMMON } from './registry.js';

/** Default segment counts per asset class: [points around a section, rings along the spine]. */
export const LOFT_SEGMENTS = { fp_weapon: [32, 32], hero_prop: [32, 32], prop: [24, 24], character: [24, 24], vehicle_small: [32, 40], vehicle_large: [40, 56], structure: [24, 32], interior: [20, 24] };
const segFor = () => LOFT_SEGMENTS[curClass()] || LOFT_SEGMENTS.prop;
const CAPS = ['flat', 'round', 'point', 'open'];
const fnum = (v, d, name) => { const x = Number(v ?? d); if (!Number.isFinite(x)) throw new Error(`${name} must be a number (got ${JSON.stringify(v)})`); return x; };
const cnt = (v, d, lo, hi, name) => { if (v === undefined || v === null) return d; const x = Math.round(Number(v)); if (!(x >= lo && x <= hi)) throw new Error(`${name} must be a whole number ${lo}..${hi} (got ${JSON.stringify(v)})`); return x; };
const r4 = (v) => Math.round(v * 1e4) / 1e4;

/**
 * A value along the spine: a number, a flat list of numbers (evenly spaced from the start to the end:
 * width:[1.5, 3] widens from 1.5 to 3; a pair is a start and an end, never x and y) or a curve
 * [[t, v], ..] / [[t, vx, vy], ..] (t 0..1). -> (t) -> [vx, vy].
 */
export function curve2(v, d, name) {
  if (v === undefined || v === null) return () => [d, d];
  if (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)))) { const x = Number(v); return () => [x, x]; }
  if (Array.isArray(v) && v.length && v.every((x) => typeof x === 'number' || (typeof x === 'string' && x.trim() !== '' && Number.isFinite(Number(x))))) {
    if (v.length === 1) { const x = Number(v[0]); return () => [x, x]; }
    return curve2(v.map((x, k) => [k / (v.length - 1), Number(x)]), d, name);
  }
  if (!Array.isArray(v) || !v.length || v.some((k) => !Array.isArray(k) || k.length < 2 || k.slice(0, 3).some((x) => !Number.isFinite(Number(x))))) throw new Error(`${name} must be a number, a list of numbers evenly spaced along the spine ([start, end] or more) or a curve [[t, value], ...] (t 0..1 along the spine; [t, x, y] for separate side / up values)`);
  for (const k of v) if (Number(k[0]) < 0 || Number(k[0]) > 1) throw new Error(`${name} t must be 0..1 along the spine (got ${k[0]})`);
  const fx = curve(v.map((k) => [Number(k[0]), Number(k[1])])), fy = curve(v.map((k) => [Number(k[0]), Number(k[2] ?? k[1])]));
  return (t) => [fx(t), fy(t)];
}
/** Stations where a curve option has knots (its own t values, or the even spacing of a flat list). */
const knotsOf = (v) => (!Array.isArray(v) ? [] : v.every((x) => !Array.isArray(x)) ? v.map((_, k) => (v.length > 1 ? k / (v.length - 1) : 0)) : v.map((k) => Number(k[0])));
const curve1 = (v, d, name) => { const f = curve2(v, d, name); return (t) => f(t)[0]; };

/** Default straight spine centred on z = 0, along +z (like the old loft's depth). */
function straightSpine(L) { return [[0, 0, -L / 2], [0, 0, L / 2]]; }

/** Normalised caps option -> {start, end}. */
function capsOf(v, name = 'caps') {
  if (v === undefined || v === null || v === true) return { start: 'flat', end: 'flat' };
  if (v === false) return { start: 'open', end: 'open' };
  if (typeof v === 'string') { if (!CAPS.includes(v)) throw new Error(`${name} must be ${CAPS.join('|')} or {start, end} (got ${JSON.stringify(v)})`); return { start: v, end: v }; }
  if (typeof v === 'object') { const s = v.start ?? 'flat', e = v.end ?? 'flat'; for (const x of [s, e]) if (!CAPS.includes(x)) throw new Error(`${name}.start / end must be ${CAPS.join('|')} (got ${JSON.stringify(x)})`); return { start: s, end: e }; }
  throw new Error(`${name} must be ${CAPS.join('|')} or {start, end}`);
}

/**
 * The shared core: rings of section points along frames -> Mesh (+ bodyStats).
 * o: {F: frames per ring, arc: arc length per ring, ring2d: (i) -> [[x,y]] (M points), M, closed,
 * caps:{start,end}, capLen:{start,end}, side, cap (textures), crease (deg), secOf: (i) -> section index}
 */
export function loftCore(o) {
  const { F, M, closed } = o, R = F.length, tsc = curTexelScale();
  const S2 = F.map((_, i) => o.ring2d(i));
  // mitred rings at sharp (linear) spine corners: stretched along the bend so both straight runs meet flat
  const world = (i, p) => { const f = F[i], mt = o.mitre && o.mitre[i]; let q = add(mul(f.S, p[0]), mul(f.N, p[1])); if (mt) q = add(q, mul(mt.dir, dot(q, mt.dir) * (mt.k - 1))); return add(f.p, q); };
  let grid = S2.map((ring, i) => ring.map((p) => world(i, p)));
  let arc = o.arc.slice(), regions = F.map(() => 'side'), secs = F.map((_, i) => o.secOf(i));
  const notes = [];
  // round / pointed caps: extra rings shrinking onto the section centroid, beyond the ends
  const centroid = (P) => { let a = 0, cx = 0, cy = 0; for (let j = 0; j < P.length; j++) { const p = P[j], q = P[(j + 1) % P.length], c = p[0] * q[1] - q[0] * p[1]; a += c; cx += (p[0] + q[0]) * c; cy += (p[1] + q[1]) * c; } return Math.abs(a) > 1e-12 ? [cx / (3 * a), cy / (3 * a)] : [P.reduce((s, p) => s + p[0], 0) / P.length, P.reduce((s, p) => s + p[1], 0) / P.length]; };
  const capRings = (end) => {
    const kind = o.caps[end];
    if (closed || (kind !== 'round' && kind !== 'point')) return [];
    const i = end === 'start' ? 0 : R - 1, dir = end === 'start' ? -1 : 1, f = F[i], P = S2[i], c = centroid(P);
    const cl = o.capLen[end], K = kind === 'round' ? Math.max(3, Math.round(M / 4)) : Math.max(2, Math.round(M / 6));
    const out = [];
    for (let k = 1; k <= K; k++) {
      const g = k / K;
      const [sc, off] = kind === 'round' ? [Math.cos((Math.PI / 2) * g), cl * Math.sin((Math.PI / 2) * g)] : [(1 - g) * (1 + 0.5 * g), cl * g];
      const ring = P.map((p) => { const q = [c[0] + (p[0] - c[0]) * sc, o.capPlan ? p[1] : c[1] + (p[1] - c[1]) * sc]; return add(add(f.p, add(mul(f.S, q[0]), mul(f.N, q[1]))), mul(f.T, dir * off)); });
      out.push({ ring, arc: o.arc[i] + dir * off });
    }
    return out;
  };
  const cs = capRings('start'), ce = capRings('end');
  if (cs.length) { grid = [...cs.map((r) => r.ring).reverse(), ...grid]; arc = [...cs.map((r) => r.arc).reverse(), ...arc]; regions = [...cs.map(() => 'cap_start'), ...regions]; secs = [...cs.map(() => secs[0]), ...secs]; }
  if (ce.length) { grid = [...grid, ...ce.map((r) => r.ring)]; arc = [...arc, ...ce.map((r) => r.arc)]; regions = [...regions, ...ce.map(() => 'cap_end')]; secs = [...secs, ...ce.map(() => secs[secs.length - 1])]; }
  const NR = grid.length, spans = closed ? NR : NR - 1;
  // quad normals (geometric, the winding we emit) and crease-aware corner normals
  const qn = [];
  for (let i = 0; i < spans; i++) {
    const i1 = (i + 1) % NR, row = [];
    for (let j = 0; j < M; j++) {
      const j1 = (j + 1) % M, A = grid[i][j], B = grid[i][j1], C = grid[i1][j1], D = grid[i1][j];
      const c = add(cross(sub(B, A), sub(C, A)), cross(sub(C, A), sub(D, A)));
      row.push(c);
    }
    qn.push(row);
  }
  const unitQ = qn.map((row) => row.map((c) => norm(c, [0, 0, 0])));
  const cosC = Math.cos(((o.crease ?? 40) * Math.PI) / 180);
  const corner = (qi, qj, vi, vj) => {
    const n0 = unitQ[qi][qj];
    if (len(n0) < 0.5) return n0;
    let s = [0, 0, 0];
    for (const [a, b] of [[vi - 1, vj - 1], [vi - 1, vj], [vi, vj - 1], [vi, vj]]) {
      const ai = closed ? ((a % NR) + NR) % NR : a;
      if (ai < 0 || ai >= spans) continue;
      const n1 = unitQ[ai][((b % M) + M) % M];
      if (len(n1) > 0.5 && dot(n0, n1) >= cosC) s = add(s, n1);
    }
    return len(s) > 1e-9 ? norm(s) : n0;
  };
  // around: true arc length per ring (u), along: spine arc length (v)
  const around = grid.map((ring) => { const u = [0]; for (let j = 0; j < M; j++) u.push(u[j] + len(sub(ring[(j + 1) % M], ring[j]))); return u; });
  const m = new Mesh();
  const side = o.side, cap = o.cap ?? side;
  for (let i = 0; i < spans; i++) {
    // round / pointed caps continue the body surface: side texture, cap region tag
    const i1 = (i + 1) % NR, tex = side, region = regions[i] !== 'side' ? regions[i] : regions[i1] !== 'side' ? regions[i1] : 'side';
    const va = arc[i], vb = closed && i1 === 0 ? arc[NR - 1] + len(sub(F[0].p, F[F.length - 1].p)) : arc[i1];
    for (let j = 0; j < M; j++) {
      const c = qn[i][j];
      if (len(c) < 1e-12) continue;
      const j1 = (j + 1) % M;
      const P = [grid[i][j], grid[i][j1], grid[i1][j1], grid[i1][j]];
      const N = [corner(i, j, i, j), corner(i, j, i, j + 1), corner(i, j, i + 1, j + 1), corner(i, j, i + 1, j)];
      const UV = [[(around[i][j] * tsc) / tex.width, (va * tsc) / tex.height], [(around[i][j + 1] * tsc) / tex.width, (va * tsc) / tex.height], [(around[i1][j + 1] * tsc) / tex.width, (vb * tsc) / tex.height], [(around[i1][j] * tsc) / tex.width, (vb * tsc) / tex.height]];
      const f = m.face(tex, P, N, UV, c, 0);
      f.region = region; f.ring = i; f.section = secs[i];
    }
  }
  // flat caps: the end ring triangulated in its own 2D section plane
  for (const end of closed ? [] : ['start', 'end']) {
    if (o.caps[end] !== 'flat') continue;
    const i = end === 'start' ? 0 : R - 1, P2 = S2[i], f0 = F[i], n = end === 'start' ? mul(f0.T, -1) : f0.T;
    // drop repeated points (ribbon stadium sides) before triangulating
    const keep = [];
    P2.forEach((p, j) => { const q = P2[keep.length ? keep[keep.length - 1] : -1]; if (!keep.length || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-9) keep.push(j); });
    while (keep.length > 1 && Math.hypot(P2[keep[0]][0] - P2[keep[keep.length - 1]][0], P2[keep[0]][1] - P2[keep[keep.length - 1]][1]) < 1e-9) keep.pop();
    if (keep.length < 3) continue;
    const tris = triangulate(keep.map((j) => P2[j]));
    const W = keep.map((j) => grid[end === 'start' ? cs.length : cs.length + R - 1][j]);
    const UV = keep.map((j) => [(P2[j][0] * tsc) / cap.width, (-P2[j][1] * tsc) / cap.height]);
    const f = m.polygon(cap, W, n, UV, tris, 0);
    f.region = `cap_${end}`; f.section = end === 'start' ? secs[cs.length] : secs[cs.length + R - 1];
  }
  // stats for the reply (metres: 32 units per metre in both styles)
  let best = { a: -1 };
  S2.forEach((P, i) => { const b = box2(P); if (b.w * b.h > best.a) best = { a: b.w * b.h, w: b.w, h: b.h, i }; });
  const ms = manifoldStats(m);
  const water = ms.open === 0 && ms.nonManifold === 0 && ms.flipped === 0;
  const total = (closed ? arc[NR - 1] + len(sub(F[0].p, F[F.length - 1].p)) : arc[NR - 1] - arc[0]);
  m.bodyStats = { length_m: r4(total / 32), max_section_m: [r4(best.w / 32), r4(best.h / 32)], max_section_at: r4(o.sOf ? o.sOf(best.i) : best.i / Math.max(1, R - 1)), rings: NR, around: M, triangles: m.triangles, watertight: water };
  if (!water) notes.push(o.caps.start === 'open' || o.caps.end === 'open' ? 'open ends (caps "open"): not watertight on purpose' : `surface not watertight (open edges ${ms.open}, non-manifold ${ms.nonManifold}, flipped ${ms.flipped}): check for sections that cross themselves or a spine that folds back`);
  if (notes.length) m.notes = notes;
  return m;
}

/** Ring stations s (0..1): uniform + section stations + spine knots (+ curve knots), sorted and unique. */
function stations(n, extra, closed) {
  const S = new Set();
  for (let i = 0; i <= n; i++) S.add(i / n);
  for (const s of extra) if (s >= 0 && s <= 1) S.add(s);
  let out = [...S].sort((a, b) => a - b).filter((s, i, A) => i === 0 || s - A[i - 1] > 1e-6);
  if (closed) out = out.filter((s) => s < 1 - 1e-6);
  return out;
}

/**
 * Stations ss without those inside the mitre zone of a linear spine corner (closer to the corner
 * than the section reaches along the bend): rings there would cut through the mitred joint.
 * halfAt(s) = half the section's largest extent at s.
 */
function clearCorners(C, ss, halfAt) {
  if (C.curve !== 'linear') return ss;
  const P = C.points, n = P.length, drop = [];
  for (let k = C.closed ? 0 : 1; k < (C.closed ? n : n - 1); k++) {
    const tin = norm(sub(P[k], P[(k - 1 + n) % n])), tout = norm(sub(P[(k + 1) % n], P[k])), turn = Math.acos(Math.max(-1, Math.min(1, dot(tin, tout))));
    if (turn < 1e-4) continue;
    const r = (halfAt(C.knots[k]) * Math.tan(Math.min(turn, 2.6) / 2) * 1.05) / C.length;
    drop.push([C.knots[k], r]);
  }
  return ss.filter((s) => s === 0 || s === 1 || drop.every(([kn, r]) => Math.abs(s - kn) < 1e-9 || Math.abs(s - kn) > r));
}
/**
 * Frames at stations ss of spine C (o: rmFrames options). A curve:"linear" spine has true corners:
 * the ring at a corner takes the bisecting tangent and a mitre (stretch along the bend by
 * 1 / cos(half the turn)), so the two straight runs meet without folding. -> {F, mitre, corners}
 */
function framesAlong(C, ss, o) {
  const samples = ss.map((s) => C.at(s)), mitre = ss.map(() => null), corners = [];
  if (C.curve === 'linear') {
    const P = C.points, n = P.length;
    for (let k = C.closed ? 0 : 1; k < (C.closed ? n : n - 1); k++) {
      const tin = norm(sub(P[k], P[(k - 1 + n) % n])), tout = norm(sub(P[(k + 1) % n], P[k]));
      const turn = Math.acos(Math.max(-1, Math.min(1, dot(tin, tout))));
      if (turn < 1e-4) continue;
      const i = ss.findIndex((s) => Math.abs(s - C.knots[k]) < 1e-9);
      if (i < 0) continue;
      const T = norm(add(tin, tout), tout), d = sub(tout, tin), dir = norm(sub(d, mul(T, dot(d, T))), [0, 0, 0]);
      samples[i] = { p: P[k], T };
      mitre[i] = { dir, k: 1 / Math.max(0.25, dot(T, tout)) };
      corners.push({ i, k, turn, lin: len(sub(P[k], P[(k - 1 + n) % n])), lout: len(sub(P[(k + 1) % n], P[k])) });
    }
  }
  return { F: rmFrames(samples, o), mitre, corners };
}
/**
 * Fold notes from the spine itself: smooth spines by their curvature radius against the section's
 * half size there; linear corners when the mitre overruns the straight runs or the turn is near 180.
 */
function foldNotes(C, half, corners) {
  const notes = [];
  for (const c of corners) {
    const deg = (c.turn * 180) / Math.PI, h = half(C.knots[c.k]), reach = h * Math.tan(c.turn / 2);
    if (deg > 150 || reach > 0.5 * Math.min(c.lin, c.lout)) notes.push(`spine corner ${c.k} turns ${r4(deg)} deg: too sharp for this section (the mitre reaches ${r4(reach / 32)} m, the runs are ${r4(Math.min(c.lin, c.lout) / 32)} m), the surface folds there. Fix: lengthen the runs next to it, add a point to split the turn, or use curve:"catmull"`);
  }
  if (C.curve === 'linear') return notes;
  const K = 240, P = Array.from({ length: K + 1 }, (_, k) => C.at(k / K));
  let worst = null;
  for (let k = 1; k < K; k++) {
    const ang = Math.acos(Math.max(-1, Math.min(1, dot(P[k - 1].T, P[k + 1].T)))) / 2, ds = (2 * C.length) / K / 2;
    if (ang < 1e-6) continue;
    const rad = ds / ang, h = half(k / K);
    if (rad < h * 0.98 && (!worst || rad / h < worst.q)) worst = { q: rad / h, rad, h, s: k / K };
  }
  if (worst) notes.push(`the spine bends tighter (radius ${r4(worst.rad / 32)} m at s ${r4(worst.s)}) than the section is wide (half ${r4(worst.h / 32)} m): the surface folds there. Fix: soften the bend (move the spine points apart) or shrink the section`);
  return notes;
}
/** Unknown options of a new part type: an error that names the nearest valid option. */
// A key no part type knows is a typo: an error naming the nearest option. A key another part type
// uses (points on a ribbon, canvas on a loft) does nothing here: a note in the reply.
function checkPart(a, type, what) {
  const docs = { PART_DOCS, PART_COMMON }, u = unknownOptions(a, type, docs);
  const typo = u.filter((x) => !anyTypeOption(x.key, docs)), other = u.filter((x) => anyTypeOption(x.key, docs));
  if (typo.length) throw new Error(`${unknownMessage(typo, what)}. Valid options: art_help {topic:"3d", section:"curved-bodies"}`);
  return other.map((x) => `option "${x.key}" does nothing on ${what}${x.near ? ` (did you mean "${x.near}"?)` : ''}`);
}

/** loft v2 builder (type "loft" with sections or spine). */
export function loft2(a, ctx) {
  const optNotes = checkPart(a, 'loft', 'loft');
  // conflicts that cannot mean what the agent wants: refuse with the fix
  if (a.spine !== undefined && (a.length !== undefined || a.d !== undefined)) throw new Error(`loft: give either spine (the loft follows it, its arc length is the length) or ${a.length !== undefined ? 'length' : 'd'} (a straight loft along z), not both`);
  if (a.sections !== undefined) for (const k of ['points', 'shape', 'w', 'h', 'r']) if (a[k] !== undefined) throw new Error(`loft: ${k} on the part and sections both give the outline. Fix: move ${k} into a section ({at, ${k}, ..}) or drop sections`);
  for (const k of ['scale_end', 'shift_end', 'about', 'plane']) if (a[k] !== undefined) throw new Error(`loft: ${k} belongs to the old two-section loft (points + d) and does nothing with spine / sections / shape. Fix: use scale_along:[start, end] (or sections with scale / offset) instead`);
  const [aroundD, ringsD] = segFor();
  const L0 = fnum(a.length ?? a.d, 64, 'length');
  const C = spineCurve(a.spine ?? straightSpine(L0), 'spine');
  const closed = C.closed;
  // sections: list, or the part's own outline swept along the spine
  const list = Array.isArray(a.sections) ? a.sections : a.sections !== undefined ? null : [{ points: a.points, shape: a.shape, w: a.w, h: a.h, r: a.r, n: a.n, thickness: a.thickness, camber: a.camber, corner_radius: a.corner_radius, spline: a.spline, tolerance: a.tolerance, arc_segments: a.arc_segments }];
  if (!list || !list.length) throw new Error('loft sections must be [{at?, points|shape, scale?, twist?, offset?}, ...] (at = 0..1 along the spine)');
  const outlines = list.map((s, k) => {
    if (!s || typeof s !== 'object') throw new Error(`sections[${k}] must be {at?, points:[[x,y,r?],..] | shape, scale?, twist?, offset?}`);
    if (s.points === undefined && s.shape === undefined) throw new Error(`sections[${k}] needs points:[[x,y],..] (x side, y up) or shape:"circle"|"ellipse"|"rect"|"superellipse"|"airfoil"|"teardrop" with w / h`);
    return sectionOutline(s, `sections[${k}]`);
  });
  const notes = [...optNotes, ...outlines.flatMap((o) => o.notes)];
  const at = list.map((s, k) => (s.at !== undefined ? fnum(s.at, 0, `sections[${k}].at`) : list.length === 1 ? 0 : k / (list.length - 1)));
  for (let k = 0; k < at.length; k++) { if (at[k] < 0 || at[k] > 1) throw new Error(`sections[${k}].at must be 0..1 along the spine (got ${at[k]})`); if (k && at[k] <= at[k - 1]) throw new Error(`sections must be in order of at (sections[${k}].at ${at[k]} <= ${at[k - 1]})`); }
  const corners = Math.max(...outlines.map((o) => o.sharp.filter(Boolean).length));
  // resample:false (opt-in): the sections already match point for point (same count, point k of one is
  // point k of the next), so no arc-length resampling; small corners keep every point the author gave
  const keep = a.resample === false;
  if (a.resample !== undefined && typeof a.resample !== 'boolean') throw new Error(`loft resample must be true or false (got ${JSON.stringify(a.resample)})`);
  if (keep) for (let k = 1; k < outlines.length; k++) if (outlines[k].pts.length !== outlines[0].pts.length) throw new Error(`loft resample:false needs every section to have the same point count after corners are expanded (sections[0] has ${outlines[0].pts.length}, sections[${k}] has ${outlines[k].pts.length}). Fix: give each section the same points, or drop resample:false`);
  if (keep && a.around !== undefined && Number(a.around) !== outlines[0].pts.length) throw new Error(`loft around ${a.around} does nothing with resample:false (the sections have ${outlines[0].pts.length} points). Fix: drop around`);
  const M = keep ? outlines[0].pts.length : cnt(a.around, Math.min(256, Math.max(aroundD, 2 * corners + 4)), 3, 256, 'around');
  const rs = keep ? outlines.map((o) => ({ pts: o.pts, sharp: o.sharp })) : outlines.map((o) => resample(o, M));
  // per-section scale / twist / offset, then curves along the spine
  const secScale = list.map((s, k) => { const v = s.scale ?? 1; const x = [].concat(v, v).slice(0, 2).map((q) => fnum(q, 1, `sections[${k}].scale`)); if (x.some((q) => q < 0)) throw new Error(`sections[${k}].scale must be >= 0`); return x; });
  const secTwist = list.map((s, k) => fnum(s.twist, 0, `sections[${k}].twist`));
  const secOff = list.map((s, k) => (s.offset === undefined ? [0, 0] : [fnum(s.offset[0], 0, `sections[${k}].offset`), fnum(s.offset[1], 0, `sections[${k}].offset`)]));
  const one = list.length === 1;
  // per point column, PCHIP across the stations (monotone: no overshoot between sections)
  const cols = one ? null : Array.from({ length: M }, (_, j) => [0, 1].map((c) => curve(at.map((t, k) => [t, rs[k].pts[j][c]]))));
  const fS = one ? null : [0, 1].map((c) => curve(at.map((t, k) => [t, secScale[k][c]])));
  const fT = one ? null : curve(at.map((t, k) => [t, secTwist[k]]));
  const fO = one ? null : [0, 1].map((c) => curve(at.map((t, k) => [t, secOff[k][c]])));
  const gS = curve2(a.scale_along, 1, 'scale_along'), twistTot = a.twist;
  // twist: a number = total turn from start to end; a list / curve = the angle along the spine
  const gT = typeof twistTot === 'number' || (typeof twistTot === 'string' && Number.isFinite(Number(twistTot))) ? (t) => Number(twistTot) * t : curve1(twistTot, 0, 'twist');
  // one span is enough only for a straight, untwisted loft between two sections (twist needs rings)
  const simple = C.straight && list.length <= 2 && (a.scale_along === undefined || typeof a.scale_along === 'number') && (a.twist === undefined || Number(a.twist) === 0) && secTwist.every((x) => x === secTwist[0]);
  const nR = cnt(a.rings ?? a.samples, simple ? 1 : Math.max(ringsD, 4 * (C.knots.length - 1)), 1, 400, 'rings');
  const curveKnots = [a.scale_along, a.twist].flatMap(knotsOf);
  const ss0 = stations(nR, [...at, ...C.knots, ...curveKnots], closed);
  const ss = clearCorners(C, ss0, (t) => { const b = box2(ringAt(t)); return Math.max(b.w, b.h) / 2; });
  const { F, mitre, corners: cn } = framesAlong(C, ss, { up: a.up ?? 'auto', closed });
  const arc = ss.map((s) => s * C.length);
  const secOf = (i) => { let k = 0; while (k + 1 < at.length && ss[i] >= at[k + 1] - 1e-9) k++; return k; };
  function ringAt(t) {
    const base = one ? rs[0].pts : rs[0].pts.map((_, j) => [cols[j][0](t), cols[j][1](t)]);
    const sc = one ? secScale[0] : [fS[0](t), fS[1](t)], g = gS(t), tw = (((one ? secTwist[0] : fT(t)) + gT(t)) * Math.PI) / 180, off = one ? secOff[0] : [fO[0](t), fO[1](t)];
    const c = Math.cos(tw), s = Math.sin(tw);
    return base.map(([x, y]) => { const X = x * sc[0] * g[0], Y = y * sc[1] * g[1]; return [X * c - Y * s + off[0], X * s + Y * c + off[1]]; });
  }
  const ring2d = (i) => ringAt(ss[i]);
  const caps = capsOf(a.caps);
  const half = (i) => { const b = box2(ring2d(i)); return (b.w + b.h) / 4; };
  const capLen = { start: a.cap_length !== undefined ? fnum(a.cap_length, 0, 'cap_length') : caps.start === 'point' ? 1.5 * half(0) : half(0), end: a.cap_length !== undefined ? fnum(a.cap_length, 0, 'cap_length') : caps.end === 'point' ? 1.5 * half(ss.length - 1) : half(ss.length - 1) };
  const side = ctx.tex(a.texture ?? a.side ?? a.color ?? '#8a8f98'), cap = a.cap !== undefined ? ctx.tex(a.cap) : side;
  const m = loftCore({ F, M, closed, arc, ring2d, secOf, caps, capLen, side, cap, mitre, crease: fnum(a.crease, 40, 'crease'), sOf: (i) => ss[i] });
  // half the largest section extent at the station nearest s (for the fold check)
  const halves = ss.map((_, i) => { const b = box2(ring2d(i)); return Math.max(b.w, b.h) / 2; });
  const halfAt = (s) => { let i = 0; for (let k = 1; k < ss.length; k++) if (Math.abs(ss[k] - s) < Math.abs(ss[i] - s)) i = k; return halves[i]; };
  notes.push(...foldNotes(C, halfAt, cn));
  if (notes.length) m.notes = [...notes, ...(m.notes || [])];
  return m;
}

/** Rounded rectangle section with a fixed point count (so rings of different width line up). */
function roundRect(w, th, r, na) {
  const hw = Math.max(1e-6, w / 2), hh = Math.max(1e-6, th / 2), rr = Math.max(0, Math.min(r, hw, hh));
  const pts = [[0, hh]];
  const arc = (cx, cy, a0) => { for (let k = 0; k <= na; k++) { const a = a0 + (Math.PI / 2) * (k / na); pts.push([cx + rr * Math.cos(a), cy + rr * Math.sin(a)]); } };
  arc(-hw + rr, hh - rr, Math.PI / 2);
  arc(-hw + rr, -hh + rr, Math.PI);
  pts.push([0, -hh]);
  arc(hw - rr, -hh + rr, 1.5 * Math.PI);
  arc(hw - rr, hh - rr, 0);
  return pts;
}

/** ribbon builder: {path|spine, width, thickness, corner_radius?, up?:"world", bank?, end?:"round"|"taper"|"cut", taper?:0.15}. */
export function ribbon(a, ctx) {
  const optNotes = checkPart(a, 'ribbon', 'ribbon');
  if (a.path !== undefined && a.spine !== undefined) throw new Error('ribbon: give either path or spine (the same thing), not both');
  const [, ringsD] = segFor();
  const C = spineCurve(a.path ?? a.spine ?? [[0, 0, 0], [0, 0, 128]], a.path !== undefined ? 'path' : 'spine');
  const fw = curve1(a.width, 48, 'width'), ft = curve1(a.thickness, 6, 'thickness');
  const end = a.end ?? 'round';
  if (!['round', 'taper', 'cut'].includes(end)) throw new Error(`ribbon end must be "round", "taper" or "cut" (got ${JSON.stringify(end)})`);
  const tp = fnum(a.taper, 0.15, 'taper');
  if (!(tp > 0 && tp <= 0.5)) throw new Error('ribbon taper must be 0..0.5 (fraction of the length that narrows at each end)');
  const ease = (x) => { const q = Math.max(0, Math.min(1, x)); return q * q * (3 - 2 * q); };
  const tw = (s) => (end === 'taper' && !C.closed ? 0.04 + 0.96 * ease(Math.min(s, 1 - s) / tp) : 1);
  const na = cnt(a.edge_segments, 4, 1, 16, 'edge_segments');
  const M = 4 * (na + 1) + 2;
  const curveKnots = [a.width, a.thickness, a.bank].flatMap(knotsOf);
  const nR = cnt(a.rings ?? a.samples, Math.max(ringsD, 8 * (C.knots.length - 1)), 2, 400, 'rings');
  const ss = clearCorners(C, stations(nR, [...C.knots, ...curveKnots, ...(end === 'taper' ? [tp, 1 - tp] : [])], C.closed), (s) => (fw(s) * tw(s)) / 2);
  const bank = a.bank === undefined ? () => 0 : (() => { const f = curve1(a.bank, 0, 'bank'); return (s) => (f(s) * Math.PI) / 180; })();
  const { F, mitre, corners: cn } = framesAlong(C, ss, { up: a.up ?? 'world', closed: C.closed, roll: (i) => bank(ss[i]) });
  for (const [i, s] of ss.entries()) { const w = fw(s), t = ft(s); if (!(w > 0) || !(t > 0)) throw new Error(`ribbon width and thickness must be > 0 (at s ${r4(s)}: width ${w}, thickness ${t})`); void i; }
  const rad = a.corner_radius;
  const ring2d = (i) => { const s = ss[i], w = fw(s) * tw(s), th = ft(s), r = rad === undefined ? th / 2 : Math.max(0, Number(rad)); return roundRect(w, th, r, na); };
  const caps = C.closed ? { start: 'open', end: 'open' } : end === 'round' ? { start: 'round', end: 'round' } : { start: 'flat', end: 'flat' };
  const capLen = { start: (fw(0) * tw(0)) / 2, end: (fw(1) * tw(1)) / 2 };
  const side = ctx.tex(a.texture ?? a.side ?? a.color ?? '#e8e6e1'), cap = a.cap !== undefined ? ctx.tex(a.cap) : side;
  // capPlan: round ends in plan only (the band keeps its thickness to the tip, closing on a vertical seam)
  const m = loftCore({ F, M, closed: C.closed, arc: ss.map((s) => s * C.length), ring2d, secOf: () => 0, caps, capLen, capPlan: true, mitre, side, cap, crease: fnum(a.crease, 40, 'crease'), sOf: (i) => ss[i] });
  const fold = [...optNotes, ...foldNotes(C, (s) => (fw(s) * tw(s)) / 2, cn)];
  if (fold.length) m.notes = [...fold, ...(m.notes || [])];
  return m;
}
