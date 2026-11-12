// Stepped layers on a plate (W3): plate {.., layers:[{inset, rise?, color?, side?, chamfer?, holes?}]}.
// Each layer is the previous outline pulled in by inset and raised by rise above the previous top (on both
// faces when the plate grows from its centre): stepped panels from one outline, the "light plate over a
// darker plate over the core" build-up of designed hard surface. Holes grow by the same inset, so a window
// keeps a stepped frame. General: weapon side plates, door and hatch frames, armour plates, consoles.
import { add, sub, cross, dot, len, norm } from './math.js';
import { num } from './args.js';
import { area2 } from '../poly2d.js';
import { collapseOffset, offsetFolds } from './offsetloop.js';

const fin = (x) => Number.isFinite(Number(x)) && x !== null && x !== '' && typeof x !== 'boolean';

/** Miter offset of a closed 2D loop: d > 0 pulls it inward (either winding); miter limited to 3 d. */
export function insetLoop2(P, d) {
  const N = P.length, s = area2(P) > 0 ? 1 : -1, out = [];
  for (let i = 0; i < N; i++) {
    const a = P[(i + N - 1) % N], b = P[i], c = P[(i + 1) % N];
    const e0 = [b[0] - a[0], b[1] - a[1]], e1 = [c[0] - b[0], c[1] - b[1]];
    const l0 = Math.hypot(...e0) || 1, l1 = Math.hypot(...e1) || 1;
    // left normal of a counter-clockwise run points inside
    const n0 = [(-e0[1] / l0) * s, (e0[0] / l0) * s], n1 = [(-e1[1] / l1) * s, (e1[0] / l1) * s];
    const k = 1 + n0[0] * n1[0] + n0[1] * n1[1];
    let mx = k > 1e-6 ? (n0[0] + n1[0]) / k : n0[0], my = k > 1e-6 ? (n0[1] + n1[1]) / k : n0[1];
    const ml = Math.hypot(mx, my);
    if (ml > 3) { mx *= 3 / ml; my *= 3 / ml; }
    out.push([b[0] + mx * d, b[1] + my * d]);
  }
  return out;
}
/**
 * insetLoop2 that never turns an edge inside out (K1): when the plain miter inset would reverse a short edge
 * (a layer inset larger than a chamfered corner or a dense curve can take), the edge's points merge instead and
 * the loop comes back with fewer points.
 */
export function insetLoopSafe2(P, d) {
  const plain = insetLoop2(P, d);
  const D = plain.map((q, i) => [q[0] - P[i][0], q[1] - P[i][1]]);
  if (!(d > 0) || !offsetFolds(P, D)) return plain;
  const ccw = area2(P) > 0, Q = ccw ? P : P.slice().reverse();
  const off = collapseOffset(Q, d);
  const out = [];
  Q.forEach((p, i) => { const q = [p[0] + off[i][0], p[1] + off[i][1]], l = out[out.length - 1]; if (!l || l[0] !== q[0] || l[1] !== q[1]) out.push(q); });
  while (out.length > 3 && out[0][0] === out[out.length - 1][0] && out[0][1] === out[out.length - 1][1]) out.pop();
  return ccw ? out : out.reverse();
}
/** Inset an outline given as plate points (2D on a plane, or 3D close to flat). */
function insetPoints(points, d, safe = true) {
  const inset2 = safe ? insetLoopSafe2 : insetLoop2; // one thickness per point keeps the point count
  if (points[0].length < 3) return inset2(points.map((p) => [Number(p[0]), Number(p[1])]), d);
  const P = points.map((p) => p.map(Number));
  let n = [0, 0, 0];
  for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; n = add(n, [(a[1] - b[1]) * (a[2] + b[2]), (a[2] - b[2]) * (a[0] + b[0]), (a[0] - b[0]) * (a[1] + b[1])]); }
  if (len(n) < 1e-12) throw new Error('plate layers: the outline has no area');
  n = norm(n);
  const u = norm(cross(Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], n)), v = cross(n, u), c = P[0];
  const L = inset2(P.map((p) => [dot(sub(p, c), u), dot(sub(p, c), v)]), d);
  return L.map(([x, y]) => add(c, add(u.map((q) => q * x), v.map((q) => q * y))));
}

