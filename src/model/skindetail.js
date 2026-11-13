// Hull skin detail (V3d): real depth on curved and faceted skins from blueprint layer paths (build_hull layers).
// Every detail follows the skin under its outline: the outline is triangulated, split until no edge is longer than
// the layer step, and each point is projected onto the skin along the view axis (the skin point q and its normal n).
//   cut     -> a sunk recess: walls, a floor sink m below the skin (the path's material, default dark), an optional
//              chamfered rim (chamfer m); subtracted from the hull with the robust boolean, so the facets around it stay
//   cut + slats:{n, w?, dir?:"u"|"v", material?}  -> a vent / intake: the recess with n bars standing in it
//   cut + glaze:{frame?, inset?, material?} (or material "glass") -> framed glazing: a deep recess (the interior
//              volume), a glass panel inset below the skin and a frame ring around it
//   add     -> a plate with real thickness t, a bevelled top rim (bevel), shrunk by gap/2 (a visible shadow gap to the
//              next plate), steps:[{inset, rise?, material?}] = raised steps on it
//   groove  -> a seam channel along the path (closed loop, or open:true = a polyline): V (default) or U profile,
//              w wide, sink deep
// All lengths are metres (the blueprint's units); k = internal units per metre.
import { Mesh } from './mesh.js';
import { soupOf, TriBVH, triNormal, attrsAt } from '../meshkit.js';
import { triangulateShape, area2 } from '../poly2d.js';
import { insetLoop2 } from './layers.js';
import { loopPoints, VIEW_AXES } from './bpread.js';
import { uvFace } from './faces.js';
import { robustBoolean } from '../meshbool.js';
import { skinPieces, pieceSolid } from './skinclip.js';

const fin = (x) => typeof x === 'number' && Number.isFinite(x);
const add3 = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul3 = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit3 = (a) => { const l = Math.hypot(a[0], a[1], a[2]); return l > 1e-12 ? mul3(a, 1 / l) : null; };

/** A ray caster onto a mesh along a view axis. -> cast(dep [d0, d1] metres, sgn) -> hit(uv metres) -> {q, n} | null */
export function skinCaster(mesh, view, k) {
  const ax = VIEW_AXES[view];
  const S = soupOf(mesh);
  const bvh = new TriBVH(S.P, S.T);
  return (dep, sgn) => {
    const dir = [0, 0, 0]; dir[ax.d] = sgn;
    const len = Math.abs(dep[1] - dep[0]) * k + 1.0 * k;
    const startD = sgn < 0 ? Math.max(dep[0], dep[1]) * k + 0.5 * k : Math.min(dep[0], dep[1]) * k - 0.5 * k;
    const cache = new Map();
    const hit = (uv) => {
      const key = `${uv[0].toFixed(6)},${uv[1].toFixed(6)}`;
      if (cache.has(key)) return cache.get(key);
      const org = [0, 0, 0]; org[ax.u] = uv[0] * k; org[ax.v] = uv[1] * k; org[ax.d] = startD;
      let best = Infinity, bt = -1;
      bvh.ray(org, dir, len, (tri, tt) => { if (tt < best) { best = tt; bt = tri; } });
      let r = null;
      if (bt >= 0) {
        let g = unit3(triNormal(S.P, S.T, bt)) || mul3(dir, -1);
        if (dot3(g, dir) > 0) g = mul3(g, -1);
        const q = add3(org, mul3(dir, best));
        let n = attrsAt(S, bt, q).n;
        n = n && n.every(Number.isFinite) ? unit3(n) : null;
        if (!n || dot3(n, g) < 0.3) n = g;
        r = { q, n };
      }
      cache.set(key, r);
      return r;
    };
    hit.dir = dir; hit.ax = ax;
    return hit;
  };
}

/**
 * A 2D sheet over an outline (+ holes): ear-clipped, then split 1-to-4 (every edge at its midpoint, so shared edges
 * stay shared) `levels` times or until no edge is longer than g. -> {V, T (counter-clockwise), rings (outer CCW, holes
 * CW, every outline point and the midpoints on it, in order), levels}
 * Y3: with ad = {flat(A, B) -> true when the skin is flat along the 2D edge A-B, plan?: Map} only the edges the skin
 * bends under are split (a triangle with 1 / 2 / 3 split edges becomes 2 / 3 / 4), so a detail on a flat face costs
 * triangles in proportion to its outline, not to its area. plan carries the outline's split choices to a second sheet
 * over an inset of the same outline (a bevelled top), so the two rims keep matching point for point.
 */
