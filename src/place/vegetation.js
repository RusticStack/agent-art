// Vegetation and organic structures in the faceted target style (P1). One general op and four users of it:
//  - branching: tubes or beams along a drawn graph (polylines; later ones attach to the nearest point of earlier ones)
//    and / or grown recursively from its tips (levels, split, spread, length, shrink, rise). Organic lattices, roots,
//    coral, structural webs (section square = beams).
//  - foliage: faceted clusters (a few noisy blobs per point) with colour tones between two colours.
//  - drawn_tree: a trunk from a drawn centreline (side view [u, y] or [x, y, z]) with taper, root flare and twist (a
//    lobed section turned along the trunk: spiral ridges), limbs drawn or grown, foliage clusters at the tips, moss
//    patches on the upward faces.
//  - rock_stack: faceted rocks with flat tops and bottoms, stacked; tufts: grass tufts scattered over an outline.
// Plant parts use the plant ramp materials and write the sway weight in uv v (src/plants), so export {wind:true} and
// packages/three /wind move them like the E4 plants. Internal units (32 per metre).
import { Mesh } from '../model/mesh.js';
import { UPM as U, numL, count, oneOf, finish, m3 } from '../arch/geom.js';
import { check } from '../arch/parts.js';
import { pointInPoly, area2 } from '../poly2d.js';
import { rngOf, rampTex, uvOf, blob, blade, sphere, v3, clamp01 } from '../plants/geom.js';
import { shadeHex } from '../ground/roles.js';
import { outlineOf } from './parts.js';

const { add, sub, mul, dot, cross, len, norm } = v3;
const D2R = Math.PI / 180;
const r3 = (v) => Math.round(v * 1000) / 1000;
const keep = (f) => { if (f) f.nm = 'source'; return f; };
export const VEG_COLORS = { bark: '#6e4c3c', leaf: '#f2a2c4', leaf2: '#d97aa6', moss: '#5f8a3a', rock: '#8d8f8c', grass: '#6aa84f', beam: '#b0533a' };

/** Points option -> 3D points (a side-view [u, y] point stands at z 0). */
function pts3(v, name, min = 2) {
  if (!Array.isArray(v) || v.length < min) throw new Error(`${name} must be [[x,y,z], ..] (or side view [[u,y], ..]) with ${min}+ points`);
  return v.map((p, i) => {
    if (!Array.isArray(p) || (p.length !== 2 && p.length !== 3) || !p.every((x) => Number.isFinite(Number(x)))) throw new Error(`${name}[${i}] must be [x, y, z] or [u, y] numbers`);
    return p.length === 3 ? p.map(Number) : [Number(p[0]), Number(p[1]), 0];
  });
}
/** Catmull-Rom resample of a polyline (k points per span). */
function smoothPath(P, k = 4) {
  if (P.length < 3) { const out = []; for (let i = 0; i < P.length - 1; i++) for (let j = 0; j < k; j++) out.push(add(P[i], mul(sub(P[i + 1], P[i]), j / k))); out.push(P[P.length - 1]); return out; }
  // T3 (P12): centripetal Catmull-Rom (Barry-Goldman, alpha 0.5): no loops or cusps where short and long spans meet
  // (the uniform spline overshot there and the tube folded)
  const out = [], lerp = (a, b, t0, t1, t) => (t1 - t0 < 1e-12 ? a : add(mul(a, (t1 - t) / (t1 - t0)), mul(b, (t - t0) / (t1 - t0))));
  for (let i = 0; i < P.length - 1; i++) {
    const p1 = P[i], p2 = P[i + 1];
    const p0 = i > 0 ? P[i - 1] : sub(mul(p1, 2), p2), p3 = i + 2 < P.length ? P[i + 2] : sub(mul(p2, 2), p1);
    const t0 = 0, t1 = t0 + Math.sqrt(len(sub(p1, p0))) + 1e-9, t2 = t1 + Math.sqrt(len(sub(p2, p1))) + 1e-9, t3 = t2 + Math.sqrt(len(sub(p3, p2))) + 1e-9;
    for (let j = 0; j < k; j++) {
      const t = t1 + ((t2 - t1) * j) / k;
      const A1 = lerp(p0, p1, t0, t1, t), A2 = lerp(p1, p2, t1, t2, t), A3 = lerp(p2, p3, t2, t3, t);
      out.push(lerp(lerp(A1, A2, t0, t2, t), lerp(A2, A3, t1, t3, t), t1, t2, t));
    }
  }
  out.push(P[P.length - 1]);
  return out;
}
const arcs = (P) => { const a = [0]; for (let i = 1; i < P.length; i++) a.push(a[i - 1] + len(sub(P[i], P[i - 1]))); return a; };
/** Hash 0..1 of a position (moss patches, tones). */
const h01 = (p, s) => { let h = (Math.round(p[0] * 61) * 73856093 ^ Math.round(p[1] * 59) * 19349663 ^ Math.round(p[2] * 67) * 83492791 ^ (s * 2654435761)) >>> 0; h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0; return ((h ^ (h >>> 13)) >>> 0) / 4294967295; };

/**
 * A tube (or beam) along pts with radii rad: rings of `sides` on parallel-transport frames turned by twist (radians over
 * the length), lobed by `lobes` (0..0.4: alternate ring points in and out: flutes that spiral with the twist), flat
 * (faceted) or smooth normals, a flat base cap and a point (rad 0) or cap at the tip. moss: share of the upward faces
 * that get a moss patch (a lifted copy in mossTex). -> {faces, moss}
 */
