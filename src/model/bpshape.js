// Shaped blueprint parts (W3d): a drawn outline built as a faceted VOLUME instead of a constant-section slab.
// - profile: the cross-section across the depth, as stations (depth position + how far the outline's edges
//   are pulled in there, per edge direction: top / bottom / front / back of the drawing). Presets give
//   chamfered tops, wedges, crowned tops, hex / octagon bars, D-sections; per-edge sizes (a big chamfer on
//   the top edge, a small one on the bottom); each depth face (d0 / d1) its own profile (asymmetric parts).
// - taper: the depth scaled from one end of the outline to the other (narrower toward the muzzle).
// - intersect: the same id drawn in another view (top / front) trims the part to that outline too (exact
//   intersection by the robust boolean: a width that changes along the length, a cross-section).
// - placement helpers (faceDepthAt): the depth of a host part's actual outer face at a drawing point, used by
//   on / side / proud / sunk (parts sitting on a host), through_to (windows that reach an inner part) and
//   conforming decals.
// The builder (part type bp_shape) works in internal units; the blueprint side (stationsOf, normShape) in metres.

const fin = (x) => typeof x === 'number' && Number.isFinite(x);
export const mul = (a, s) => a.map((x) => x * s);
export const area2 = (P) => { let s = 0; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; };
const DIRS = ['top', 'bottom', 'front', 'back'];
export const PROFILES = ['chamfer', 'chamfer_top', 'chamfer_bottom', 'wedge', 'crowned', 'hex', 'octagon', 'd'];

// ---------- 2D helpers ----------
export function insideLoop(pt, P) {
  let c = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const a = P[i], b = P[j];
    if ((a[1] > pt[1]) !== (b[1] > pt[1]) && pt[0] < ((b[0] - a[0]) * (pt[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}
/** Distance from a point to a loop's boundary (unsigned). */
function edgeDist(pt, P) {
  let best = Infinity;
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length], e = [b[0] - a[0], b[1] - a[1]], l2 = e[0] * e[0] + e[1] * e[1] || 1e-18;
    const t = Math.max(0, Math.min(1, ((pt[0] - a[0]) * e[0] + (pt[1] - a[1]) * e[1]) / l2));
    best = Math.min(best, Math.hypot(pt[0] - a[0] - e[0] * t, pt[1] - a[1] - e[1] * t));
  }
  return best;
}
function crosses(P) {
  const n = P.length, cr = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    if (i === 0 && j === n - 1) continue;
    const a = P[i], b = P[(i + 1) % n], c = P[j], d = P[(j + 1) % n];
    const d1 = cr(c, d, a), d2 = cr(c, d, b), d3 = cr(a, b, c), d4 = cr(a, b, d);
    if (((d1 > 1e-12 && d2 < -1e-12) || (d1 < -1e-12 && d2 > 1e-12)) && ((d3 > 1e-12 && d4 < -1e-12) || (d3 < -1e-12 && d4 > 1e-12))) return true;
  }
  return false;
}
/** Half the narrowest width of an outline, roughly (2 area / perimeter). */
export function halfWidth(P) { let per = 0; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; per += Math.hypot(b[0] - a[0], b[1] - a[1]); } return (2 * Math.abs(area2(P))) / (per || 1); }
/**
 * Pull each edge of a loop into the solid by its own distance: edges facing +v by top, -v by bottom, +u by
 * front, -u by back (weights by the squared normal components, so a 45-degree edge takes half of each).
 * The loop runs with the solid on its left (outer counter-clockwise, holes clockwise). -> the new loop.
 */