export function sheet2(outer, holes, g, levels, ad) {
  const O = area2(outer) < 0 ? outer.slice().reverse() : outer.slice();
  const H = holes.map((h) => (area2(h) > 0 ? h.slice().reverse() : h.slice()));
  const V = [], key = new Map();
  const id = (p) => { const s = `${p[0].toFixed(7)},${p[1].toFixed(7)}`; let i = key.get(s); if (i === undefined) { i = V.length; V.push([p[0], p[1]]); key.set(s, i); } return i; };
  const rings = [O.map(id), ...H.map((h) => h.map(id))];
  const { pts, tris } = triangulateShape({ outer: O, holes: H });
  let T = tris.map((t) => t.map((i) => id(pts[i]))).filter(([a, b, c]) => a !== b && b !== c && a !== c);
  let L = levels;
  if (L === undefined) {
    let e = 0;
    for (const t of T) for (let q = 0; q < 3; q++) { const A = V[t[q]], B = V[t[(q + 1) % 3]]; e = Math.max(e, Math.hypot(A[0] - B[0], A[1] - B[1])); }
    L = 0;
    while (e > g && L < 6 && T.length * 4 ** (L + 1) <= 60000) { e /= 2; L++; }
  }
  const pk = (a, b) => (a < b ? `${a}_${b}` : `${b}_${a}`);
  // the outline edges by a name that does not depend on the coordinates (ring : corner : path of halves)
  const names = ad ? rings.map((R, r) => R.map((_, i) => `${r}:${i}:`)) : null;
  for (let l = 0; l < L; l++) {
    const mid = new Map();
    const M = (a, b) => { const s = pk(a, b); let i = mid.get(s); if (i === undefined) { i = V.length; V.push([(V[a][0] + V[b][0]) / 2, (V[a][1] + V[b][1]) / 2]); mid.set(s, i); } return i; };
    if (!ad) {
      const T2 = [];
      for (const [a, b, c] of T) { const ab = M(a, b), bc = M(b, c), ca = M(c, a); T2.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]); }
      T = T2;
      for (let r = 0; r < rings.length; r++) { const R = rings[r], R2 = []; for (let i = 0; i < R.length; i++) R2.push(R[i], M(R[i], R[(i + 1) % R.length])); rings[r] = R2; }
      continue;
    }
    const want = new Map();
    rings.forEach((R, r) => R.forEach((a, i) => {
      const b = R[(i + 1) % R.length], nm = names[r][i];
      let w = ad.plan ? ad.plan.get(nm) : undefined;
      if (w === undefined) { w = !ad.flat(V[a], V[b]); if (ad.plan) ad.plan.set(nm, w); }
      want.set(pk(a, b), w);
    }));
    const W = (a, b) => { const s = pk(a, b); let w = want.get(s); if (w === undefined) { w = !ad.flat(V[a], V[b]); want.set(s, w); } return w; };
    const T2 = [];
    let any = false;
    for (const t of T) {
      const s = [W(t[0], t[1]), W(t[1], t[2]), W(t[2], t[0])], n = s[0] + s[1] + s[2];
      if (!n) { T2.push(t); continue; }
      any = true;
      if (n === 3) { const [a, b, c] = t, ab = M(a, b), bc = M(b, c), ca = M(c, a); T2.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]); continue; }
      // turn the triangle so the pattern starts at a: one split edge = a-b, two = a-b and b-c
      const q = n === 1 ? s.indexOf(true) : s.findIndex((x, i) => x && s[(i + 1) % 3]);
      const a = t[q], b = t[(q + 1) % 3], c = t[(q + 2) % 3], ab = M(a, b);
      if (n === 1) { T2.push([a, ab, c], [ab, b, c]); continue; }
      const bc = M(b, c);
      T2.push([ab, b, bc], [a, ab, bc], [a, bc, c]);
    }
    if (!any) break;
    T = T2;
    for (let r = 0; r < rings.length; r++) {
      const R = rings[r], R2 = [], N2 = [];
      for (let i = 0; i < R.length; i++) {
        const b = R[(i + 1) % R.length], nm = names[r][i];
        R2.push(R[i]);
        if (want.get(pk(R[i], b))) { R2.push(M(R[i], b)); N2.push(nm + '0', nm + '1'); } else N2.push(nm + '-');
      }
      rings[r] = R2; names[r] = N2;
    }
  }
  return { V, T, rings, levels: L };
}