export function tube(m, tex, pts, rad, o) {
  const n = pts.length, sides = o.sides, A = arcs(pts), total = A[n - 1] || 1;
  if (n < 2) return { faces: 0, moss: 0, folds: 0 };
  rad = bendSafe(pts, rad, o.section === 'square' ? Math.SQRT2 : 1 + (o.lobes || 0)); // T3 (P12): no ring wider than its bend
  const T = pts.map((p, i) => norm(sub(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)]), [0, 1, 0]));
  let N0 = Math.abs(T[0][1]) < 0.9 ? cross(T[0], [0, 1, 0]) : cross(T[0], [1, 0, 0]);
  N0 = norm(N0);
  const N = [N0];
  for (let i = 1; i < n; i++) { const p = N[i - 1]; N.push(norm(sub(p, mul(T[i], dot(p, T[i]))), p)); }
  const tipPoint = rad[n - 1] < 1e-6, square = o.section === 'square';
  const rings = [];
  for (let i = 0; i < (tipPoint ? n - 1 : n); i++) {
    const B = cross(T[i], N[i]), tw = (o.twist || 0) * (A[i] / total) + (o.phase || 0), ring = [];
    for (let j = 0; j < sides; j++) {
      const a = (2 * Math.PI * j) / sides + tw + (square ? Math.PI / 4 : 0);
      const k = square ? Math.SQRT2 : 1 + (o.lobes || 0) * (j % 2 ? -1 : 1);
      const d = add(mul(N[i], Math.cos(a)), mul(B, Math.sin(a)));
      ring.push(add(pts[i], mul(d, rad[i] * k)));
    }
    if (o.ground && i === 0) for (const q of ring) q[1] = pts[0][1];
    rings.push(ring);
  }
  const wind = o.wind || (() => 0), shade = o.shade || (() => 0.5);
  const uv = (p, i) => uvOf(shade(p[1], A[i] / total), wind(p[1]));
  let faces = 0, moss = 0, folds = 0;
  const quad = (P, idx) => {
    const fn = norm(cross(sub(P[1], P[0]), sub(P[2], P[0])), [0, 0, 0]);
    if (len(fn) < 0.5) return;
    const c = mul(P.reduce(add, [0, 0, 0]), 1 / P.length);
    if (P.length === 4 && dot(fn, sub(c, pts[idx[0]])) < 0) folds++; // a side quad wound inward: the rings crossed (a fold)
    const out = dot(fn, sub(c, pts[idx[0]])) < 0 ? mul(fn, -1) : fn;
    const Nv = o.flat ? out : P.map((p, k) => norm(sub(p, pts[idx[k]]), out));
    keep(m.face(tex, P, Nv, P.map((p, k) => uv(p, idx[k])), out, 0)); faces++;
    if (o.moss > 0 && out[1] > 0.42 && h01(c, o.seed || 1) < o.moss * (0.6 + out[1] * 0.6)) {
      // a thin closed pad on the face: top, sides and a bottom just off the bark
      const lift = o.mossT ?? 0.012 * U, at = (k) => P.map((p) => add(add(c, mul(sub(p, c), 0.92)), mul(out, lift * k))), Q = at(1), Qb = at(0.15), nb = mul(out, -1);
      keep(m.face(o.mossTex, Q, out, Q.map((p, k) => uv(p, idx[k])), out, 0));
      keep(m.face(o.mossTex, Qb.slice().reverse(), nb, Qb.map((p, k) => uv(p, idx[k])).reverse(), nb, 0));
      for (let k = 0; k < Q.length; k++) { const k1 = (k + 1) % Q.length, S = [Qb[k], Qb[k1], Q[k1], Q[k]], sn = norm(sub(mul(add(Q[k], Q[k1]), 0.5), add(c, mul(out, lift))), out); keep(m.face(o.mossTex, S, sn, S.map(() => uv(c, idx[0])), sn, 0)); }
      moss++;
    }
  };
  for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < sides; j++) {
    const j1 = (j + 1) % sides;
    quad([rings[i][j], rings[i][j1], rings[i + 1][j1], rings[i + 1][j]], [i, i, i + 1, i + 1]);
  }
  const last = rings.length - 1;
  if (tipPoint) for (let j = 0; j < sides; j++) quad([rings[last][j], rings[last][(j + 1) % sides], pts[n - 1]], [last, last, n - 1]);
  else { const P = rings[last]; keep(m.face(tex, P, T[n - 1], P.map((p) => uv(p, last)), T[n - 1], 0)); faces++; }
  const P0 = rings[0].slice().reverse(), nb = o.ground ? [0, -1, 0] : mul(T[0], -1);
  keep(m.face(tex, P0, nb, P0.map((p) => uv(p, 0)), nb, 0)); faces++;
  return { faces, moss, folds };
}

/**
 * T3 (P12): radii no ring of which reaches past the centre of its bend (the circumradius of each point and its two
 * neighbours, over the section's widest factor k), eased so a clamp narrows the tube gradually. Rings that stay inside
 * their bend radius cannot cross, so a tight bend no longer folds faces.
 */