export function offsetEdges(L, [top, bottom, front, back]) {
  const N = L.length, nr = [], d = [];
  for (let i = 0; i < N; i++) {
    const a = L[i], b = L[(i + 1) % N], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const n = [(b[1] - a[1]) / l, -(b[0] - a[0]) / l]; // right of the run = out of the solid
    nr.push(n);
    d.push(n[1] * n[1] * (n[1] > 0 ? top : bottom) + n[0] * n[0] * (n[0] > 0 ? front : back));
  }
  return L.map((p, j) => {
    const i = (j + N - 1) % N, n0 = nr[i], n1 = nr[j], d0 = d[i], d1 = d[j];
    if (!(d0 > 0) && !(d1 > 0)) return p.slice();
    const det = n0[0] * n1[1] - n0[1] * n1[0];
    let q;
    if (Math.abs(det) < 0.08) { const m = [n0[0] + n1[0], n0[1] + n1[1]], ml = Math.hypot(...m); q = ml < 1e-6 ? mul(n1, -d1) : mul(m, -Math.max(d0, d1) / ml); }
    else q = [(-d0 * n1[1] + d1 * n0[1]) / det, (-d1 * n0[0] + d0 * n1[0]) / det];
    const ql = Math.hypot(...q), cap = 3 * Math.max(d0, d1);
    if (ql > cap) q = mul(q, cap / ql);
    return [p[0] + q[0], p[1] + q[1]];
  });
}
export const loopOk = (Q, P) => Math.sign(area2(Q)) === Math.sign(area2(P)) && Math.abs(area2(Q)) > Math.abs(area2(P)) * 0.03 && !crosses(Q);

// ---------- profile (metres, blueprint side) ----------
/** One edge spec -> a curve [[s, inset], ..] (s = distance in from the depth face, ascending; inset 0 at the end). */
function edgeCurve(e, where) {
  if (e === undefined || e === null || e === 0 || e === false) return null;
  if (fin(e)) { if (e < 0) throw new Error(`${where} must be >= 0 metres`); return [[0, e], [e, 0]]; }
  if (Array.isArray(e)) {
    if (e.length < 2 || e.some((r) => !Array.isArray(r) || !fin(r[0]) || !fin(r[1]) || r[0] < 0 || r[1] < 0)) throw new Error(`${where} as a curve must be [[s, inset], ..] (s = metres in from the depth face, ascending; inset metres)`);
    const c = e.map((r) => [r[0], r[1]]).sort((a, b) => a[0] - b[0]);
    if (c[c.length - 1][1] !== 0) c.push([c[c.length - 1][0] + 1e-6, 0]);
    return c;
  }
  if (typeof e === 'object') {
    const w = e.w ?? e.inset, h = e.h ?? e.depth ?? w, n = e.n ?? 1;
    if (!fin(w) || w < 0 || !fin(h) || h <= 0 || !fin(n) || n < 1 || n > 12) throw new Error(`${where} must be a size (metres), {w, h?, n?} (w = how far the edge is pulled in, h = how deep along the depth, n = facets of a rounded edge 1..12) or a curve [[s, inset], ..]`);
    if (!(w > 0)) return null;
    const k = Math.round(n);
    if (k <= 1) return [[0, w], [h, 0]];
    // quarter circle (as the plate's rounded rim): s = h (1 - sin th), inset = w (1 - cos th), th from 90 to 0 degrees
    return Array.from({ length: k + 1 }, (_, i) => { const th = (Math.PI / 2) * (1 - i / k); return [h * (1 - Math.sin(th)), w * (1 - Math.cos(th))]; });
  }
  throw new Error(`${where} must be a size in metres, {w, h?, n?} or a curve [[s, inset], ..]`);
}
/**
 * Path profile -> a normalised record {faces:{d0:{dir: curve|null}, d1:{..}}} or {stations:[[f, [t,b,f,bk]]]}.
 * t = depth thickness, hw = half the outline's narrowest width, bevel = the path's small default edge.
 */