/**
 * Y3: is the skin flat along a 2D edge? The skin under the quarter points lies on the straight line between the skin
 * under the ends (within tol internal units along the view axis) and does not turn (normals within about 14 deg).
 */
export function flatTest(hit, tol) {
  const d = hit.ax.d;
  return (A, B) => {
    const a = hit(A), b = hit(B);
    if (!a || !b) return false;
    if (dot3(a.n, b.n) < 0.97) return false;
    for (const t of [0.5, 0.25, 0.75]) {
      const h = hit([A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t]);
      if (!h || dot3(h.n, a.n) < 0.97) return false;
      if (Math.abs(h.q[d] - (a.q[d] + (b.q[d] - a.q[d]) * t)) > tol) return false;
    }
    return true;
  };
}

/** Collects faces with an intended outward direction (Mesh.face fixes each winding to it). */
class Solid {
  constructor() { this.m = new Mesh(); }
  tri(tex, P, N, out, { hard = false, source = false } = {}) {
    const nom = unit3(out);
    if (!nom) return;
    const f = this.m.face(tex, P, N ?? [nom, nom, nom], uvFace(P, nom, tex, true), nom, 1);
    if (hard) f.hard = true;
    if (source) f.nm = 'source';
  }
  /** A band between two rings of points (same length, closed): outward = the ring's own 2D outward direction. */
  band(tex, A, B, outs) {
    const n = A.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, o = outs[i];
      this.tri(tex, [A[i], A[j], B[j]], null, o, { hard: true });
      this.tri(tex, [A[i], B[j], B[i]], null, o, { hard: true });
    }
  }
}
/** Outward 3D directions of a ring's edges (outer CCW / holes CW: the right-hand normal points out of the material). */
function ringOuts(R2, ax) {
  return R2.map((a, i) => { const b = R2[(i + 1) % R2.length], e = [b[0] - a[0], b[1] - a[1]], o = [0, 0, 0]; o[ax.u] = e[1]; o[ax.v] = -e[0]; return o; });
}
const off = (h, d) => add3(h.q, mul3(h.n, d));
/** Every point hit, and no neighbouring pair on two different surfaces (a jump along the ray). */
function hitsOf(P2, hit, T, gapMax, axd) {
  const H = P2.map(hit);
  if (H.some((x) => !x)) return { miss: 'part of it is off the skin' };
  for (const t of T) for (let q = 0; q < 3; q++) { const a = H[t[q]], b = H[t[(q + 1) % 3]]; if (Math.abs(a.q[axd] - b.q[axd]) > gapMax) return { miss: 'it spans two surfaces (a gap between masses under it)' }; }
  return { H };
}