export function bendSafe(pts, rad, k = 1) {
  const n = pts.length, out = rad.slice();
  let clamped = false;
  for (let i = 1; i < n - 1; i++) {
    const a = pts[i - 1], b = pts[i], c = pts[i + 1], ab = len(sub(b, a)), bc = len(sub(c, b)), ca = len(sub(a, c));
    const area2x = len(cross(sub(b, a), sub(c, a)));
    if (area2x < 1e-12) continue;
    const R = (ab * bc * ca) / (2 * area2x), lim = (0.92 * R) / k;
    if (out[i] > lim) { out[i] = lim; clamped = true; }
  }
  if (!clamped) return out;
  // ease: a radius may grow by at most half the distance to its neighbour (both directions)
  const A = arcs(pts);
  for (let i = 1; i < n; i++) out[i] = Math.min(out[i], out[i - 1] + 0.5 * (A[i] - A[i - 1]));
  for (let i = n - 2; i >= 0; i--) out[i] = Math.min(out[i], out[i + 1] + 0.5 * (A[i + 1] - A[i]));
  return out.map((r, i) => (rad[i] < 1e-6 ? rad[i] : Math.max(r, rad[i] * 0.2)));
}
/**
 * T3 (P12): round every corner of a drawn centreline sharper than 20 degrees into an arc whose radius is at least f x r
 * (as far as the two edges allow), before the spline: the drawn points stay the corners' control points.
 */
export function filletPath(P, r, f = 1.35) {
  if (P.length < 3) return P;
  const out = [P[0]];
  for (let i = 1; i < P.length - 1; i++) {
    const a = P[i - 1], b = P[i], c = P[i + 1], l1 = len(sub(b, a)), l2 = len(sub(c, b));
    const d1 = norm(sub(b, a), [0, 1, 0]), d2 = norm(sub(c, b), [0, 1, 0]), th = Math.acos(Math.max(-1, Math.min(1, dot(d1, d2))));
    if (th < 20 * D2R || l1 < 1e-6 || l2 < 1e-6) { out.push(b); continue; }
    const t = Math.min(f * r * Math.tan(th / 2), 0.45 * Math.min(l1, l2)), q0 = sub(b, mul(d1, t)), q2 = add(b, mul(d2, t));
    const k = Math.max(2, Math.ceil(th / (12 * D2R)));
    for (let j = 0; j <= k; j++) { const s = j / k; out.push(add(add(mul(q0, (1 - s) ** 2), mul(b, 2 * s * (1 - s))), mul(q2, s * s))); }
  }
  out.push(P[P.length - 1]);
  return out;
}

/** Nearest point on a set of branches -> {b (branch), i (segment), t, p, r (radius there)}. */
function nearestOn(branches, p) {
  let best = null;
  for (const b of branches) for (let i = 1; i < b.pts.length; i++) {
    const a = b.pts[i - 1], c = b.pts[i], d = sub(c, a), L2 = dot(d, d);
    const t = L2 > 1e-12 ? Math.max(0, Math.min(1, dot(sub(p, a), d) / L2)) : 0, q = add(a, mul(d, t)), dist = len(sub(p, q));
    if (!best || dist < best.dist) best = { b, i, t, p: q, dist, r: b.rad[i - 1] + (b.rad[i] - b.rad[i - 1]) * t };
  }
  return best;
}
/** Rotate v about unit axis k by angle a (Rodrigues). */
const rot = (v, k, a) => add(add(mul(v, Math.cos(a)), mul(cross(k, v), Math.sin(a))), mul(k, dot(k, v) * (1 - Math.cos(a))));
/**
 * Grow children from a branch tip: `split` children, each turned `spread` off the parent direction round a golden-angle
 * azimuth, pulled up by rise, bent a little; lengths x shrink each level. -> new branches (pts, rad, level).
 */
function grow(parent, o, rng, level, out) {
  if (level > o.levels) return;
  const P = parent.pts, tip = P[P.length - 1], dir = norm(sub(tip, P[Math.max(0, P.length - 3)]), [0, 1, 0]);
  const side = norm(Math.abs(dir[1]) < 0.95 ? cross(dir, [0, 1, 0]) : cross(dir, [1, 0, 0]));
  const L = o.length * Math.pow(o.shrink, level - 1), r0 = Math.max(o.rTip, parent.rad[parent.rad.length - 1] > 0 ? parent.rad[parent.rad.length - 1] : parent.rad[parent.rad.length - 2] * 0.8);
  for (let k = 0; k < o.split; k++) {
    const az = k * 2.39996 + rng() * 0.6 + level, sp = o.spread * D2R * (0.75 + 0.5 * rng());
    let d = rot(rot(dir, side, sp), dir, az);
    d = norm(add(d, [0, o.rise, 0]));
    const bend = mul(norm(cross(d, side), [0, 1, 0]), L * 0.12 * (rng() - 0.5));
    const pts = [tip, add(add(tip, mul(d, L * 0.35)), bend), add(tip, mul(d, L * 0.7)), add(add(tip, mul(d, L)), [0, L * o.rise * 0.15, 0])];
    const last = level === o.levels, rEnd = last ? o.rTip : Math.max(o.rTip, r0 * 0.55);
    const b = { pts, rad: [r0 * 0.9, r0 * 0.78, r0 * 0.66, rEnd].map((x, i) => (i === 3 ? rEnd : Math.max(o.rTip, x))), level };
    out.push(b);
    grow(b, o, rng, level + 1, out);
  }
}
/** Grow options from a part (lengths internal). */
function growOpts(a, dLen, dR) {
  return {
    levels: count(a.levels, 0, 0, 5, 'levels'), split: count(a.split, 2, 1, 6, 'split'),
    spread: Number(a.spread ?? 32), shrink: Number(a.shrink ?? 0.72), rise: Number(a.rise ?? 0.25),
    length: numL(a.length, dLen, 'length', { gt: 0 }), rTip: numL(a.r_tip, dR, 'r_tip', { min: 0 }),
  };
}
function checkGrow(o) {
  if (!(o.spread >= 0 && o.spread <= 90)) throw new Error('spread must be 0..90 degrees (how far a child turns off its parent)');
  if (!(o.shrink > 0.2 && o.shrink <= 1)) throw new Error('shrink must be 0.2..1 (child length / parent length)');
  if (!(o.rise >= -1 && o.rise <= 2)) throw new Error('rise must be -1..2 (upward pull of grown branches)');
}