export function normProfile(raw, where, t, hw, bevel = 0) {
  if (raw === undefined || raw === null || raw === false) return null;
  const W = `${where}: profile`;
  if (Array.isArray(raw)) { // explicit stations [[f, inset | {top, bottom, front, back}], ..]
    if (raw.length < 2) throw new Error(`${W} as stations needs 2 or more [f, inset] rows (f = 0..1 across the depth, 0 = the d0 face)`);
    const rows = raw.map((r, i) => {
      if (!Array.isArray(r) || !fin(r[0]) || r[0] < 0 || r[0] > 1) throw new Error(`${W}[${i}] must be [f, inset] with f 0..1 (across the depth) and inset metres or {top, bottom, front, back}`);
      const v = r[1];
      const ins = fin(v) ? [v, v, v, v] : v && typeof v === 'object' ? DIRS.map((k) => (v[k] === undefined ? 0 : v[k])) : null;
      if (!ins || ins.some((x) => !fin(x) || x < 0)) throw new Error(`${W}[${i}][1] must be an inset >= 0 (metres) or {top, bottom, front, back}`);
      return [r[0], ins];
    }).sort((a, b) => a[0] - b[0]);
    return { stations: rows };
  }
  const o = typeof raw === 'string' ? { shape: raw } : raw;
  if (!o || typeof o !== 'object') throw new Error(`${W} must be a preset (${PROFILES.join(', ')}), {shape?, size?, top?, bottom?, front?, back?, d0?, d1?} or stations [[f, inset], ..]`);
  const shape = o.shape === undefined ? null : String(o.shape).replace(/-/g, '_').toLowerCase().replace(/^d_section$/, 'd');
  if (shape !== null && !PROFILES.includes(shape)) throw new Error(`${W} shape "${o.shape}" is not a preset; presets: ${PROFILES.join(', ')} (or give top / bottom / front / back sizes)`);
  if (o.size !== undefined && (!fin(o.size) || o.size <= 0)) throw new Error(`${W} size must be > 0 metres`);
  const b = bevel > 0 ? bevel : null;
  const c = (dflt) => o.size ?? dflt;
  let base = { top: b, bottom: b, front: b, back: b }, d0 = null, d1 = null;
  switch (shape) {
    case 'chamfer': { const s = c(Math.min(0.3 * t, 0.3 * hw)); base = { top: s, bottom: s, front: s, back: s }; break; }
    case 'chamfer_top': base.top = c(Math.min(0.45 * t, 0.35 * hw)); break;
    case 'chamfer_bottom': base.bottom = c(Math.min(0.45 * t, 0.35 * hw)); break;
    case 'wedge': base.top = { w: c(0.5 * hw), h: 0.45 * t }; break;
    case 'crowned': base.top = { w: c(Math.min(0.35 * hw, 0.5 * t)), h: 0.5 * t, n: 3 }; break;
    case 'hex': { const s = c(0.289 * t); base.top = { w: s, h: t / 2 }; base.bottom = { w: s, h: t / 2 }; break; }
    case 'octagon': { const s = c(0.293 * t); base.top = s; base.bottom = s; break; }
    case 'd': { const s = c(Math.min(0.45 * hw, t)); d1 = { top: { w: s, h: t, n: 4 }, bottom: { w: s, h: t, n: 4 } }; d0 = { top: b, bottom: b }; break; }
    default: break;
  }
  for (const k of DIRS) if (o[k] !== undefined) base[k] = o[k];
  const faceOf = (over, name) => {
    if (over === false) return Object.fromEntries(DIRS.map((k) => [k, null]));
    const m = { ...base, ...(over && typeof over === 'object' ? over : {}) };
    return Object.fromEntries(DIRS.map((k) => [k, edgeCurve(m[k], `${W} ${name}.${k}`)]));
  };
  for (const k of ['d0', 'd1']) if (o[k] !== undefined && o[k] !== false && (typeof o[k] !== 'object' || Array.isArray(o[k]))) throw new Error(`${W} ${k} must be false (a flat face) or {top?, bottom?, front?, back?}`);
  const faces = { d0: faceOf(o.d0 ?? d0, 'd0'), d1: faceOf(o.d1 ?? d1, 'd1') };
  return { faces };
}
const interp = (curve, s) => {
  if (!curve || s < -1e-12) return 0;
  for (let i = 0; i + 1 < curve.length; i++) {
    const [s0, v0] = curve[i], [s1, v1] = curve[i + 1];
    if (s <= s1 + 1e-12) return s1 - s0 < 1e-12 ? v1 : v0 + ((v1 - v0) * (s - s0)) / (s1 - s0);
  }
  return 0;
};
/** A normalised profile on depth [d0, d1] -> stations [[x, top, bottom, front, back], ..] (x ascending, metres). */
export function profileStations(prof, depth) {
  const [d0, d1] = depth, t = d1 - d0;
  if (!prof) return [[d0, 0, 0, 0, 0], [d1, 0, 0, 0, 0]];
  if (prof.stations) return prof.stations.map(([f, ins]) => [d0 + f * t, ...ins]);
  const xs = [d0, d1];
  for (const [face, sgn, x0] of [['d0', 1, d0], ['d1', -1, d1]]) for (const k of DIRS) for (const [s] of prof.faces[face][k] ?? []) if (s > 0 && s < t) xs.push(x0 + sgn * s);
  xs.sort((a, b) => a - b);
  const X = xs.filter((x, i) => i === 0 || x - xs[i - 1] > 1e-7);
  return X.map((x) => [x, ...DIRS.map((k) => Math.max(interp(prof.faces.d0[k], x - d0), interp(prof.faces.d1[k], d1 - x)))]);
}
/** Taper [s0, s1] (depth scale at the outline's back and front end) -> s(u), or null. */
export function taperFn(taper, pts) {
  if (!taper) return null;
  const us = pts.map((q) => q[0]), u0 = Math.min(...us), u1 = Math.max(...us);
  const T = taperStations(taper);
  return (u) => { const f = u1 - u0 > 1e-12 ? Math.max(0, Math.min(1, (u - u0) / (u1 - u0))) : 0; return taperAt(T, f); };
}
/** T2 (L10): taper stations [[f 0..1, s], ..]: [s0, s1] = linear; [s0, s1, s2, ..] = evenly spaced, smooth; {at:[[f, s], ..]}. */
export function taperStations(taper) {
  if (Array.isArray(taper)) return taper.map((s, i) => [taper.length > 1 ? i / (taper.length - 1) : 0, s]);
  return taper.at.slice().sort((a, b) => a[0] - b[0]);
}
/** The scale at f: linear for two stations, a monotone smooth curve (Catmull-Rom, clamped to the neighbours) for more. */
export function taperAt(T, f) {
  if (T.length === 1) return T[0][1];
  if (f <= T[0][0]) return T[0][1];
  if (f >= T[T.length - 1][0]) return T[T.length - 1][1];
  let i = 0;
  while (i + 2 < T.length && f > T[i + 1][0]) i++;
  const [f0, s0] = T[i], [f1, s1] = T[i + 1], t = (f - f0) / Math.max(1e-12, f1 - f0);
  if (T.length === 2) return s0 + (s1 - s0) * t;
  const sp = i > 0 ? T[i - 1][1] : s0, sn = i + 2 < T.length ? T[i + 2][1] : s1;
  const m0 = (s1 - sp) / 2, m1 = (sn - s0) / 2, t2 = t * t, t3 = t2 * t;
  const v = (2 * t3 - 3 * t2 + 1) * s0 + (t3 - 2 * t2 + t) * m0 + (-2 * t3 + 3 * t2) * s1 + (t3 - t2) * m1;
  return Math.max(Math.min(s0, s1), Math.min(Math.max(s0, s1), v));
}
/** A taper that is not a straight line in u (more than two stations). */
export const taperCurved = (taper) => !!taper && (!Array.isArray(taper) || taper.length > 2);