/** The cutter of a sunk recess (closed solid): floor sink below the skin, walls, chamfer, a cap above the skin. */
export function recessCutter(outer, holes, hit, o, tex, k) {
  const ax = hit.ax, sgn = hit.dir[ax.d], sh = sheet2(outer, holes, o.step, undefined, adaptOf(hit, o, k));
  const { H, miss } = hitsOf(sh.V, hit, sh.T, o.gapMax, ax.d);
  if (miss) return { miss };
  const sink = o.sink * k, c = Math.min(o.chamfer, o.sink * 0.9) * k, eps = 0.002 * k, out = 0.04 * k;
  const S = new Solid();
  for (const t of sh.T) { const P = t.map((i) => off(H[i], -sink)), N = t.map((i) => mul3(H[i].n, -1)); S.tri(tex.floor, P, N, add3(add3(N[0], N[1]), N[2]), { source: true }); }
  // the rings: floor -> (chamfer start) -> on the skin (chamfer: the outline pushed out by c) -> above the skin
  let top = sgn < 0 ? -Infinity : Infinity;
  const rings = sh.rings.map((R, ri) => {
    const R2 = R.map((i) => sh.V[i]);
    const A = R.map((i) => off(H[i], -sink));
    const B = c > 0 ? R.map((i) => off(H[i], -c)) : null;
    const W2 = c > 0 ? insetLoop2(R2, ri === 0 ? -c / k : c / k) : R2;
    const Wh = W2.map((p, q) => (c > 0 ? hit(p) : H[R[q]]));
    if (Wh.some((x) => !x)) return null;
    const C = Wh.map((h) => off(h, eps));
    for (const p of C) top = sgn < 0 ? Math.max(top, p[ax.d]) : Math.min(top, p[ax.d]);
    return { R2, W2, A, B, C, outs: ringOuts(R2, ax) };
  });
  if (rings.some((r) => !r)) return { miss: 'its chamfered rim runs off the skin' };
  for (const h of H) top = sgn < 0 ? Math.max(top, h.q[ax.d]) : Math.min(top, h.q[ax.d]);
  top += (sgn < 0 ? 1 : -1) * out;
  for (const r of rings) {
    const D = r.C.map((p) => { const q = p.slice(); q[ax.d] = top; return q; });
    if (r.B) { S.band(tex.wall, r.A, r.B, r.outs); S.band(tex.chamfer, r.B, r.C, r.outs); } else S.band(tex.wall, r.A, r.C, r.outs);
    S.band(tex.wall, r.C, D, r.outs);
    r.D = D;
  }
  // the cap above the skin: one plane across the view axis
  const cap = triangulateShape({ outer: rings[0].W2, holes: rings.slice(1).map((r) => r.W2) });
  const at = new Map();
  rings.forEach((r) => r.W2.forEach((p, q) => at.set(`${p[0].toFixed(7)},${p[1].toFixed(7)}`, r.D[q])));
  const capOut = mul3(hit.dir, -1);
  for (const t of cap.tris) { const P = t.map((i) => at.get(`${cap.pts[i][0].toFixed(7)},${cap.pts[i][1].toFixed(7)}`)); if (P.every(Boolean)) S.tri(tex.wall, P, null, capOut, { hard: true }); }
  return { mesh: S.m, levels: sh.levels };
}

/**
 * A plate following the skin (closed solid): bottom base below the skin, top base + t above it with its rim inset by
 * bevel and chamfered down to the walls. base / t / bevel metres.
 */
export function skinPlate(outer, holes, hit, o, tex, k) {
  const ax = hit.ax, g = o.step;
  const ad = adaptOf(hit, o, k);
  const bot = sheet2(outer, holes, g, undefined, ad);
  const bev = Math.max(0, Math.min(o.bevel, o.t * 0.9));
  let topS = bot;
  if (bev > 0) {
    const t2 = sheet2(insetLoop2(outer, bev), holes.map((h) => insetLoop2(h, -bev)), g, bot.levels, ad);
    if (t2.rings.length === bot.rings.length && t2.rings.every((R, i) => R.length === bot.rings[i].length)) topS = t2;
  }
  const hb = hitsOf(bot.V, hit, bot.T, o.gapMax, ax.d);
  if (hb.miss) return { miss: hb.miss };
  const ht = topS === bot ? hb : hitsOf(topS.V, hit, topS.T, o.gapMax, ax.d);
  if (ht.miss) return { miss: ht.miss };
  const b0 = (o.base - 0.01) * k, t1 = (o.base + o.t) * k, tb = (o.base + o.t - (topS === bot ? 0 : bev)) * k;
  const S = new Solid();
  for (const t of topS.T) { const P = t.map((i) => off(ht.H[i], t1)), N = t.map((i) => ht.H[i].n); S.tri(tex.top, P, N, add3(add3(N[0], N[1]), N[2]), { source: true }); }
  for (const t of bot.T) { const P = t.map((i) => off(hb.H[i], b0)), N = t.map((i) => mul3(hb.H[i].n, -1)); S.tri(tex.top, P, N, add3(add3(N[0], N[1]), N[2]), { hard: true }); }
  bot.rings.forEach((R, ri) => {
    const outs = ringOuts(R.map((i) => bot.V[i]), ax);
    const A = R.map((i) => off(hb.H[i], b0)), B = R.map((i) => off(hb.H[i], tb));
    S.band(tex.wall, A, B, outs);
    if (topS !== bot) S.band(tex.bevel ?? tex.wall, B, topS.rings[ri].map((i) => off(ht.H[i], t1)), outs);
  });
  return { mesh: S.m };
}