/**
 * branching {paths:[[[x,y,z],..],..] (drawn; the first is the root, later ones start on the nearest earlier one), r?:0.12,
 * r_tip?:0.02, levels?:0 (grown from every tip), split?:2, spread?:32, length?:1, shrink?:0.72, rise?:0.25, sides?:6,
 * section?:round|square, twist? (deg along each branch), shading?:faceted|smooth, plant? (plant material + wind), color?,
 * seed?}
 */
export function branching(a, ctx) {
  const notes = check(a, 'branching');
  const r = numL(a.r, 0.12 * U, 'r', { gt: 0 }), go = growOpts(a, 1 * U, 0.02 * U);
  checkGrow(go);
  const sides = count(a.sides, a.section === 'square' ? 4 : 6, 3, 24, 'sides'), section = oneOf(a.section, 'round', ['round', 'square'], 'section');
  const flat = oneOf(a.shading, 'faceted', ['faceted', 'smooth'], 'shading') === 'faceted', seed = Number(a.seed ?? 1) | 0;
  const drawn = Array.isArray(a.paths) && a.paths.length ? a.paths.map((p, i) => pts3(p, `paths[${i}]`)) : [[[0, 0, 0], [0, 1.5 * U, 0]]];
  const branches = [];
  drawn.forEach((P, i) => {
    let r0 = r;
    if (i > 0) { const q = nearestOn(branches, P[0]); r0 = Math.max(go.rTip, q.r * 0.75); P = [q.p, ...P.slice(1)]; }
    const S = smoothPath(filletPath(P, r0), 3), A = arcs(S), L = A[A.length - 1] || 1;
    branches.push({ pts: S, rad: A.map((s) => r0 + (Math.max(go.rTip, r0 * 0.35) - r0) * (s / L)), level: 0 });
  });
  const rng = rngOf(seed, 'branching');
  if (go.levels > 0) { const tips = branches.slice(); for (const b of tips) grow(b, go, rng, 1, branches); }
  const plant = !!a.plant, tex = plant ? rampTex(ctx, 'trunk', a.color ?? VEG_COLORS.bark) : ctx.tex(a.color ?? VEG_COLORS.beam);
  const m = new Mesh(), all = branches.flatMap((b) => b.pts), y0 = Math.min(...all.map((p) => p[1])), y1 = Math.max(...all.map((p) => p[1]));
  const wind = plant ? (y) => clamp01((y - y0) / Math.max(1e-9, y1 - y0)) : () => 0;
  const tw = Number(a.twist ?? 0) * D2R;
  let folds = 0;
  for (const b of branches) folds += tube(m, tex, b.pts, b.rad, { sides, flat, twist: tw, section, wind, shade: (y) => 0.3 + 0.4 * clamp01((y - y0) / Math.max(1e-9, y1 - y0)), seed }).folds;
  const tips = branches.filter((b) => !branches.some((c) => c !== b && len(sub(c.pts[0], b.pts[b.pts.length - 1])) < 1e-6)).map((b) => b.pts[b.pts.length - 1].map(m3));
  m.bodyStats = { kind: 'branching', branches: branches.length, drawn: drawn.length, grown: branches.length - drawn.length, tips_m: tips.slice(0, 64), folds, triangles: m.triangles };
  return finish(m, notes);
}

