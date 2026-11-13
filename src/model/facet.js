// Faceted hard-surface builders (V3): facet (a hull of flat facets ruled between station outlines)
// and plate (a slab cut from an outline, with a chamfered rim, a thickness that can vary per point
// and holes through it). Both build flat faces with hard edges: the low-poly "designed ship" look of
// armour plates, wedge hulls, wings and fins, instead of smooth lofts.
//
// facet {stations:[{z, points:[[x,y],..]}, ..], half?:true, caps?:true, frame?, panels?}
//   Each station is the outline of the body at one z. With half (default) the points are the +x
//   half, from the top centre round to the bottom centre; the -x half is the mirror image. Points at
//   x = 0 on every station are shared by both halves; any other first or last point makes a flat run
//   across the centre line (a flat top or keel). Every station has the same point count, so point j
//   of one station joins point j of the next with flat faces (a station may shrink to one point: a
//   nose tip). frame:<bar size> builds bars along those edges instead of the solid (a canopy frame
//   that fits glazing built from the same stations). panels:[{span:[k0,k1], strip:[j0,j1], color}]
//   paints the faces between stations k0..k1 whose outline points all lie in j0..j1 (both halves).
// plate {points, t?, chamfer?, grow?, holes?, plane?, toward?}
//   points: [[x,y,z],..] (an outline in space, close to flat) or [[u,v],..] on plane "xz" (default:
//   a planform seen from above), "xy" or "zy". The slab grows from the outline along its normal by t
//   (a number or one value per point: a wing thinner at the tip). chamfer: inset of the top face
//   (number or {w, h}); grow: "out" (default) | "in" | "center" (both faces chamfered, the outline is
//   the mid-plane: wings and fins). holes: outlines cut through the slab (same form as points).
import { Mesh } from './mesh.js';
import { add, sub, cross, dot, len, norm } from './math.js';
import { num } from './args.js';
import { uvFace } from './faces.js';
import { triangulate, triangulateShape, area2 } from '../poly2d.js';
import { beamFaces } from '../structures.js';
import { collapseOffset } from './offsetloop.js';

const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const fin = (x) => Number.isFinite(Number(x)) && x !== null && x !== '' && typeof x !== 'boolean';

/** Newell normal of a 3D loop (length = twice the projected area). */
function newell(P) {
  let n = [0, 0, 0];
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length];
    n = add(n, [(a[1] - b[1]) * (a[2] + b[2]), (a[2] - b[2]) * (a[0] + b[0]), (a[0] - b[0]) * (a[1] + b[1])]);
  }
  return n;
}
/** One flat face with the geometric normal turned toward `out`; a bent quad becomes two triangles. */
function flatFace(m, tex, P, out, hard) {
  const emit = (Q) => {
    const g = newell(Q);
    if (len(g) < 1e-9) return;
    let n = norm(g);
    if (out && dot(n, out) < 0) n = mul(n, -1);
    const f = m.face(tex, Q, n, uvFace(Q, n, tex, true), n, 1);
    if (hard) f.hard = true;
  };
  if (P.length === 4) {
    const n = newell(P), l = len(n);
    if (l > 1e-9) {
      const nn = mul(n, 1 / l), c = mul(add(add(P[0], P[1]), add(P[2], P[3])), 0.25);
      const size = Math.max(len(sub(P[0], P[2])), len(sub(P[1], P[3])), 1e-6);
      const dev = Math.max(...P.map((p) => Math.abs(dot(sub(p, c), nn))));
      if (dev > size * 0.004) { emit([P[0], P[1], P[2]]); emit([P[0], P[2], P[3]]); return; }
    }
  }
  emit(P);
}
/** Polygon cap through ear clipping in a 2D basis (u, v) of normal n. */
function capFace(m, tex, P3, n, hard, holes3 = []) {
  const u0 = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const u = norm(cross(u0, n)), v = cross(n, u);
  const to2 = (p) => [dot(p, u), dot(p, v)];
  let outer = P3.map(to2), O3 = P3;
  if (area2(outer) < 0) { outer = outer.slice().reverse(); O3 = P3.slice().reverse(); }
  let tris, pts3;
  if (holes3.length) {
    const H = holes3.map((h) => { let h2 = h.map(to2), h3 = h; if (area2(h2) > 0) { h2 = h2.slice().reverse(); h3 = h.slice().reverse(); } return { h2, h3 }; });
    const key = (p) => `${p[0].toFixed(7)},${p[1].toFixed(7)}`, back = new Map();
    O3.forEach((p, i) => back.set(key(outer[i]), p));
    for (const { h2, h3 } of H) h2.forEach((p, i) => back.set(key(p), h3[i]));
    const r = triangulateShape({ outer, holes: H.map((x) => x.h2) });
    pts3 = r.pts.map((p) => back.get(key(p)));
    tris = r.tris;
  } else { pts3 = O3; tris = triangulate(outer); }
  if (!tris.length) return;
  const f = m.polygon(tex, pts3, n, uvFace(pts3, n, tex, true), tris, 1);
  if (hard) f.hard = true;
}