/** The cutter of a groove along a path (closed loop, or open polyline): a V or U channel sink deep, w wide. */
export function grooveCutter(pts, open, hit, o, tex, k) {
  const ax = hit.ax, step = Math.max(0.01, Math.min(o.step, o.w * 6));
  const L = [];
  const n0 = pts.length, segs = open ? n0 - 1 : n0;
  for (let i = 0; i < segs; i++) {
    const A = pts[i], B = pts[(i + 1) % n0], m = Math.max(1, Math.ceil(Math.hypot(B[0] - A[0], B[1] - A[1]) / step));
    for (let s = 0; s < m; s++) L.push([A[0] + ((B[0] - A[0]) * s) / m, A[1] + ((B[1] - A[1]) * s) / m]);
  }
  if (open) L.push(pts[n0 - 1]);
  const H = L.map(hit);
  if (H.some((x) => !x)) return { miss: 'part of it is off the skin' };
  for (let i = 0; i + 1 < H.length; i++) if (Math.abs(H[i].q[ax.d] - H[i + 1].q[ax.d]) > o.gapMax) return { miss: 'it spans two surfaces' };
  const w = o.w * k, sink = o.sink * k, out = Math.max(0.01 * k, sink * 0.6), a = (w / 2) * (1 + out / sink);
  // profile (x across, h along the skin normal), counter-clockwise
  const prof = o.profile === 'u'
    ? [[-w / 2, out], [-w / 2, -sink * 0.55], [-w * 0.32, -sink], [w * 0.32, -sink], [w / 2, -sink * 0.55], [w / 2, out]]
    : [[-a, out], [0, -sink], [a, out]];
  const N = H.length;
  const frames = H.map((h, i) => {
    const p = H[open ? Math.max(0, i - 1) : (i - 1 + N) % N], q = H[open ? Math.min(N - 1, i + 1) : (i + 1) % N];
    const tng = unit3(sub3(q.q, p.q)) || [1, 0, 0];
    const s = unit3(cross3(h.n, tng)) || [0, 1, 0];
    return { s, n: h.n, tng, P: prof.map(([x, y]) => add3(add3(h.q, mul3(s, x)), mul3(h.n, y))) };
  });
  const S = new Solid();
  const M = prof.length;
  for (let i = 0; i < (open ? N - 1 : N); i++) {
    const F0 = frames[i], F1 = frames[(i + 1) % N];
    for (let e = 0; e < M; e++) {
      const f = (e + 1) % M, ex = prof[f][0] - prof[e][0], eh = prof[f][1] - prof[e][1];
      const sv = add3(F0.s, F1.s), nv = add3(F0.n, F1.n), outv = add3(mul3(sv, eh), mul3(nv, -ex));
      S.tri(tex.wall, [F0.P[e], F0.P[f], F1.P[f]], null, outv, { hard: true });
      S.tri(tex.wall, [F0.P[e], F1.P[f], F1.P[e]], null, outv, { hard: true });
    }
  }
  if (open) for (const [F, sgn] of [[frames[0], -1], [frames[N - 1], 1]]) {
    for (let e = 1; e + 1 < M; e++) S.tri(tex.wall, [F.P[0], F.P[e], F.P[e + 1]], null, mul3(F.tng, sgn), { hard: true });
  }
  return { mesh: S.m };
}