/** Colour tones from c1 to c2 (n steps). */
function tones(c1, c2, n) {
  const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const A = p(c1), B = p(c2);
  return Array.from({ length: n }, (_, k) => `#${A.map((v, i) => Math.round(v + ((B[i] - v) * k) / Math.max(1, n - 1)).toString(16).padStart(2, '0')).join('')}`);
}
/** Faceted foliage clusters at centres C with radii R. -> blob count */
function clusters(m, ctx, C, R, o) {
  const T = tones(o.color, o.color2, o.tones).map((c) => rampTex(ctx, o.role, c));
  const lo = Math.min(...C.map((c, i) => c[1] - R[i])), hi = Math.max(...C.map((c, i) => c[1] + R[i]));
  const cx = C.reduce((s, c) => s + c[0], 0) / C.length, cz = C.reduce((s, c) => s + c[2], 0) / C.length;
  const rx = Math.max(...C.map((c, i) => Math.hypot(c[0] - cx, c[2] - cz) + R[i])), crown = { c: [cx, (lo + hi) / 2, cz], r: [rx, (hi - lo) / 2, rx] };
  let n = 0;
  C.forEach((c, i) => {
    const rng = rngOf(o.seed + i, 'foliage');
    for (let k = 0; k < o.blobs; k++) {
      const a = k * 2.39996 + rng(), d = k === 0 ? 0 : R[i] * (0.45 + 0.25 * rng()), rr = R[i] * (k === 0 ? 0.85 : 0.5 + 0.25 * rng());
      const at = [c[0] + Math.cos(a) * d, c[1] + (k === 0 ? 0 : (rng() - 0.3) * R[i] * 0.4), c[2] + Math.sin(a) * d];
      blob(m, T[Math.floor(rng() * T.length)], { c: at, r: [rr, rr * o.squash, rr * (0.9 + 0.2 * rng())], level: o.level, rough: 0.2, rng, crown, bend: 0.45, facet: o.flat ? 1 : 0.3, shadeOff: (rng() - 0.5) * 0.1, wind: o.wind, yaw: rng() * Math.PI * 2, flat: 0.5, under: 0.3 });
      n++;
    }
    if (o.cards > 0) { const rc = rngOf(o.seed + i, 'cards'); for (let k = 0; k < o.cards; k++) o.cardCount = (o.cardCount ?? 0) + card(m, T[Math.floor(rc() * T.length)], c, R[i], o, rc); }
  });
  return n;
}
/** Leaf and petal outlines (length 1 along +x from the stem at 0; w = half widths). */
const CARD_SHAPES = {
  leaf: [[0, 0], [0.28, 0.2], [0.7, 0.16], [1, 0], [0.7, -0.16], [0.28, -0.2]],
  petal: [[0, 0], [0.3, 0.22], [0.78, 0.3], [1, 0.08], [1, -0.08], [0.78, -0.3], [0.3, -0.22]],
};
/**
 * T3 (P13): one leaf card or one flower (5 petals round a point) on a cluster: two-sided (a front and a back face over
 * the same points, so the solid stays closed), folded along the midrib (leaf) or cupped (petal) for a faceted look, in
 * the cluster's plant material (so export {wind:true} sways it and packages/three /leaves sheds from it). -> faces
 */
function card(m, tex, c, R, o, rng) {
  // a spot on the cluster's skin, biased up and out; the card lies roughly tangent, tipped out a little
  const az = rng() * Math.PI * 2, el = Math.asin(Math.min(1, -0.35 + 1.25 * rng())), dir = [Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)];
  const at = add(c, mul(dir, R * (0.82 + 0.25 * rng()))), size = o.cardSize || R * 0.32;
  const t0 = norm(cross(dir, Math.abs(dir[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]), [1, 0, 0]), b0 = cross(dir, t0);
  const sp = rng() * Math.PI * 2, tx = add(mul(t0, Math.cos(sp)), mul(b0, Math.sin(sp))), ty = cross(dir, tx);
  const tip = 0.35 + 0.3 * rng(), shade = 0.45 + 0.4 * clamp01(dir[1] * 0.5 + 0.5), w = o.wind ? o.wind(at[1]) : 1;
  const one = (axis, side, lift) => { // a card along axis (unit, in the tangent plane), side = the in-plane normal to it
    const nOut = norm(add(dir, mul(axis, tip)), dir);
    const P = CARD_SHAPES[o.card].map(([x, y]) => add(add(add(at, mul(axis, x * size)), mul(side, y * size)), mul(nOut, (Math.abs(y) * (o.card === 'leaf' ? 0.9 : 0) + x * x * lift) * size)));
    const uv = P.map(() => uvOf(shade, w));
    keep(m.face(tex, P, nOut, uv, nOut, 0));
    const B = P.slice().reverse(), nb = mul(nOut, -1);
    keep(m.face(tex, B, nb, uv.slice().reverse(), nb, 0));
    return 2;
  };
  if (o.card === 'leaf') return one(tx, ty, 0.12);
  let f = 0;
  for (let k = 0; k < 5; k++) { const a = (2 * Math.PI * k) / 5, ax = add(mul(tx, Math.cos(a)), mul(ty, Math.sin(a))); f += one(ax, cross(dir, ax), 0.35); }
  return f;
}
function foliageOpts(a) {
  const role = oneOf(a.role, 'blossom', ['blossom', 'leaf'], 'role');
  return { role, color: a.leaf ?? a.color ?? (role === 'leaf' ? '#5aa85a' : VEG_COLORS.leaf), color2: a.leaf2 ?? a.color2 ?? (role === 'leaf' ? '#3f8a4a' : VEG_COLORS.leaf2), tones: count(a.tones, 3, 1, 6, 'tones'), blobs: count(a.blobs, 3, a.cards > 0 ? 0 : 1, 8, 'blobs'), cards: count(a.cards, 0, 0, 120, 'cards'), card: oneOf(a.card, 'leaf', ['leaf', 'petal'], 'card'), cardSize: numL(a.card_size, 0, 'card_size', { min: 0 }), level: count(a.level, 1, 0, 2, 'level'), squash: Number(a.squash ?? 0.75), flat: oneOf(a.shading, 'faceted', ['faceted', 'smooth'], 'shading') === 'faceted' };
}