// ---------- facet ----------
// default (no stations): a 1 m faceted block, so every builder builds with no options
const DEF_STATIONS = [{ z: -16, points: [[0, 16], [12, 12], [16, 0], [12, -4], [0, -4]] }, { z: 16, points: [[0, 10], [8, 8], [12, 0], [8, -4], [0, -4]] }];
function stationList(a) {
  const st = a.stations ?? DEF_STATIONS;
  if (!Array.isArray(st) || st.length < 2) throw new Error('facet needs stations: [{z, points:[[x,y],..]}, ..] (2 or more; points = the +x half from the top centre round to the bottom centre). Example: stations:[{z:-2, points:[[0,0.5],[0.8,0],[0,-0.4]]}, {z:2, points:[[0,0.2],[0.1,0],[0,-0.1]]}]');
  return st.map((s, k) => {
    const o = Array.isArray(s) ? { z: s[0], points: s[1] } : s;
    if (!o || !fin(o.z)) throw new Error(`facet stations[${k}] needs z (a number: where along the body this outline sits)`);
    if (!Array.isArray(o.points) || !o.points.length || o.points.some((p) => !Array.isArray(p) || p.length < 2 || !fin(p[0]) || !fin(p[1]))) throw new Error(`facet stations[${k}].points must be [[x,y],..] (x side, y up)`);
    return { z: Number(o.z), pts: o.points.map((p) => [Number(p[0]), Number(p[1])]), color: o.color };
  });
}
/** facet builder: flat faces ruled between station outlines. */
export function facet(a, ctx) {
  const S = stationList(a);
  const n = S[0].pts.length;
  for (let k = 1; k < S.length; k++) if (S[k].pts.length !== n) throw new Error(`facet: every station needs the same point count (stations[0] has ${n}, stations[${k}] has ${S[k].pts.length}). Fix: repeat a point (a station may shrink to one point given ${n} times)`);
  for (let k = 1; k < S.length; k++) if (S[k].z === S[k - 1].z) throw new Error(`facet: stations[${k}] has the same z as stations[${k - 1}] (${S[k].z}); give each station its own z`);
  const dir = Math.sign(S[S.length - 1].z - S[0].z);
  for (let k = 1; k < S.length; k++) if (Math.sign(S[k].z - S[k - 1].z) !== dir) throw new Error('facet: station z must keep going one way (all increasing or all decreasing)');
  const mirror = a.half !== false;
  // ring: index list into the half outline (sign = which side); centre points shared when x = 0 on every station
  const onAxis = (j) => S.every((s) => Math.abs(s.pts[j][0]) < 1e-9);
  const ring = [];
  if (mirror) {
    for (let j = 0; j < n; j++) ring.push([j, 1]);
    for (let j = n - 1; j >= 0; j--) if (!((j === n - 1 || j === 0) && onAxis(j))) ring.push([j, -1]);
  } else for (let j = 0; j < n; j++) ring.push([j, 1]);
  const R = ring.length;
  if (R < 3) throw new Error('facet: the outline needs at least 3 distinct points around (give the half outline 2 or more points, at least one off the centre line)');
  const P = (k, r) => { const [j, s] = ring[r]; const p = S[k].pts[j]; return [p[0] * s, p[1], S[k].z]; };
  // orientation: the ring must run counter-clockwise seen from +z (outward = edge x +z); judged on the largest station
  let big = 0, bigA = 0;
  for (let k = 0; k < S.length; k++) { const A = Math.abs(area2(ring.map((_, r) => P(k, r).slice(0, 2)))); if (A > bigA) { bigA = A; big = k; } }
  if (bigA < 1e-9) throw new Error('facet: every station outline has zero area (all points on one line)');
  const ccw = area2(ring.map((_, r) => P(big, r).slice(0, 2))) > 0;
  const order = ccw ? ring.map((_, r) => r) : ring.map((_, r) => R - 1 - r);
  const Q = (k, i) => P(k, order[i]);
  const half = (i) => ring[order[i]][0];
  const hard = a.hard !== false;
  const base = ctx.tex(a.texture ?? a.color ?? '#9aa0a8');
  const roleTex = {};
  const roleOf = (nn) => (nn[1] > 0.7 ? 'top' : nn[1] < -0.7 ? 'bottom' : 'side');
  const texFor = (k, js, nn) => {
    for (const p of (Array.isArray(a.panels) ? a.panels : [])) {
      const sp = p.span ?? [0, S.length - 1], st = p.strip ?? [0, n - 1];
      const k0 = Math.min(sp[0], sp[1]), k1 = Math.max(sp[0], sp[1]), j0 = Math.min(st[0], st[1]), j1 = Math.max(st[0], st[1]);
      if (k >= k0 && k + 1 <= k1 && js.every((j) => j >= j0 && j <= j1)) return ctx.tex(p.texture ?? p.color ?? a.color ?? '#9aa0a8');
    }
    if (S[k].color !== undefined) return ctx.tex(S[k].color);
    const role = roleOf(nn), ref = a[role] ?? a.faces?.[role];
    if (ref === undefined) return base;
    return (roleTex[role] ??= ctx.tex(ref));
  };
  const m = new Mesh();
  if (a.frame !== undefined && a.frame !== false) {
    const fr = typeof a.frame === 'object' ? a.frame : { w: a.frame };
    const w = num(fr.w ?? fr.size, 0.04 * 32, 'frame.w');
    if (w <= 0) throw new Error('facet frame must be a bar size > 0 (or {w, stations?, lines?})');
    const tex = ctx.tex(fr.color ?? a.color ?? '#2b3038');
    const ks = Array.isArray(fr.stations) ? fr.stations : S.map((_, k) => k);
    const ls = Array.isArray(fr.lines) ? new Set(fr.lines) : null;
    for (const k of ks) { if (!S[k]) throw new Error(`facet frame.stations: no station ${k} (0..${S.length - 1})`); for (let i = 0; i < R; i++) beamFaces(m, tex, Q(k, i), Q(k, (i + 1) % R), w, { caps: true }); }
    for (let i = 0; i < R; i++) {
      if (ls && !ls.has(half(i))) continue;
      for (let k = 0; k + 1 < S.length; k++) beamFaces(m, tex, Q(k, i), Q(k + 1, i), w, { caps: true });
    }
    return m;
  }
  const zdir = [0, 0, dir];
  for (let k = 0; k + 1 < S.length; k++) for (let i = 0; i < R; i++) {
    const i1 = (i + 1) % R;
    const A = Q(k, i), B = Q(k, i1), C = Q(k + 1, i1), D = Q(k + 1, i);
    const e = add(sub(B, A), sub(C, D)), f = sub(add(D, C), add(A, B));
    let out = cross(e, f);
    if (len(out) < 1e-12) out = cross(e, zdir);
    out = norm(dir > 0 ? out : out);
    flatFace(m, texFor(k, [half(i), half(i1)], out), [A, B, C, D], out, hard);
  }
  // plates:[{span, strip, inset, t, chamfer, color}]: a raised plate on every face in range, inset from
  // the face edges (the gaps between neighbouring plates show the body below: panel breaks on the creases)
  for (const [pi, pl] of (Array.isArray(a.plates) ? a.plates : []).entries()) {
    if (!pl || typeof pl !== 'object') throw new Error(`facet plates[${pi}] must be {span:[k0,k1], strip:[j0,j1], inset?, t?, chamfer?, color?}`);
    const sp = pl.span ?? [0, S.length - 1], st = pl.strip ?? [0, n - 1];
    const k0 = Math.min(sp[0], sp[1]), k1 = Math.max(sp[0], sp[1]), j0 = Math.min(st[0], st[1]), j1 = Math.max(st[0], st[1]);
    const ins = num(pl.inset, 0.04 * 32, `plates[${pi}].inset`), t = num(pl.t, 0.04 * 32, `plates[${pi}].t`);
    for (let k = k0; k < k1 && k + 1 < S.length; k++) for (let i = 0; i < R; i++) {
      const i1 = (i + 1) % R;
      if (![half(i), half(i1)].every((j) => j >= j0 && j <= j1)) continue;
      const A = Q(k, i), B = Q(k, i1), C = Q(k + 1, i1), D = Q(k + 1, i);
      const loop = [A, B, C, D].filter((p, q, arr) => len(sub(p, arr[(q + 3) % 4])) > 1e-6);
      if (loop.length < 3) continue;
      const e = add(sub(B, A), sub(C, D)), f = sub(add(D, C), add(A, B));
      const out = norm(cross(e, f));
      const inner = insetLoop(loop, ins);
      if (!inner) continue;
      m.add(plate({ points: inner, t, chamfer: pl.chamfer ?? Math.min(t, ins) * 0.6, toward: out, color: pl.color ?? pl.texture ?? a.color, side: pl.side, bottom: false, hard: a.hard }, ctx));
    }
  }
  if (a.caps !== false) {
    const capTex = a.cap !== undefined ? ctx.tex(a.cap) : null;
    for (const [k, nz] of [[0, -dir], [S.length - 1, dir]]) {
      const loop = Array.from({ length: R }, (_, i) => Q(k, i));
      const pts2 = loop.map((p) => p.slice(0, 2));
      if (Math.abs(area2(pts2)) < 1e-9) continue;
      capFace(m, capTex ?? texFor(Math.min(k, S.length - 2), [], [0, 0, nz]), loop, [0, 0, nz], hard);
    }
  }
  return m;
}