/** Bars across a recess outline (vent slats): n strips w wide along dir ("u" = horizontal bars, "v" = vertical). */
export function slatOutlines(outer, { n, w, dir = 'u' }) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [u, v] of outer) { b[0] = Math.min(b[0], u); b[1] = Math.min(b[1], v); b[2] = Math.max(b[2], u); b[3] = Math.max(b[3], v); }
  const along = dir === 'v' ? 1 : 0, across = 1 - along;
  const lo = b[across], hi = b[across + 2], span = hi - lo, out = [];
  const bw = w ?? (span / n) * 0.45;
  // the extent of the outline along a line at "across" = c (the inner span of the crossings)
  const ext = (c) => {
    const xs = [];
    for (let i = 0; i < outer.length; i++) {
      const A = outer[i], B = outer[(i + 1) % outer.length];
      if ((A[across] - c) * (B[across] - c) > 0 || A[across] === B[across]) continue;
      xs.push(A[along] + ((B[along] - A[along]) * (c - A[across])) / (B[across] - A[across]));
    }
    return xs.length >= 2 ? [Math.min(...xs), Math.max(...xs)] : null;
  };
  for (let i = 0; i < n; i++) {
    const c = lo + (span * (i + 0.5)) / n, e0 = ext(c - bw / 2), e1 = ext(c + bw / 2);
    if (!e0 || !e1) continue;
    const a0 = Math.max(e0[0], e1[0]), a1 = Math.min(e0[1], e1[1]);
    if (a1 - a0 <= bw) continue;
    const P = [[a0, c - bw / 2], [a1, c - bw / 2], [a1, c + bw / 2], [a0, c + bw / 2]];
    out.push(along === 0 ? P : P.map(([x, y]) => [y, x]));
  }
  return out;
}

const pathTex = (p, o, role) => o.tex(p, role);
/** Y3: the adaptive split of a detail's sheet (o.adapt false = the old even split). tol 0.5 mm. */
const adaptOf = (hit, o, k) => (o.adapt === false ? undefined : { flat: flatTest(hit, 0.0005 * k), plan: new Map() });
/**
 * Place one layer group of one view's detail paths on the hull mesh m. -> {mesh (the new hull: cuts subtracted,
 * solids added), glass (meshes to add after every layer: rays must not hit them), placed, missed, handled (ids)}
 * Paths this does not build (op "line", or "add" without solid detail when o.detail is false) are left to the caller.
 */
export function applySkinDetail(m, view, paths, o) {
  const k = o.k, step = Number(o.step ?? 0.25), gapMax = 2.5 * step * k;
  const cast = skinCaster(m, view, k);
  const cutters = new Mesh(), adds = new Mesh(), glass = new Mesh();
  const missed = [], handled = new Set(), clipped = [], steep = [];
  let placed = 0, nCut = 0;
  for (const p of paths) {
    const op = p.op ?? 'add';
    if (op !== 'add' && op !== 'cut' && op !== 'groove') continue;
    handled.add(p.id);
    const dep = o.depthOf(p);
    if (!dep) { missed.push(`${p.id}: no depth (give depth:[d0, d1] on the side of the skin it sits on)`); continue; }
    const s0 = Math.abs(dep[1]) >= Math.abs(dep[0]) ? -1 : 1;
    const sides = p.mirror ? [[dep, s0], [[-dep[1], -dep[0]], -s0]] : [[dep, s0]];
    let ok = false, why = '';
    for (const [d, sgn] of sides) {
      const hit = cast(d, sgn);
      let r = buildOne(p, op, hit, { ...o, step, gapMax }, k);
      // T2 (H6): partly off the skin or over two masses: the parts of the outline on the skin, one piece per mass
      if (r.miss && op !== 'groove' && p.clip !== false) { const c = clippedOne(p, op, hit, { ...o, step, gapMax }, k); if (!c.miss) { r = c; clipped.push(`${p.id} (${c.pieces} piece${c.pieces > 1 ? 's' : ''}, ${Math.round(c.kept * 100)} % on the skin)`); } }
      if (r.miss) { why = r.miss; continue; }
      ok = true;
      // T2 (H9): shade:"flat"|"smooth" on the path sets its faces' normals inside the hull ("auto" keeps the default)
      for (const x of [r.cut, r.add, r.glass]) if (x) shadeFaces(x, p);
      if (r.cut) { cutters.add(r.cut); nCut++; }
      if (r.add) adds.add(r.add);
      if (r.glass) glass.add(r.glass);
    }
    if (ok) placed++;
    // a plate or recess that is partly off the skin or spans two masses falls back to the flat sheets (placed in
    // pieces where the skin is under it, as before V3d); a groove reports why
    else if (op !== 'groove') handled.delete(p.id);
    else missed.push(`${p.id}: ${why || 'nothing of the skin under it'} (check its ${'xyz'[VIEW_AXES[view].d]} depth and that it lies over the hull)`);
    // X1: a recess on a steep flank (the skin turned far from the view axis) can leave slivers of skin at its rim: say so
    if (ok && op === 'cut' && Array.isArray(p.pts)) { const h = cast(sides[0][0], sides[0][1]), ax = VIEW_AXES[view].d; let lo = 1; for (const q of p.pts) if (Array.isArray(q)) { const r = h(q); if (r) lo = Math.min(lo, Math.abs(r.n[ax])); } if (lo < 0.5) steep.push(`${p.id} (${Math.round((Math.acos(lo) * 180) / Math.PI)} deg)`); }
  }
  let mesh = m, note = null;
  if (nCut) {
    try {
      const r = robustBoolean('subtract', m, cutters, { closed: [0] });
      mesh = r.mesh;
    } catch (e) { note = `cuts not sunk (${e.message}); they are left out`; }
  }
  mesh = mesh.add(adds);
  if (clipped.length) note = [note, `clipped to the skin: ${clipped.slice(0, 4).join(', ')} (no bevel, steps, slats or glazing on a clipped piece)`].filter(Boolean).join('; ');
  if (steep.length) note = [note, `recesses on a steep flank (skin turned past 60 deg from the ${view} view): ${steep.slice(0, 4).join(', ')}: their rims may leave slivers of skin; draw them in the view that faces that flank, or keep them where the skin faces the view`].filter(Boolean).join('; ');
  return { mesh, glass, placed, missed, handled, note };
}