/** foliage {points:[[x,y,z],..] (cluster centres), size?:0.8 | [per point] (radius), blobs?:3, tones?:3, color?, color2?, role?:blossom|leaf, level?:1, squash?:0.75, shading?:faceted|smooth, seed?} */
export function foliage(a, ctx) {
  const notes = check(a, 'foliage');
  const C = a.points === undefined ? [[0, 1 * U, 0]] : pts3(a.points, 'points', 1);
  const sz = a.size ?? 0.8 * U, R = Array.isArray(sz) ? sz.map((x, i) => numL(x, 0, `size[${i}]`, { gt: 0 })) : C.map(() => numL(sz, 0, 'size', { gt: 0 }));
  if (R.length !== C.length) throw new Error(`foliage size: one number, or one per point (${C.length} points, ${R.length} sizes)`);
  const o = foliageOpts(a), seed = Number(a.seed ?? 1) | 0;
  const lo = Math.min(...C.map((c, i) => c[1] - R[i])), hi = Math.max(...C.map((c, i) => c[1] + R[i]));
  const m = new Mesh();
  const n = clusters(m, ctx, C, R, { ...o, seed, wind: (y) => clamp01(0.6 + 0.4 * (y - lo) / Math.max(1e-9, hi - lo)) });
  m.bodyStats = { kind: 'foliage', clusters: C.length, blobs: n, ...(o.cards ? { cards: o.cards * C.length, card: o.card } : {}), tones: o.tones, triangles: m.triangles };
  return finish(m, notes);
}

/**
 * drawn_tree {trunk?:[[u,y],..] | [[x,y,z],..] (centreline, ground first; default a leaning S of height h), h?:5, r? (base
 * radius, h x 0.055), r_top? (r x 0.45), flare?:1.5, twist?:140 (deg along the trunk), lobes?:0.14, sides?:7, limbs?:[[[x,y,z],..],..]
 * (drawn), levels?:2, split?:3, spread?:38, length? (h x 0.28), shrink?:0.7, rise?:0.35, crown? (cluster radius, h x 0.17),
 * blobs?:3, tones?:3, color? (bark), leaf?, leaf2?, role?:blossom|leaf, moss?:0.35, moss_color?, shading?:faceted|smooth, seed?}
 */