/**
 * Round the corners of a closed 2D loop: r = one radius or one per point (0 = keep the corner sharp).
 * Each corner becomes an arc (about one point per 15 degrees of turn); a radius that would not fit is
 * reduced to fit the shorter neighbouring edge.
 */
export function roundLoop2(P, r) {
  const N = P.length, out = [];
  const R = Array.isArray(r) ? r.map(Number) : P.map(() => Number(r));
  for (let i = 0; i < N; i++) {
    const a = P[(i + N - 1) % N], b = P[i], c = P[(i + 1) % N];
    const ri = R[i] || 0;
    const la = Math.hypot(a[0] - b[0], a[1] - b[1]), lc = Math.hypot(c[0] - b[0], c[1] - b[1]);
    if (ri <= 0 || la < 1e-12 || lc < 1e-12) { out.push(b); continue; }
    const u1 = [(a[0] - b[0]) / la, (a[1] - b[1]) / la], u2 = [(c[0] - b[0]) / lc, (c[1] - b[1]) / lc];
    const cosT = Math.max(-1, Math.min(1, u1[0] * u2[0] + u1[1] * u2[1])), th = Math.acos(cosT);
    if (th < 1e-3 || Math.PI - th < 1e-3) { out.push(b); continue; } // straight or folded back: no corner
    let t = ri / Math.tan(th / 2);
    const tMax = 0.48 * Math.min(la, lc);
    if (t > tMax) t = tMax;
    const rr = t * Math.tan(th / 2);
    const p1 = [b[0] + u1[0] * t, b[1] + u1[1] * t], p2 = [b[0] + u2[0] * t, b[1] + u2[1] * t];
    const bis = [u1[0] + u2[0], u1[1] + u2[1]], bl = Math.hypot(...bis);
    const ctr = [b[0] + (bis[0] / bl) * (rr / Math.sin(th / 2)), b[1] + (bis[1] / bl) * (rr / Math.sin(th / 2))];
    const a1 = Math.atan2(p1[1] - ctr[1], p1[0] - ctr[0]);
    let a2 = Math.atan2(p2[1] - ctr[1], p2[0] - ctr[0]), d = a2 - a1;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    const n = Math.max(2, Math.ceil(Math.abs(d) / (Math.PI / 12) - 1e-9));
    for (let k = 0; k <= n; k++) { const ang = a1 + (d * k) / n; out.push([ctr[0] + Math.cos(ang) * rr, ctr[1] + Math.sin(ang) * rr]); }
  }
  return out;
}
/** Round an outline given as plate points (2D on a plane, or 3D close to flat). */
function roundPoints(points, r) {
  if (points[0].length < 3) return roundLoop2(points.map((p) => [Number(p[0]), Number(p[1])]), r);
  const P = points.map((p) => p.map(Number));
  let n = [0, 0, 0];
  for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; n = add(n, [(a[1] - b[1]) * (a[2] + b[2]), (a[2] - b[2]) * (a[0] + b[0]), (a[0] - b[0]) * (a[1] + b[1])]); }
  if (len(n) < 1e-12) throw new Error('plate round: the outline has no area');
  n = norm(n);
  const u = norm(cross(Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], n)), v = cross(n, u), c = P[0];
  const L = roundLoop2(P.map((p) => [dot(sub(p, c), u), dot(sub(p, c), v)]), r);
  return L.map(([x, y]) => add(c, add(u.map((q) => q * x), v.map((q) => q * y))));
}
/**
 * plate round:r | [r per point] (and round_holes:r): rounded corners on the outline (and the holes) before
 * the plate is built. -> the plate definition with the rounded points.
 */