/** T2 (H9): a path's shade on its built faces: flat = every facet its own plane, smooth = joined up to crease (deg). */
export function shadeFaces(mesh, p) {
  const s = p.shade;
  if (s !== 'flat' && s !== 'smooth') return mesh;
  for (const g of mesh.groups.values()) for (const f of g.faces) {
    if (s === 'flat') { f.nm = 'flat'; f.hard = true; } else { f.nm = 'smooth'; f.hard = false; f.crease = Number.isFinite(Number(p.crease)) && p.crease !== null ? Number(p.crease) : 40; }
  }
  return mesh;
}

/** T2 (H6): a cut or plate clipped to the skin under it (pieces per mass), as closed solids. */
function clippedOne(p, op, hit, o, k) {
  const P = loopPoints(p.pts, p.id);
  const holes = (Array.isArray(p.holes) ? p.holes : []).map((h, i) => loopPoints(h, `${p.id} holes[${i}]`));
  const outer = p.gap ? insetLoop2(P, num0(p.gap, 0) / 2) : P;
  const r = skinPieces(outer, holes, hit, o);
  if (r.miss || !r.pieces.length) return { miss: r.miss || 'nothing of the skin under it' };
  const tex = (role) => pathTex(p, o, role), m = new Mesh();
  if (op === 'cut') {
    const sink = num0(p.sink, 0.06) * k;
    for (const L of r.pieces) m.add(pieceSolid(r.sh, r.H, L, -sink, 0.04 * k, hit.ax, { top: tex('wall'), bottom: tex('floor'), wall: tex('wall') }));
    return { cut: m, pieces: r.pieces.length, kept: r.kept };
  }
  const t = num0(p.t, o.t ?? 0.03), base = num0(p.lift, 0);
  for (const L of r.pieces) m.add(pieceSolid(r.sh, r.H, L, (base - 0.01) * k, (base + t) * k, hit.ax, { top: tex('add'), bottom: tex('add'), wall: tex('add') }));
  return { add: m, pieces: r.pieces.length, kept: r.kept };
}