export function drawn_tree(a, ctx) {
  const notes = check(a, 'drawn_tree');
  const seed = Number(a.seed ?? 1) | 0, rng = rngOf(seed, 'drawn_tree');
  const h = numL(a.h, 5 * U, 'h', { gt: 0.3 * U });
  let trunk = a.trunk !== undefined ? pts3(a.trunk, 'trunk') : [[0, 0, 0], [0.25 * h * 0.12, h * 0.25, 0], [-0.1 * h * 0.12, h * 0.45, 0.05 * h * 0.1], [0.4 * h * 0.12, h * 0.62, 0]];
  const base = trunk[0];
  // the root rises straight for a moment, so the flared ground ring never folds under a leaning trunk
  const rise0 = Math.min(3 * Math.max(0.05 * U, numL(a.r, 0, 'r') || 0.055 * (Math.max(...trunk.map((p) => p[1])) - base[1])) * 1.5, 0.3 * (trunk[1][1] - base[1]));
  if (rise0 > 0) trunk = [base, [base[0], base[1] + rise0, base[2]], ...trunk.slice(1)];
  trunk = smoothPath(filletPath(trunk, numL(a.r, 0, 'r') || 0.055 * (Math.max(...trunk.map((p) => p[1])) - base[1])), 5); // T3 (P12): tight corners rounded first
  const H = Math.max(...trunk.map((p) => p[1])) - base[1];
  const r = numL(a.r, Math.max(0.05 * U, H * 0.055), 'r', { gt: 0 }), rTop = numL(a.r_top, r * 0.45, 'r_top', { gt: 0 });
  const flare = Number(a.flare ?? 1.5), lobes = Number(a.lobes ?? 0.14), twist = Number(a.twist ?? 140) * D2R, moss = Number(a.moss ?? 0.35);
  if (!(flare >= 1 && flare <= 3)) throw new Error('drawn_tree flare must be 1..3 (root flare: base radius factor)');
  if (!(lobes >= 0 && lobes <= 0.4)) throw new Error('drawn_tree lobes must be 0..0.4 (flute depth of the trunk section)');
  if (!(moss >= 0 && moss <= 1)) throw new Error('drawn_tree moss must be 0..1 (share of the upward faces with moss)');
  const sides = count(a.sides, 7, 4, 16, 'sides'), flat = oneOf(a.shading, 'faceted', ['faceted', 'smooth'], 'shading') === 'faceted';
  const A = arcs(trunk), L = A[A.length - 1] || 1;
  const trad = A.map((s) => { const t = s / L; return (r + (rTop - r) * t) * (1 + (flare - 1) * Math.max(0, 1 - t / 0.14) ** 2); });
  const bark = rampTex(ctx, 'trunk', a.color ?? VEG_COLORS.bark), mossTex = rampTex(ctx, 'trunk', a.moss_color ?? VEG_COLORS.moss);
  const go = growOpts({ levels: 2, split: 3, spread: 38, shrink: 0.7, rise: 0.35, ...a }, H * 0.28, Math.max(0.01 * U, rTop * 0.18));
  checkGrow(go);
  const yTop = base[1] + H * 1.6, wind = (y) => clamp01((y - base[1]) / Math.max(1e-9, yTop - base[1]));
  const shade = (y) => 0.25 + 0.45 * clamp01((y - base[1]) / Math.max(1e-9, H));
  const m = new Mesh(), branches = [{ pts: trunk, rad: trad, level: 0 }];
  // limbs: drawn ones attach to the nearest earlier branch; with none drawn, main limbs fork from the upper trunk
  const limbs = Array.isArray(a.limbs) ? a.limbs.map((p, i) => pts3(p, `limbs[${i}]`).map((q) => add(q, [0, 0, 0]))) : [];
  const starts = [];
  for (const P0 of limbs) { // the drawn start moves onto the branch it grows from
    const q = nearestOn(branches, P0[0]), P = [q.p, ...P0.slice(1)], S = smoothPath(filletPath(P, q.r * 0.72), 3), SA = arcs(S), SL = SA[SA.length - 1] || 1, r0 = Math.max(go.rTip, q.r * 0.72);
    const b = { pts: S, rad: SA.map((s) => r0 + (Math.max(go.rTip, r0 * 0.4) - r0) * (s / SL)), level: 1 };
    branches.push(b); starts.push(b);
  }
  if (!limbs.length && go.levels > 0) {
    // main limbs fork from the top fifth of the trunk; the trunk's own tip continues as one of them
    const k = go.split;
    for (let j = 0; j < k; j++) {
      const s = L * (0.8 + (0.2 * j) / Math.max(1, k)), q = nearestOn([branches[0]], trunk[Math.min(trunk.length - 1, Math.round((s / L) * (trunk.length - 1)))]);
      const T = norm(sub(trunk[trunk.length - 1], trunk[Math.max(0, trunk.length - 4)]), [0, 1, 0]);
      const side = norm(Math.abs(T[1]) < 0.95 ? cross(T, [0, 1, 0]) : cross(T, [1, 0, 0]));
      let d = rot(rot(T, side, (go.spread + 10) * D2R * (0.8 + 0.4 * rng())), T, j * 2.39996 + rng() * 0.5);
      d = norm(add(d, [0, go.rise * 0.5, 0]));
      const Lb = go.length, from = q.p, r0 = Math.max(go.rTip, q.r * 0.7);
      const P = [from, add(add(from, mul(d, Lb * 0.4)), [0, Lb * 0.05, 0]), add(from, mul(d, Lb * 0.75)), add(add(from, mul(d, Lb)), [0, Lb * 0.12, 0])];
      const b = { pts: P, rad: [r0, r0 * 0.85, r0 * 0.7, Math.max(go.rTip, r0 * 0.5)], level: 1 };
      branches.push(b); starts.push(b);
    }
  }
  const sub2 = { ...go, levels: limbs.length ? go.levels : go.levels - 1, length: go.length * go.shrink };
  for (const b of starts) grow(b, sub2, rng, 1, branches);
  let mossFaces = 0, folds = 0;
  branches.forEach((b, i) => {
    const res = tube(m, bark, b.pts, b.rad, { sides: i === 0 ? sides : Math.max(4, sides - 2 - b.level), flat, twist: i === 0 ? twist : twist * 0.3, lobes: i === 0 ? lobes : 0, wind, shade, ground: i === 0, moss: b.level <= 1 ? moss : moss * 0.4, mossTex, seed: seed + i, phase: i * 0.7 });
    mossFaces += res.moss; folds += res.folds;
  });
  // foliage: a cluster at every tip, the radius shrinking a little with the level
  const isParent = (b) => branches.some((c) => c !== b && len(sub(c.pts[0], b.pts[b.pts.length - 1])) < 1e-6);
  const tips = branches.filter((b, i) => i > 0 && !isParent(b));
  const crown = numL(a.crown, H * 0.17, 'crown', { gt: 0 }), fo = foliageOpts(a);
  const C = tips.map((b) => add(b.pts[b.pts.length - 1], [0, crown * 0.25, 0])), R = tips.map(() => crown * (0.75 + 0.5 * rng()));
  const blobs = C.length && a.foliage !== false ? clusters(m, ctx, C, R, { ...fo, seed, wind }) : 0;
  const all = m.bounds();
  m.bodyStats = { kind: 'drawn_tree', h_m: m3(all.max[1] - all.min[1]), trunk_m: m3(L), branches: branches.length, tips: tips.length, blobs, moss_patches: mossFaces, folds, ...(fo.cards && C.length ? { cards: fo.cards * C.length, card: fo.card } : {}), crown_m: C.slice(0, 32).map((c, i) => [...c.map(m3), m3(R[i])]), triangles: m.triangles };
  return finish(m, notes);
}