// ---------- host faces (placement, through_to, conforming decals; metres) ----------
/** Station loops of a path (outer only), cached on the path. */
function stationLoops(p) {
  if (p._loops) return p._loops;
  let P = p.pts; if (area2(P) < 0) P = P.slice().reverse();
  const S = profileStations(p.profile, p.depth);
  p._loops = S.map(([x, ...ins]) => { const Q = offsetEdges(P, ins); return [x, loopOk(Q, P) ? Q : P]; });
  return p._loops;
}
/** The v extent above the axis of a revolved outline at u (its radius there), or 0. */
function radiusAt(p, u, axis) {
  let r = 0;
  const P = p.pts;
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length];
    if ((a[0] - u) * (b[0] - u) > 0 || a[0] === b[0]) { if (a[0] === u) r = Math.max(r, a[1] - axis); continue; }
    const v = a[1] + ((b[1] - a[1]) * (u - a[0])) / (b[0] - a[0]);
    r = Math.max(r, v - axis);
  }
  return r;
}
/**
 * The depth of a host path's outer face at drawing point [u, v] on the + (sign 1) or - (sign -1) side, metres;
 * null when the point is off the host. Knows plain slabs (and their steps), shaped parts (profile, taper) and
 * revolved parts.
 */
export function faceDepthAt(host, [u, v], sign = 1) {
  if (!insideLoop([u, v], host.pts) || (host.holes || []).some((h) => insideLoop([u, v], h))) return null;
  const mid = (host.depth[0] + host.depth[1]) / 2;
  if (host.revolve) {
    const vs = host.pts.map((q) => q[1]), axis = host.revolve.axis ?? (Math.min(...vs) + Math.max(...vs)) / 2;
    const r = radiusAt(host, u, axis), dv = v - axis;
    if (!(r > Math.abs(dv))) return null;
    return mid + sign * Math.sqrt(r * r - dv * dv);
  }
  const sc = taperFn(host.taper, host.pts)?.(u) ?? 1;
  if (host.profile) {
    const L = stationLoops(host), order = sign > 0 ? L.slice().reverse() : L;
    let prev = null;
    for (const [x, Q] of order) {
      if (insideLoop([u, v], Q)) {
        let xx = x;
        if (prev) { const din = edgeDist([u, v], Q), dout = edgeDist([u, v], prev[1]); xx = x + ((prev[0] - x) * din) / (din + dout || 1); }
        return mid + (xx - mid) * sc;
      }
      prev = [x, Q];
    }
    return null;
  }
  let f = sign > 0 ? host.depth[1] : host.depth[0];
  if (host.steps) { // raised plate steps (each pulled in by its inset, raised by its rise)
    let inset = 0;
    for (const s of host.steps) { inset += s.inset; if (edgeDist([u, v], host.pts) >= inset) f += sign * (s.rise ?? (host.depth[1] - host.depth[0]) * 0.12); }
  }
  return mid + (f - mid) * sc;
}