/** A 3D loop moved inward by d in its own plane (null when it would vanish). */
function insetLoop(P, d) {
  const n = norm(newell(P));
  if (len(newell(P)) < 1e-9) return null;
  const u0 = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const u = norm(cross(u0, n)), v = cross(n, u);
  let L = P.map((p) => [dot(p, u), dot(p, v)]), Q3 = P;
  if (area2(L) < 0) { L = L.slice().reverse(); Q3 = P.slice().reverse(); }
  const A0 = area2(L);
  const off = offset2(L, L.map(() => d));
  const out = Q3.map((p, i) => add(p, add(mul(u, off[i][0]), mul(v, off[i][1]))));
  const A1 = area2(out.map((p) => [dot(p, u), dot(p, v)]));
  return A1 > A0 * 0.05 ? out : null;
}

// ---------- plate ----------
/** A loop without repeated neighbouring points (the same array when there are none). */
function uniqLoop(P) {
  let span = 0;
  for (const p of P) span = Math.max(span, Math.abs(p[0]), Math.abs(p[1]), Math.abs(p[2]));
  const tol = 1e-9 * Math.max(1, span); // merged offset points differ only by rounding
  const same = (p, q) => Math.abs(p[0] - q[0]) <= tol && Math.abs(p[1] - q[1]) <= tol && Math.abs(p[2] - q[2]) <= tol;
  if (!P.some((p, i) => same(p, P[(i + 1) % P.length]))) return P;
  return P.filter((p, i) => !same(p, P[(i + 1) % P.length]));
}
/** Inward miter offset of a CCW 2D loop by d per vertex (d may vary per point); miter limited to 3 d. */
function offset2(P, d) {
  const N = P.length, out = [];
  for (let i = 0; i < N; i++) {
    const a = P[(i + N - 1) % N], b = P[i], c = P[(i + 1) % N];
    const e0 = [b[0] - a[0], b[1] - a[1]], e1 = [c[0] - b[0], c[1] - b[1]];
    const l0 = Math.hypot(...e0) || 1, l1 = Math.hypot(...e1) || 1;
    const n0 = [-e0[1] / l0, e0[0] / l0], n1 = [-e1[1] / l1, e1[0] / l1];
    const s = 1 + n0[0] * n1[0] + n0[1] * n1[1];
    const di = Array.isArray(d) ? d[i] : d;
    let mx = s > 1e-6 ? (n0[0] + n1[0]) / s : n0[0], my = s > 1e-6 ? (n0[1] + n1[1]) / s : n0[1];
    const ml = Math.hypot(mx, my);
    if (ml > 3) { mx *= 3 / ml; my *= 3 / ml; }
    out.push([mx * di, my * di]); // displacement
  }
  return out;
}
function loopPoints(list, a, what) {
  if (!Array.isArray(list) || list.length < 3) throw new Error(`plate ${what} must be 3 or more points: [[x,y,z],..] in space, or [[u,v],..] on plane "xz" (default), "xy" or "zy"`);
  const dim = list[0].length >= 3 ? 3 : 2;
  if (list.some((p) => !Array.isArray(p) || p.length < 2 || !p.slice(0, dim).every(fin))) throw new Error(`plate ${what}: every point must be [x,y,z] (or [u,v] with plane), numbers`);
  if (dim === 3) return list.map((p) => [Number(p[0]), Number(p[1]), Number(p[2])]);
  const pl = a.plane ?? 'xz';
  if (pl === 'xz') return list.map((p) => [Number(p[0]), 0, Number(p[1])]);
  if (pl === 'xy') return list.map((p) => [Number(p[0]), Number(p[1]), 0]);
  if (pl === 'zy') return list.map((p) => [0, Number(p[1]), Number(p[0])]);
  throw new Error(`plate plane must be "xz" (planform, grows up), "xy" (grows to +z) or "zy" (side view, grows to +x); got ${JSON.stringify(pl)}`);
}
/** plate builder: a slab from an outline, chamfered rim, holes. */
export function plate(a, ctx) {
  let P = loopPoints(a.points ?? [[-16, -16], [16, -16], [16, 16], [-16, 16]], a, 'points'); // default: a 1 m square plate
  const planar2 = !a.points || a.points[0].length < 3;
  // the normal: the outline's own, turned toward `toward`, or by rule (up; away from x = 0; front)
  let n = norm(newell(P));
  if (len(newell(P)) < 1e-9) throw new Error('plate points have no area (all on one line)');
  const c = mul(P.reduce(add, [0, 0, 0]), 1 / P.length);
  if (planar2) n = { xz: [0, 1, 0], xy: [0, 0, 1], zy: [1, 0, 0] }[a.plane ?? 'xz'];
  else if (Array.isArray(a.toward)) { if (dot(n, a.toward.map(Number)) < 0) n = mul(n, -1); }
  else if (Math.abs(n[1]) >= 0.5) { if (n[1] < 0) n = mul(n, -1); }
  else if (Math.abs(c[0]) > 1e-6) { if (Math.sign(n[0]) !== Math.sign(c[0]) && Math.abs(n[0]) > 1e-6) n = mul(n, -1); }
  else if (n[2] < 0) n = mul(n, -1);
  const side = a.grow ?? 'out';
  if (!['out', 'in', 'center'].includes(side)) throw new Error(`plate grow must be "out" (along the normal), "in" (the other way) or "center" (the outline is the mid-plane); got ${JSON.stringify(side)}`);
  if (side === 'in') n = mul(n, -1);
  // per-point thickness
  const tl = a.t ?? a.thickness ?? 0.05 * 32;
  let T = Array.isArray(tl) ? tl.map((x, i) => num(x, 1, `t[${i}]`)) : P.map(() => num(tl, 1, 't'));
  if (T.length !== P.length) throw new Error(`plate t: give one number, or one per point (${P.length} points, ${T.length} values)`);
  if (T.some((x) => x <= 0)) throw new Error('plate t (thickness) must be > 0');
  // basis and 2D loop, counter-clockwise about n
  const u0 = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const u = norm(cross(u0, n)), v = cross(n, u);
  const to2 = (p) => [dot(sub(p, c), u), dot(sub(p, c), v)];
  let P2 = P.map(to2);
  if (area2(P2) < 0) { P = P.slice().reverse(); P2 = P2.slice().reverse(); T = T.slice().reverse(); }
  const ch = a.chamfer ?? 0;
  const cw = typeof ch === 'object' ? num(ch.w, 0, 'chamfer.w') : num(ch, 0, 'chamfer');
  const chh = typeof ch === 'object' ? num(ch.h ?? ch.w, 0, 'chamfer.h') : cw;
  if (cw < 0 || chh < 0) throw new Error('plate chamfer must be >= 0');
  const holes = (Array.isArray(a.holes) ? a.holes : []).map((h, i) => {
    let H = loopPoints(h, a, `holes[${i}]`), H2 = H.map(to2);
    if (area2(H2) > 0) { H = H.slice().reverse(); H2 = H2.slice().reverse(); } // holes run clockwise: the same offset widens them
    return { H, H2 };
  });
  const hard = a.hard !== false;
  const topT = ctx.tex(a.top ?? a.texture ?? a.color ?? '#9aa0a8');
  const sideT = ctx.tex(a.side ?? a.top ?? a.texture ?? a.color ?? '#9aa0a8');
  const botT = ctx.tex(a.bottom ?? a.texture ?? a.color ?? '#9aa0a8');
  const lift = (p, d2, h) => add(add(p, add(mul(u, d2[0]), mul(v, d2[1]))), mul(n, h));
  const center = side === 'center';
  // layers of one loop: [displacement2D per point, height per point]
  // K1: a rim chamfer wider than the material between a hole and the outline would push the hole's chamfer
  // through the outer one (open edges): cap it at 0.45 x the narrowest gap between the loops
  let wGap = Infinity;
  if (holes.length && cw > 0) {
    const segD = (p, a2, b2) => { const e = [b2[0] - a2[0], b2[1] - a2[1]], l = e[0] * e[0] + e[1] * e[1]; const t = l > 0 ? Math.max(0, Math.min(1, ((p[0] - a2[0]) * e[0] + (p[1] - a2[1]) * e[1]) / l)) : 0; return Math.hypot(p[0] - a2[0] - e[0] * t, p[1] - a2[1] - e[1] * t); };
    const loopD = (A, B) => { let d = Infinity; for (const p of A) for (let i = 0; i < B.length; i++) d = Math.min(d, segD(p, B[i], B[(i + 1) % B.length])); return d; };
    const L2s = [P2, ...holes.map((h) => h.H2)];
    for (let i = 0; i < L2s.length; i++) for (let j = i + 1; j < L2s.length; j++) wGap = Math.min(wGap, loopD(L2s[i], L2s[j]), loopD(L2s[j], L2s[i]));
    wGap *= 0.45;
  }
  const layersOf = (L2, Tl) => {
    const tMin = Math.min(...Tl);
    const w = Math.min(cw, tMin * 4, wGap), hh = Math.min(chh, center ? tMin / 2 : tMin);
    const off = collapseOffset(L2, w, offset2(L2, L2.map(() => w))), zero = L2.map(() => [0, 0]); // K1: short edges merge instead of turning over
    // W3c: rim_segments n > 1 = a rounded rim (quarter-circle chamfer profile in n steps) instead of one flat chamfer
    const rs = Math.max(1, Math.min(12, Math.round(Number(a.rim_segments) || 1)));
    if (rs > 1 && w > 0 && hh > 0) {
      const arc = (top) => Array.from({ length: rs + 1 }, (_, k) => {
        const th = (Math.PI / 2) * (k / rs), wk = w * (1 - Math.cos(th)), d = collapseOffset(L2, wk, offset2(L2, L2.map(() => wk))), dh = hh * (1 - Math.sin(th));
        return [d, Tl.map((t) => (top ? t / 2 - dh : -t / 2 + dh))];
      });
      if (center) return [...arc(false).reverse(), ...arc(true)];
      return [[zero, Tl.map(() => 0)], ...arc(true).map(([d, h], k) => [d, Tl.map((t, i) => h[i] + t / 2)])];
    }
    if (center) return [[off, Tl.map((t) => -t / 2)], [zero, Tl.map((t) => -t / 2 + hh)], [zero, Tl.map((t) => t / 2 - hh)], [off, Tl.map((t) => t / 2)]];
    return [[zero, Tl.map(() => 0)], [zero, Tl.map((t) => t - hh)], [off, Tl.map((t) => t)]];
  };
  const m = new Mesh();
  const loops = [{ L: P, L2: P2, T, outer: true }, ...holes.map(({ H, H2 }) => {
    // hole thickness: the nearest outline point's value
    const Th = H.map((p) => { let bi = 0, bd = Infinity; P.forEach((q, i) => { const d = len(sub(p, q)); if (d < bd) { bd = d; bi = i; } }); return T[bi]; });
    return { L: H, L2: H2, T: Th, outer: false };
  })];
  const built = loops.map(({ L, L2, T: Tl }) => layersOf(L2, Tl).map(([d, h]) => L.map((p, i) => lift(p, d[i], h[i]))));
  // bands between layers
  for (let li = 0; li < loops.length; li++) {
    const rings = built[li], L2 = loops[li].L2, N = L2.length;
    for (let r = 0; r + 1 < rings.length; r++) for (let i = 0; i < N; i++) {
      const i1 = (i + 1) % N;
      const A = rings[r][i], B = rings[r][i1], C = rings[r + 1][i1], D = rings[r + 1][i];
      const e = [L2[i1][0] - L2[i][0], L2[i1][1] - L2[i][1]];
      const out = norm(add(mul(u, e[1]), mul(v, -e[0]))); // right of a counter-clockwise run = outward (a clockwise hole: into the hole)
      const g = newell([A, B, C, D]);
      if (len(g) < 1e-9) continue;
      // X6: a band between rings at different offsets is a chamfer (rim): tagged for edge_highlight
      const rim = cw > 0 && Math.abs(dot(norm(g), n)) > 0.05 && Math.abs(dot(norm(g), n)) < 0.995, sg = rim ? m.group(sideT) : null, k0 = sg ? sg.faces.length : 0;
      flatFace(m, sideT, uniqLoop([A, B, C, D]), out, hard);
      if (sg) for (let k = k0; k < sg.faces.length; k++) sg.faces[k].rim = true;
    }
  }
  // top and bottom faces (with the hole loops); points merged by the offset are one cap corner
  const last = built[0].length - 1;
  capFace(m, topT, uniqLoop(built[0][last]), n, hard, built.slice(1).map((b) => uniqLoop(b[last])));
  if (a.bottom !== false) capFace(m, botT, uniqLoop(built[0][0]), mul(n, -1), hard, built.slice(1).map((b) => uniqLoop(b[0])));
  return m;
}