/** One faceted rock: a noisy icosphere, top and bottom cut flat. -> {top (y of the flat top)} */
function rock1(m, texs, c, w, hh, d, rng, detail) {
  const { V, F } = sphere(detail);
  const k = V.map(() => 1 + 0.22 * (2 * rng() - 1)), yaw = rng() * Math.PI * 2, cy = Math.cos(yaw), sy = Math.sin(yaw);
  const topY = hh * 0.62, botY = -hh * 0.7;
  const P = V.map((v, i) => {
    const x = v[0] * w * 0.5 * k[i], z = v[2] * d * 0.5 * k[i];
    const y = Math.max(botY, Math.min(topY * (0.94 + 0.06 * k[i]), v[1] * hh * k[i]));
    return [c[0] + x * cy - z * sy, c[1] + y - botY, c[2] + x * sy + z * cy];
  });
  for (const [a, b, e] of F) {
    const T = [P[a], P[b], P[e]], fc = mul(add(add(T[0], T[1]), T[2]), 1 / 3);
    let fn = norm(cross(sub(T[1], T[0]), sub(T[2], T[0])), [0, 0, 0]);
    if (len(fn) < 0.5) continue;
    if (dot(fn, sub(fc, [c[0], c[1] + hh * 0.3, c[2]])) < 0) fn = mul(fn, -1);
    m.face(texs[Math.floor(h01(fc, 7) * texs.length) % texs.length], T, fn, [[0, 0], [0, 0], [0, 0]], fn, 1);
  }
  return Math.max(...P.map((p) => p[1]));
}
/** rock_stack {size?:1 (width of the bottom rock), count?:1, sizes?:[w0, w1, ..] (bottom to top), shrink?:0.72, squash?:0.55 (height / width), offset?:0.12 (sideways wander), detail?:1|2, color?, color2?, seed?} */
export function rock_stack(a, ctx) {
  const notes = check(a, 'rock_stack');
  const seed = Number(a.seed ?? 1) | 0, rng = rngOf(seed, 'rock_stack');
  const size = numL(a.size, 1 * U, 'size', { gt: 0.02 * U }), n = count(a.count, 1, 1, 12, 'count');
  const shrink = Number(a.shrink ?? 0.72), squash = Number(a.squash ?? 0.55), off = Number(a.offset ?? 0.12), detail = count(a.detail, 1, 0, 2, 'detail');
  if (!(shrink > 0.2 && shrink <= 1.2)) throw new Error('rock_stack shrink must be 0.2..1.2 (each rock / the one below)');
  if (!(squash > 0.15 && squash <= 2)) throw new Error('rock_stack squash must be 0.15..2 (height / width of a rock)');
  const W = Array.isArray(a.sizes) ? a.sizes.map((x, i) => numL(x, 0, `sizes[${i}]`, { gt: 0 })) : Array.from({ length: n }, (_, i) => size * shrink ** i);
  const c0 = a.color ?? VEG_COLORS.rock, texs = [ctx.tex(shadeHex(c0, 0.86)), ctx.tex(c0), ctx.tex(a.color2 ?? shadeHex(c0, 1.12))];
  const m = new Mesh();
  let y = 0, x = 0, z = 0;
  for (const w of W) {
    const hh = w * squash * 0.5;
    const top = rock1(m, texs, [x, y - hh * 0.06, z], w, hh, w * (0.8 + 0.3 * rng()), rng, detail);
    y = top - hh * 0.12; x += (rng() - 0.5) * w * off; z += (rng() - 0.5) * w * off;
  }
  const b = m.bounds();
  m.bodyStats = { kind: 'rock_stack', rocks: W.length, h_m: m3(b.max[1] - b.min[1]), w_m: m3(b.max[0] - b.min[0]), triangles: m.triangles };
  return finish(m, notes);
}

/** tufts {points (outline) | r?:1 (a disc), density?:6 (tufts per m2), h?:0.35, w?:0.16 (tuft spread), blades?:5, color?, color2?, seed?} */
export function tufts(a, ctx) {
  const notes = check(a, 'tufts');
  const loop = a.points !== undefined ? outlineOf(a, 'tufts') : (() => { const r = numL(a.r, 1 * U, 'r', { gt: 0 }); return Array.from({ length: 24 }, (_, k) => [Math.cos((k / 24) * 2 * Math.PI) * r, Math.sin((k / 24) * 2 * Math.PI) * r]); })();
  const dens = Number(a.density ?? 6), h = numL(a.h, 0.35 * U, 'h', { gt: 0.01 * U }), w = numL(a.w, 0.16 * U, 'w', { gt: 0 }), nb = count(a.blades, 5, 1, 16, 'blades');
  if (!(dens > 0 && dens <= 200)) throw new Error('tufts density must be 0..200 tufts per square metre');
  const seed = Number(a.seed ?? 1) | 0, rng = rngOf(seed, 'tufts');
  const T = tones(a.color ?? VEG_COLORS.grass, a.color2 ?? shadeHex(a.color ?? VEG_COLORS.grass, 0.78), 3).map((c) => rampTex(ctx, 'leaf', c));
  const area = Math.abs(area2(loop)) / (U * U), want = Math.round(area * dens);
  if (want > 6000) throw new Error(`tufts: ${want} tufts is too many (${r3(area)} m2 x ${dens}); lower the density or split the outline`);
  const cell = U / Math.sqrt(dens), xs = loop.map((p) => p[0]), zs = loop.map((p) => p[1]);
  const m = new Mesh(), wind = (y) => clamp01(y / h);
  let n = 0;
  for (let x = Math.min(...xs) + cell / 2; x < Math.max(...xs); x += cell) for (let z = Math.min(...zs) + cell / 2; z < Math.max(...zs); z += cell) {
    const p = [x + (rng() - 0.5) * cell * 0.9, z + (rng() - 0.5) * cell * 0.9];
    if (!pointInPoly(loop, p[0], p[1])) continue;
    const tex = T[Math.floor(rng() * T.length)], hh = h * (0.7 + 0.5 * rng());
    for (let k = 0; k < nb; k++) {
      const ang = rng() * Math.PI * 2, lean = w * (0.3 + 0.7 * rng()), bx = p[0] + Math.cos(ang) * w * 0.15, bz = p[1] + Math.sin(ang) * w * 0.15;
      blade(m, tex, [bx, 0, bz], [bx + Math.cos(ang) * lean, hh * (0.75 + 0.25 * rng()), bz + Math.sin(ang) * lean], Math.max(0.004 * U, w * 0.09), rng() * 6, wind, hh);
    }
    n++;
  }
  m.bodyStats = { kind: 'tufts', tufts: n, area_m2: r3(area), triangles: m.triangles };
  return finish(m, notes);
}