// ---------- blueprint fields (metres) ----------
const SIDES = { '+': 1, right: 1, '-': -1, left: -1, both: 0 };
/**
 * T2 (L8): the plane d = a + b u + c v (signed depth) through a host's face under an outline: least squares over a grid
 * of points inside the outline (and its corners). -> {a, b, c, rms} | null (fewer than 3 points over the host).
 */
export function facePlane(host, P, s) {
  const bb = bboxOf(P), Q = [...P];
  for (let i = 0; i <= 8; i++) for (let j = 0; j <= 8; j++) { const q = [bb[0] + ((bb[2] - bb[0]) * (i + 0.5)) / 9, bb[1] + ((bb[3] - bb[1]) * (j + 0.5)) / 9]; if (insideLoop(q, P)) Q.push(q); }
  const S = Q.map((q) => [q, faceDepthAt(host, q, s)]).filter(([, d]) => d !== null);
  if (S.length < 3) return null;
  const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], r = [0, 0, 0];
  for (const [[u, v], d] of S) { const x = [1, u, v]; for (let i = 0; i < 3; i++) { r[i] += x[i] * d; for (let j = 0; j < 3; j++) M[i][j] += x[i] * x[j]; } }
  const det = (A) => A[0][0] * (A[1][1] * A[2][2] - A[1][2] * A[2][1]) - A[0][1] * (A[1][0] * A[2][2] - A[1][2] * A[2][0]) + A[0][2] * (A[1][0] * A[2][1] - A[1][1] * A[2][0]);
  const D = det(M);
  if (Math.abs(D) < 1e-18) return null;
  const sol = [0, 1, 2].map((k) => det(M.map((row, i) => row.map((x, j) => (j === k ? r[i] : x)))) / D);
  const rms = Math.sqrt(S.reduce((acc, [[u, v], d]) => acc + (sol[0] + sol[1] * u + sol[2] * v - d) ** 2, 0) / S.length);
  return { a: sol[0], b: sol[1], c: sol[2], rms };
}