export function roundedPlate(a) {
  if (a.round === undefined && a.round_holes === undefined) return a;
  const chk = (v, what) => { if (!(fin(v) && Number(v) >= 0) && !(Array.isArray(v) && v.every((x) => fin(x) && Number(x) >= 0))) throw new Error(`plate ${what} must be a radius >= 0 or one radius per point (0 = sharp corner)`); };
  const out = { ...a };
  delete out.round; delete out.round_holes;
  if (a.round !== undefined) {
    chk(a.round, 'round');
    if (Array.isArray(a.round) && a.round.length !== (a.points || []).length) throw new Error(`plate round: one radius per point (${(a.points || []).length} points, ${a.round.length} radii), or one number for every corner`);
    if (Array.isArray(a.t ?? a.thickness)) throw new Error('plate round needs one thickness t (a number), not one per point');
    if (!Array.isArray(a.points) || a.points.length < 3) throw new Error('plate round needs points (3 or more)');
    out.points = roundPoints(a.points, a.round);
  }
  const rh = a.round_holes ?? (typeof a.round === 'number' || typeof a.round === 'string' ? a.round : undefined);
  if (rh !== undefined && Array.isArray(a.holes)) { chk(rh, 'round_holes'); out.holes = a.holes.map((h) => roundPoints(h, rh)); }
  return out;
}

/** The plate parts of a layered plate: [base, layer 1, layer 2, ..] (each a plain plate definition). */
export function layerPlates(a) {
  const list = a.layers;
  if (!Array.isArray(list)) throw new Error('plate layers must be a list: [{inset, rise?, color?, side?, chamfer?}] (each layer the previous outline pulled in by inset and raised by rise)');
  const { layers, ...base } = a;
  const out = [base];
  const t0 = a.t ?? a.thickness ?? 0.05 * 32;
  const both = (a.grow ?? 'out') === 'center';
  let pts = a.points, holes = a.holes, tl = t0, prev = base;
  list.forEach((L, i) => {
    if (!L || typeof L !== 'object') throw new Error(`plate layers[${i}] must be {inset, rise?, color?, side?, chamfer?}`);
    const inset = num(L.inset ?? (Array.isArray(tl) ? Math.min(...tl) : tl) * 0.25, 1, `layers[${i}].inset`);
    const rise = num(L.rise ?? (Array.isArray(tl) ? Math.min(...tl) : tl) * 0.12, 1, `layers[${i}].rise`);
    if (inset <= 0 || rise <= 0) throw new Error(`plate layers[${i}]: inset and rise must be > 0 (inset pulls the layer in from the one below, rise lifts it above it)`);
    if (!Array.isArray(pts) || pts.length < 3 || pts.some((p) => !Array.isArray(p) || !p.every(fin))) throw new Error('plate layers need the plate points: [[u,v],..] on a plane or [[x,y,z],..]');
    pts = insetPoints(pts, inset, !Array.isArray(tl));
    holes = Array.isArray(L.holes) ? L.holes : Array.isArray(holes) ? holes.map((h) => insetPoints(h, -inset)) : undefined;
    const add2 = both ? 2 * rise : rise;
    tl = Array.isArray(tl) ? tl.map((t) => t + add2) : tl + add2;
    const lay = { ...prev, points: pts, t: tl, chamfer: L.chamfer ?? prev.chamfer, color: L.color ?? prev.color, texture: L.texture ?? (L.color !== undefined ? undefined : prev.texture), top: L.top ?? (L.color !== undefined ? undefined : prev.top), side: L.side ?? L.color ?? prev.side, holes };
    delete lay.thickness;
    if (!holes) delete lay.holes;
    // a layer that grows out sits on the layer below: it starts at the same face (base offset 0)
    out.push(lay);
    prev = lay;
  });
  return out;
}