// ---------- paint zones (any part) ----------
const ZONE_KEYS = ['x_above', 'x_below', 'y_above', 'y_below', 'z_above', 'z_below'];
/**
 * paint_zones:[{y_below?, y_above?, x_above?, x_below?, z_above?, z_below?, color|texture}] on any part:
 * every face whose centre lies inside all the given half-spaces (the part's own coordinates, before
 * at / rotate) takes that colour; the first matching zone wins. Colour follows a form break (a dark
 * belly under the chine line, a coloured tail) without splitting the part.
 */
export function paintZones(m, zones, ctx) {
  if (!Array.isArray(zones) || !zones.length) throw new Error('paint_zones must be a list: [{y_below:1.2, color:"#2a2e35"}, ..] (faces whose centre is inside every bound take the colour)');
  const Z = zones.map((z, i) => {
    if (!z || typeof z !== 'object' || (z.color === undefined && z.texture === undefined)) throw new Error(`paint_zones[${i}] needs color (or texture) and at least one bound: ${ZONE_KEYS.join(', ')}`);
    const keys = ZONE_KEYS.filter((k) => z[k] !== undefined);
    if (!keys.length) throw new Error(`paint_zones[${i}] needs at least one bound: ${ZONE_KEYS.join(', ')}`);
    for (const k of Object.keys(z)) if (!ZONE_KEYS.includes(k) && k !== 'color' && k !== 'texture') throw new Error(`paint_zones[${i}]: unknown key "${k}" (bounds: ${ZONE_KEYS.join(', ')}; color)`);
    const b = keys.map((k) => [{ x: 0, y: 1, z: 2 }[k[0]], k.endsWith('above') ? 1 : -1, num(z[k], 0, `paint_zones[${i}].${k}`)]);
    return { b, tex: ctx.tex(z.texture ?? z.color) };
  });
  const out = new Mesh();
  for (const [key, g] of m.groups) {
    if (g.overlay || !g.faces) { out.groups.set(key, g); continue; }
    for (const f of g.faces) {
      const c = [0, 0, 0];
      for (let q = 0; q < f.vc; q++) for (let k = 0; k < 3; k++) c[k] += g.pos[(f.v + q) * 3 + k] / f.vc;
      const hit = Z.find((z) => z.b.every(([ax, s, v]) => (s > 0 ? c[ax] >= v : c[ax] <= v)));
      const tg = out.group(hit ? hit.tex : g.tex), base = tg.pos.length / 3, i0 = tg.idx.length;
      for (let q = 0; q < f.vc; q++) { const s = f.v + q; tg.pos.push(g.pos[s * 3], g.pos[s * 3 + 1], g.pos[s * 3 + 2]); tg.nrm.push(g.nrm[s * 3], g.nrm[s * 3 + 1], g.nrm[s * 3 + 2]); tg.uv.push(g.uv[s * 2], g.uv[s * 2 + 1]); }
      for (let q = 0; q < f.ic; q++) tg.idx.push(g.idx[f.i + q] - f.v + base);
      tg.faces.push({ ...f, n: f.n.slice(), v: base, i: i0, ic: f.ic });
    }
  }
  m.groups = out.groups;
  return m;
}