/** Shape and placement fields of one raw path (types only; resolved by resolveShapes once every view is read). */
export function shapeFields(p, where) {
  const out = {};
  if (p.profile !== undefined && p.profile !== null && p.profile !== false && p.op !== 'groove') out._profile = p.profile; // a groove's profile is "v" | "u"
  if (p.taper !== undefined && p.taper !== null) {
    const t = fin(p.taper) ? [1, p.taper] : p.taper;
    const okS = (x) => fin(x) && x > 0 && x <= 4;
    const good = Array.isArray(t) ? t.length >= 2 && t.length <= 16 && t.every(okS) : !!t && typeof t === 'object' && Array.isArray(t.at) && t.at.length >= 2 && t.at.every((q) => Array.isArray(q) && q.length === 2 && fin(q[0]) && q[0] >= 0 && q[0] <= 1 && okS(q[1]));
    if (!good) throw new Error(`${where}: taper must be [s_back, s_front] (the depth scaled at the outline's -u and +u ends, factors 0..4; one number s = [1, s]), [s0, s1, s2, ..] (evenly spaced along u, a smooth curve) or {at:[[f 0..1, s], ..]}`);
    out.taper = t;
  }
  if (p.intersect !== undefined && p.intersect !== null) {
    const L = Array.isArray(p.intersect) ? p.intersect : [p.intersect];
    if (!L.length || L.some((v) => !['side', 'top', 'front'].includes(v))) throw new Error(`${where}: intersect must be "top", "front", "side" or a list of them (the same id drawn in that view trims this part)`);
    out.intersect = L;
    if (p.intersect_method !== undefined && p.intersect_method !== 'clip' && p.intersect_method !== 'boolean') throw new Error(`${where}: intersect_method must be "clip" (default: plane clips with caps, fast) or "boolean" (the robust mesh boolean)`);
    if (p.intersect_method === 'boolean') out.fit_method = 'boolean'; // Z1 (L10)
  }
  for (const k of ['on', 'through_to']) if (p[k] !== undefined && (typeof p[k] !== 'string' || !p[k])) throw new Error(`${where}: ${k} must be a path id in the same view`);
  if (p.side !== undefined && !(p.side in SIDES)) throw new Error(`${where}: side must be "+" | "right" (the +depth face), "-" | "left" or "both"`);
  for (const k of ['proud', 'sunk', 'standoff']) if (p[k] !== undefined && (!fin(p[k]) || p[k] < 0)) throw new Error(`${where}: ${k} must be >= 0 metres`);
  if (p.on === undefined && p.through_to === undefined && (p.side !== undefined || p.proud !== undefined || p.sunk !== undefined || p.standoff !== undefined)) throw new Error(`${where}: proud / sunk / standoff place a part on a host: add on:"<host path id>" (side alone moves a part with a lateral span: x:[x0, x1] + side:"left"|"right"|"both")`);
  if (p._on && typeof p._on === 'object' && typeof p._on.on === 'string') { // a stamp instance's path: shifted onto the host face at the anchor
    if (p._on.side !== undefined && !(p._on.side in SIDES)) throw new Error(`${where}: side must be "+" | "right", "-" | "left" or "both"`);
    out._place = { stamp: true, on: p._on.on, side: p._on.side, sunk: p._on.sunk, at: p._on.at };
    return out;
  }
  if (p.tilt !== undefined && typeof p.tilt !== 'boolean') throw new Error(`${where}: tilt must be true (the part follows the slope of its host's face) or false`);
  if (p.on !== undefined || p.through_to !== undefined) out._place = { on: p.on, through_to: p.through_to, side: p.side, proud: p.proud, sunk: p.sunk, standoff: p.standoff, tilt: p.tilt === true, w: fin(p.depth) ? p.depth : Array.isArray(p.depth) && fin(p.depth[0]) && fin(p.depth[1]) ? p.depth[1] - p.depth[0] : undefined };
  return out;
}
const bboxOf = (P) => { const u = P.map((q) => q[0]), v = P.map((q) => q[1]); return [Math.min(...u), Math.min(...v), Math.max(...u), Math.max(...v)]; };
const AXN = { side: { u: 'z', v: 'y', d: 'x' }, top: { u: 'z', v: 'x', d: 'y' }, front: { u: 'x', v: 'y', d: 'z' } };
/** The extent of a path along a model axis ('x' | 'y' | 'z'), metres. */
function extentOf(p, view, axis) {
  const A = AXN[view], b = bboxOf(p.pts);
  if (A.u === axis) return [b[0], b[2]];
  if (A.v === axis) return [b[1], b[3]];
  return p.depth;
}
const centroid = (P) => { let a = 0, x = 0, y = 0; for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length], c = p[0] * q[1] - q[0] * p[1]; a += c; x += (p[0] + q[0]) * c; y += (p[1] + q[1]) * c; } return Math.abs(a) < 1e-14 ? P[0] : [x / (3 * a), y / (3 * a)]; };
/**
 * After every view is normalised: intersect partners (marked shaper; a depth from the part's extent when they
 * have none), placed depths (on / side / proud / sunk), through_to depths (cuts and pockets), then the profiles
 * (they need the final depth). Mutates the paths.
 */