function buildOne(p, op, hit, o, k) {
  const P = loopPoints(p.pts, p.id, op === 'groove' && p.open === true ? 2 : 3);
  const holes = op === 'groove' ? [] : (Array.isArray(p.holes) ? p.holes : []).map((h, i) => loopPoints(h, `${p.id} holes[${i}]`));
  const tex = (role) => pathTex(p, o, role);
  if (op === 'groove') {
    const w = num0(p.w, 0.025), sink = num0(p.sink, w * 0.6);
    const r = grooveCutter(P, p.open === true, hit, { step: o.step, gapMax: o.gapMax, w, sink, profile: p.profile === 'u' ? 'u' : 'v' }, { wall: tex('groove') }, k);
    return r.miss ? r : { cut: r.mesh };
  }
  if (op === 'cut') {
    const gl = p.glaze !== undefined && p.glaze !== false && p.glaze !== null ? (p.glaze === true ? {} : p.glaze) : p.material === 'glass' ? {} : null;
    const sink = num0(p.sink, gl ? 0.25 : 0.06), chamfer = num0(p.chamfer, 0);
    const outer = p.gap ? insetLoop2(P, num0(p.gap, 0) / 2) : P;
    const r = recessCutter(outer, holes, hit, { step: o.step, gapMax: o.gapMax, sink, chamfer }, { floor: tex(gl ? 'interior' : 'floor'), wall: tex(gl ? 'interior' : 'wall'), chamfer: tex('rim') }, k);
    if (r.miss) return r;
    const add = new Mesh(), glass = new Mesh();
    if (p.slats) {
      const sl = p.slats === true ? {} : p.slats;
      const n = Math.max(1, Math.round(num0(sl.n, 5)));
      for (const B of slatOutlines(outer, { n, w: sl.w, dir: sl.dir })) {
        const s = skinPlate(B, [], hit, { step: o.step, gapMax: o.gapMax, base: -sink, t: sink * num0(sl.height, 0.85), bevel: num0(sl.bevel, 0) }, { top: tex('slat'), wall: tex('slat') }, k);
        if (!s.miss) add.add(s.mesh);
      }
    }
    if (gl) {
      const inset = num0(gl.inset, 0.015), frame = num0(gl.frame, 0.04);
      const pane = skinPlate(outer, holes, hit, { step: o.step, gapMax: o.gapMax, base: -inset - 0.006, t: 0.006, bevel: 0 }, { top: tex('glass'), wall: tex('glass') }, k);
      if (!pane.miss) glass.add(pane.mesh);
      if (frame > 0) {
        const fr = skinPlate(outer, [insetLoop2(outer, frame)], hit, { step: o.step, gapMax: o.gapMax, base: -inset - 0.012, t: inset + 0.012 + num0(gl.rise, 0.006), bevel: Math.min(frame * 0.3, 0.01) }, { top: tex('frame'), wall: tex('frame') }, k);
        if (!fr.miss) add.add(fr.mesh);
      }
    }
    return { cut: r.mesh, add, glass };
  }
  // add: a plate with thickness, bevel, gap and steps
  const t = num0(p.t, o.t ?? 0.03), base = num0(p.lift, 0), bevel = num0(p.bevel, Math.min(t * 0.35, 0.02));
  const outer = p.gap ? insetLoop2(P, num0(p.gap, 0) / 2) : P;
  const hs = p.gap ? holes.map((h) => insetLoop2(h, -num0(p.gap, 0) / 2)) : holes;
  const r = skinPlate(outer, hs, hit, { step: o.step, gapMax: o.gapMax, base, t, bevel }, { top: tex('add'), wall: tex('add'), bevel: tex('add') }, k);
  if (r.miss) return r;
  const add = r.mesh;
  let L = outer, Hh = hs, h0 = base + t;
  for (const s of Array.isArray(p.steps) ? p.steps : []) {
    L = insetLoop2(L, num0(s.inset, 0.05)); Hh = Hh.map((h) => insetLoop2(h, -num0(s.inset, 0.05)));
    const rise = num0(s.rise, t * 0.5);
    const st = skinPlate(L, Hh, hit, { step: o.step, gapMax: o.gapMax, base: h0, t: rise, bevel: Math.min(rise * 0.5, bevel) }, { top: o.tex({ ...p, material: s.material ?? p.material }, 'add'), wall: o.tex({ ...p, material: s.material ?? p.material }, 'add') }, k);
    if (!st.miss) add.add(st.mesh);
    h0 += rise;
  }
  return { add };
}
const num0 = (x, d) => (fin(Number(x)) && x !== null && x !== '' ? Number(x) : d);