export function resolveShapes(views) {
  const find = (v, id) => (views[v] ?? []).find((q) => q.id === id && q.op === 'add');
  const W = (v, p) => `views.${v} "${p.id}"`;
  for (const [v, P] of Object.entries(views)) for (const p of P) {
    if (!p.intersect) continue;
    if (p.op !== 'add' && p.op !== 'cut') throw new Error(`${W(v, p)}: intersect is for add and cut paths`);
    p.fit = p.intersect.map((w) => {
      if (w === v) throw new Error(`${W(v, p)}: intersect names its own view; name another view (top, front or side)`);
      const q = find(w, p.id);
      if (!q) throw new Error(`${W(v, p)}: intersect "${w}" needs a path with the same id "${p.id}" (op add) in the ${w} view`);
      q.shaper = true;
      return { q, w };
    });
  }
  const prof = (v, p) => { if (p._profile !== undefined && p.depth) { p.profile = normProfile(p._profile, W(v, p), p.depth[1] - p.depth[0], halfWidth(p.pts), p.bevel); delete p._profile; } };
  const busy = new Set();
  const place = (v, p) => {
    if (!p._place) return;
    if (busy.has(p)) throw new Error(`${W(v, p)}: on / through_to go round in a circle; one of the parts must have a plain depth`);
    busy.add(p);
    const pl = p._place;
    const sideOf = (host) => (pl.side !== undefined ? SIDES[pl.side] : Math.abs(host.depth[0] + host.depth[1]) < 1e-6 || host.mirror ? 0 : Math.sign(host.depth[0] + host.depth[1]) || 1);
    const c = centroid(p.pts), samples = [c, ...p.pts];
    if (pl.stamp) { // the whole stamp moves as one: depth 0 of the stamp onto the host face at the anchor
      const host = find(v, pl.on);
      if (!host) throw new Error(`${W(v, p)}: the stamp's on "${pl.on}" is not an add path in the ${v} view`);
      place(v, host); prof(v, host);
      const s0 = sideOf(host), s = s0 === 0 ? 1 : s0;
      if (s0 === 0 && Math.abs(host.depth[0] + host.depth[1]) > 1e-6) throw new Error(`${W(v, p)}: side "both" needs a host centred on depth 0; give the stamp side "+" or "-"`);
      const f = faceDepthAt(host, pl.at, s) ?? faceDepthAt(host, c, s);
      if (f === null) throw new Error(`${W(v, p)}: the stamp's anchor is not over its host "${pl.on}"; move at inside the host's outline`);
      const off = s * f - (pl.sunk ?? 0);
      p.depth = s > 0 ? [p.depth[0] + off, p.depth[1] + off] : [-(p.depth[1] + off), -(p.depth[0] + off)];
      if (s0 === 0) p.mirror = true;
      p.host = host.id; p._place = null; busy.delete(p);
      return;
    }
    if (pl.on !== undefined) {
      const host = find(v, pl.on);
      if (!host || host === p) throw new Error(`${W(v, p)}: on "${pl.on}" is not another add path in the ${v} view`);
      place(v, host); prof(v, host);
      const s0 = sideOf(host), s = s0 === 0 ? 1 : s0;
      if (s0 === 0 && Math.abs(host.depth[0] + host.depth[1]) > 1e-6) throw new Error(`${W(v, p)}: side "both" needs a host centred on depth 0; use side "+" here and side "-" on a copy of the path`);
      const ys = samples.map((q) => faceDepthAt(host, q, s)).filter((x) => x !== null).map((x) => s * x);
      if (!ys.length) throw new Error(`${W(v, p)}: not over its host "${pl.on}" in the drawing; move it inside the host's outline (or name the host it sits on)`);
      const lo = Math.min(...ys), hi = Math.max(...ys);
      // T2 (L8): tilt:true = the part follows the host face's slope (a plane fitted to the face under its outline)
      if (pl.tilt && !p.revolve && p.op === 'add') {
        const fit = facePlane(host, p.pts, s);
        if (fit) {
          const w = pl.proud ?? pl.w ?? 0.003, emb = 0.0005;
          p.tilt = { b: fit.b, c: fit.c, a: fit.a + s * (w / 2 - emb / 2 - (pl.sunk ?? 0)), t: w + emb, s, rms: fit.rms };
        }
      }
      let a, b;
      if (p.revolve) { const R = p.depth ? (p.depth[1] - p.depth[0]) / 2 : 0, m = hi + (pl.proud ?? 0) - (pl.sunk ?? 0); a = m - R; b = m + R; }
      else if (p.op === 'cut') { b = hi + 0.01; a = lo - (pl.sunk ?? pl.w ?? 0.003); }
      else if (pl.standoff > 0) { a = hi + pl.standoff; b = a + (pl.proud ?? pl.w ?? 0.003); } // HS1: stands off the face by a gap
      else { b = hi + (pl.proud ?? pl.w ?? 0.003) - (pl.sunk ?? 0); a = Math.min(lo - 0.0005, b - 0.0005); }
      p.depth = s > 0 ? [a, b] : [-b, -a];
      if (s0 === 0) p.mirror = true;
      p.host = host.id;
    }
    if (pl.through_to !== undefined) {
      const t = find(v, pl.through_to);
      if (!t || t === p) throw new Error(`${W(v, p)}: through_to "${pl.through_to}" is not another add path in the ${v} view`);
      place(v, t); prof(v, t);
      const s0 = sideOf(t), s = s0 === 0 ? 1 : s0;
      const tf = s * (faceDepthAt(t, c, s) ?? (s > 0 ? t.depth[1] : t.depth[0]));
      if (p.op === 'cut') {
        const outer = Math.max(tf, ...(views[v] ?? []).filter((q) => q.op === 'add' && q.depth).map((q) => Math.max(s * q.depth[0], s * q.depth[1]))) + 0.01;
        p.depth = s > 0 ? [tf + 0.0005, outer] : [-outer, -(tf + 0.0005)];
        if (s0 === 0) p.mirror = true;
      } else if (p.pocket) {
        if (!p.depth) throw new Error(`${W(v, p)}: needs its own depth (the pocket is cut into it)`);
        const hf = s * (faceDepthAt(p, c, s) ?? (s > 0 ? p.depth[1] : p.depth[0]));
        if (!(hf - tf > 0.001)) throw new Error(`${W(v, p)}: pocket through_to "${pl.through_to}": that part's face is not below this one's (${+hf.toFixed(4)} vs ${+tf.toFixed(4)} m)`);
        p.pocket = { ...p.pocket, depth: hf - tf - 0.0005 };
      } else throw new Error(`${W(v, p)}: through_to is for cut paths (a window down to that part) and pockets (pocket:{inset} + through_to)`);
    }
    p._place = null;
    busy.delete(p);
  };
  for (const [v, P] of Object.entries(views)) for (const p of P) place(v, p);
  for (const [v, P] of Object.entries(views)) for (const p of P) for (const f of p.fit ?? []) if (!f.q.depth) {
    const e = extentOf(p, v, AXN[f.w].d), pad = 0.05 * (e[1] - e[0] || 1);
    f.q.depth = [e[0] - pad, e[1] + pad];
  }
  for (const [v, P] of Object.entries(views)) for (const p of P) if (!p.depth) throw new Error(`${W(v, p)}: needs depth:[d0, d1] (or on:"<host id>" to sit on a host)`);
  for (const [v, P] of Object.entries(views)) for (const p of P) prof(v, p);
}
/** A shaped path (profile / taper / intersect) -> a bp_shape part (metres). ptsOf / holesOf = the outline after gap. */
export function shapePart(p, view, ptsOf, holesOf) {
  const part = { type: 'bp_shape', view, points: ptsOf(p), depth: p.depth.slice(), stations: profileStations(p.profile, p.depth), tag: p.id };
  const H = holesOf(p);
  if (H.length) part.holes = H;
  if (p.taper) part.taper = Array.isArray(p.taper) ? p.taper.slice() : { at: p.taper.at.map((q) => q.slice()) };
  if (p.fit) part.fit = p.fit.map(({ q, w }) => ({ view: w, points: ptsOf(q), ...(holesOf(q).length ? { holes: holesOf(q) } : {}), depth: q.depth.slice(), stations: profileStations(q.profile, q.depth), ...(q.taper ? { taper: Array.isArray(q.taper) ? q.taper.slice() : { at: q.taper.at.map((x) => x.slice()) } } : {}) }));
  if (p.fit && p.fit_method) part.fit_method = p.fit_method;
  if (p.shade === 'smooth') Object.assign(part, { hard: false, normals: 'smooth', crease: p.crease ?? 40 });
  else if (p.shade === 'flat') part.normals = 'flat';
  return part;
}
