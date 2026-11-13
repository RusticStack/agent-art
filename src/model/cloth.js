// X4 cloth: a faceted ground sheet (a mat, a tarp, a cloth under an object). A jittered triangle grid of about `facet`
// edge length, lifted by seeded fold noise (fold = the fold height), drawn fold lines (ridges or valleys along a
// segment, the grid snapped onto them so the crease is sharp), and edges that curl up. Every triangle is its own
// flat face (the faceted look under a key light). tone = a soft value gradient across it (vertex colour). marks =
// markings that follow the facets: a copy of the top triangles under them, lifted a little, with a decal texture
// (src/model/marks.js; style "stepped" = pixel-stepped edges). Ground by default: build.js tags its faces so the
// preview frames the object, not the sheet. Lengths are model units (smooth: metres, converted by style.js).
import { Mesh } from './mesh.js';
import { hash3 } from '../util.js';
import { marksToShapes, marksBounds, MARK_HELP, expandOne } from './marks.js';
import { decalRaster } from './bpdecal.js';
import { resolveRead } from './markread.js';

const fin = Number.isFinite;
const U = 32; // default units per metre (smooth parts arrive in internal units: 32 per metre)
export const CLOTH_HELP = 'cloth {size?:[w,d] | points?:[[u,v],..], plane?:"xz"|"xy"|"zy", facet?:0.12, fold?:0.015, seed?, lines?:[{from:[u,v], to:[u,v], h?, w?}], curl?:{h, w, edges?:"all"|["u0","u1","v0","v1"]}, t?:0.003, color, tone?:{from:[u,v], to:[u,v], amount?:0.3}, marks?, mark_style?:"stepped", mark_cell?, read_from? (text reader side: "+z", "-x", "back" or [x,y,z]; default the top / front), ground?:true} (metres; u, v: xz u=+x v=+z, xy u=+x v=+y, zy u=+z v=+y)';

const P3 = { xz: (a, b, h) => [a, h, b], xy: (a, b, h) => [a, b, h], zy: (a, b, h) => [h, b, a] };
const N3 = { xz: [0, 1, 0], xy: [0, 0, 1], zy: [1, 0, 0] };
// text read from the sheet's top: mirrored when the plane's (a, b, normal) frame is left-handed
const MIRRORED = { xz: 'v', xy: false, zy: 'u' }; // which glyph axis to mirror so text reads from the top side

function segDist(p, a, b) {
  const e = [b[0] - a[0], b[1] - a[1]], l = e[0] * e[0] + e[1] * e[1], t = l > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * e[0] + (p[1] - a[1]) * e[1]) / l)) : 0;
  const q = [a[0] + e[0] * t, a[1] + e[1] * t];
  return { d: Math.hypot(p[0] - q[0], p[1] - q[1]), q };
}
function inside(pt, P) {
  let c = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const a = P[i], b = P[j]; if ((a[1] > pt[1]) !== (b[1] > pt[1]) && pt[0] < ((b[0] - a[0]) * (pt[1] - a[1])) / (b[1] - a[1] || 1e-300) + a[0]) c = !c; }
  return c;
}
/** Smooth value noise 0..1 at (x, y) (lattice 1). */
function vnoise(x, y, seed) {
  const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j, s = (t) => t * t * (3 - 2 * t);
  const a = hash3(i, j, seed), b = hash3(i + 1, j, seed), c = hash3(i, j + 1, seed), d = hash3(i + 1, j + 1, seed);
  return (a + (b - a) * s(fx)) * (1 - s(fy)) + (c + (d - c) * s(fx)) * s(fy);
}
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };

/** The cloth's surface: {verts:[[a,b,h]], tris:[[i,j,k]], outline, box} (no mesh yet). Exported for tests. */
export function clothSurface(a) {
  const pl = a.plane ?? 'xz';
  if (!P3[pl]) throw new Error(`cloth plane must be "xz" (lies flat, top +y), "xy" (top +z) or "zy" (top +x); got ${JSON.stringify(a.plane)}`);
  let outline;
  if (a.points !== undefined) {
    if (!Array.isArray(a.points) || a.points.length < 3 || !a.points.every((p) => Array.isArray(p) && fin(+p[0]) && fin(+p[1]))) throw new Error('cloth points must be 3+ points [[u,v],..] on its plane');
    outline = a.points.map((p) => [+p[0], +p[1]]);
  } else {
    const s = a.size ?? [U, U], [w, d] = Array.isArray(s) ? s.map(Number) : [Number(s), Number(s)];
    if (!(w > 0 && d > 0)) throw new Error('cloth size must be [w, d] > 0 (metres)');
    outline = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]];
  }
  const us = outline.map((p) => p[0]), vs = outline.map((p) => p[1]);
  const box = [Math.min(...us), Math.min(...vs), Math.max(...us), Math.max(...vs)], W = box[2] - box[0], D = box[3] - box[1];
  const facet = a.facet ?? 0.12 * U, fold = a.fold ?? 0.015 * U, seed = Math.round(Number(a.seed ?? 1)) || 1;
  if (!(fin(facet) && facet > 0)) throw new Error('cloth facet must be > 0 (the facet size, metres)');
  if (!fin(fold) || fold < 0) throw new Error('cloth fold must be >= 0 (the fold height, metres)');
  const nu = Math.max(1, Math.round(W / facet)), nv = Math.max(1, Math.round(D / facet));
  if ((nu + 1) * (nv + 1) > 40000) throw new Error(`cloth: ${(nu + 1) * (nv + 1)} grid points (size / facet); make facet larger (at most 40000 points)`);
  const su = W / nu, sv = D / nv, rect = a.points === undefined || (outline.length === 4 && outline.every(([u, v]) => (Math.abs(u - box[0]) < 1e-9 || Math.abs(u - box[2]) < 1e-9) && (Math.abs(v - box[1]) < 1e-9 || Math.abs(v - box[3]) < 1e-9)));
  const lines = (a.lines ?? []).map((L, i) => {
    const pt = (p) => Array.isArray(p) && fin(+p[0]) && fin(+p[1]);
    if (!L || !pt(L.from) || !pt(L.to)) throw new Error(`cloth lines[${i}] must be {from:[u,v], to:[u,v], h?, w?} (a fold line; h > 0 a ridge, < 0 a valley, metres)`);
    return { a: L.from.map(Number), b: L.to.map(Number), h: fin(L.h) ? L.h : Math.max(fold, 0.004 * U) * 1.5, w: fin(L.w) && L.w > 0 ? L.w : Math.max(su, sv) * 1.5 };
  });
  const C = a.curl;
  let curl = null;
  if (C !== undefined && C !== null && C !== false) {
    if (!C || typeof C !== 'object' || !fin(C.h) || !fin(C.w) || !(C.w > 0)) throw new Error('cloth curl must be {h (how far the edge lifts), w (how far in it starts), edges?:"all"|["u0","u1","v0","v1"]} (metres)');
    const e = C.edges ?? 'all', E = e === 'all' ? ['u0', 'u1', 'v0', 'v1'] : [].concat(e);
    if (E.some((x) => !['u0', 'u1', 'v0', 'v1'].includes(x))) throw new Error('cloth curl.edges: "all" or any of "u0" (the low-u edge), "u1", "v0", "v1"');
    curl = { h: C.h, w: C.w, E: new Set(E) };
  }
  // grid points: interior points jittered (irregular facets), edge points slide along their edge, corners fixed
  const verts = [], id = (i, j) => j * (nu + 1) + i;
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    let u = box[0] + i * su, v = box[1] + j * sv;
    const ju = (hash3(i * 3 + 1, j * 7 + 2, seed) - 0.5) * 0.55, jv = (hash3(i * 5 + 3, j * 11 + 4, seed + 17) - 0.5) * 0.55;
    if (i > 0 && i < nu) u += ju * su;
    if (j > 0 && j < nv) v += jv * sv;
    let p = [u, v], edge = i === 0 || i === nu || j === 0 || j === nv;
    if (!rect && !inside(p, outline)) { let best = null; for (let k = 0; k < outline.length; k++) { const r = segDist(p, outline[k], outline[(k + 1) % outline.length]); if (!best || r.d < best.d) best = r; } p = best.q; edge = true; }
    // fold lines: points near a line move onto it, so the crease runs straight along the drawn line
    if (!edge) for (const L of lines) { const r = segDist(p, L.a, L.b); if (r.d < 0.45 * Math.min(su, sv)) { p = r.q; break; } }
    verts.push([p[0], p[1], 0]);
  }
  const ns = Math.max(su, sv) * 2.6;
  verts.forEach((q, vi) => {
    // broad folds + smaller ripples + a per-point share (neighbouring facets tilt differently: the faceted look)
    let h = fold * (0.55 * vnoise(q[0] / ns, q[1] / ns, seed) + 0.25 * vnoise(q[0] / (ns * 0.45) + 13.1, q[1] / (ns * 0.45) - 7.7, seed + 5) + 0.2 * hash3(vi, 71, seed + 9));
    for (const L of lines) { const r = segDist(q, L.a, L.b); if (r.d < L.w) h += L.h * (1 - r.d / L.w); }
    if (curl) {
      let de = Infinity;
      if (rect) { if (curl.E.has('u0')) de = Math.min(de, q[0] - box[0]); if (curl.E.has('u1')) de = Math.min(de, box[2] - q[0]); if (curl.E.has('v0')) de = Math.min(de, q[1] - box[1]); if (curl.E.has('v1')) de = Math.min(de, box[3] - q[1]); }
      else for (let k = 0; k < outline.length; k++) de = Math.min(de, segDist(q, outline[k], outline[(k + 1) % outline.length]).d);
      if (de < curl.w) h += curl.h * (1 - Math.max(0, de) / curl.w) ** 2;
    }
    q[2] = Math.max(0, h);
  });
  const tris = [];
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const A = id(i, j), B = id(i + 1, j), Cc = id(i + 1, j + 1), Dd = id(i, j + 1);
    const T = hash3(i * 13 + 5, j * 17 + 9, seed + 3) < 0.5 ? [[A, B, Cc], [A, Cc, Dd]] : [[A, B, Dd], [B, Cc, Dd]];
    for (const t of T) {
      const c = [(verts[t[0]][0] + verts[t[1]][0] + verts[t[2]][0]) / 3, (verts[t[0]][1] + verts[t[1]][1] + verts[t[2]][1]) / 3];
      const ar = (verts[t[1]][0] - verts[t[0]][0]) * (verts[t[2]][1] - verts[t[0]][1]) - (verts[t[2]][0] - verts[t[0]][0]) * (verts[t[1]][1] - verts[t[0]][1]);
      if (Math.abs(ar) < 1e-9 * su * sv || (!rect && !inside(c, outline))) continue;
      tris.push(t);
    }
  }
  return { verts, tris, outline, box, plane: pl, su, sv, nu, nv };
}

/** cloth builder -> Mesh (top facets, flat underside at the base, an edge skirt; marks as a lifted decal copy). */
export function cloth(a, ctx) {
  const S = clothSurface(a), pl = S.plane, to3 = P3[pl], n0 = N3[pl];
  const t = a.t ?? 0.003 * U;
  if (!fin(t) || t <= 0) throw new Error('cloth t must be > 0 (the sheet thickness, metres)');
  const tex = ctx.tex(a.texture ?? a.color ?? '#8c2a24');
  const m = new Mesh(), V = S.verts;
  // tone: bright at `from`, dark at `to` (amount = the total swing), per vertex (exported as vertex colour)
  let toneOf = null;
  if (a.tone !== undefined && a.tone !== null && a.tone !== false) {
    const T = a.tone, ok = (p) => Array.isArray(p) && fin(+p[0]) && fin(+p[1]);
    if (!T || !ok(T.from) || !ok(T.to)) throw new Error('cloth tone must be {from:[u,v] (the bright side), to:[u,v] (the dark side), amount?:0.3} (metres on its plane)');
    const amt = T.amount ?? 0.3, d = [T.to[0] - T.from[0], T.to[1] - T.from[1]], l2 = d[0] * d[0] + d[1] * d[1] || 1;
    if (!fin(amt) || amt < 0 || amt > 0.9) throw new Error('cloth tone.amount must be 0..0.9 (0.3 = a soft gradient)');
    toneOf = (q) => { const s = Math.max(0, Math.min(1, ((q[0] - T.from[0]) * d[0] + (q[1] - T.from[1]) * d[1]) / l2)); return +(1 + amt * (0.5 - s)).toFixed(4); };
  }
  const flatN = (P) => { let n = unit(cross(sub(P[1], P[0]), sub(P[2], P[0]))); if (n[0] * n0[0] + n[1] * n0[1] + n[2] * n0[2] < 0) n = n.map((x) => -x); return n; };
  const top = [];
  for (const tr of S.tris) {
    const P = tr.map((k) => to3(V[k][0], V[k][1], V[k][2] + t));
    const n = flatN(P), f = m.face(tex, P, n, tr.map((k) => [V[k][0] / U, V[k][1] / U]), n, 0);
    f.hard = true;
    if (toneOf) f.vtone = tr.map((k) => toneOf(V[k]));
    top.push({ tr, P, n });
  }
  // underside: the same triangles flat at the base (one face per triangle keeps any outline exact)
  const neg = n0.map((x) => -x);
  for (const tr of S.tris) { const f = m.face(tex, tr.map((k) => to3(V[k][0], V[k][1], 0)), neg, tr.map((k) => [V[k][0] / U, V[k][1] / U]), neg, 0); f.hard = true; if (toneOf) f.vtone = tr.map((k) => toneOf(V[k])); }
  // edge skirt: boundary edges (used by one triangle) closed down to the base
  const cnt = new Map(), key = (x, y) => (x < y ? `${x},${y}` : `${y},${x}`);
  for (const tr of S.tris) for (let e = 0; e < 3; e++) { const k = key(tr[e], tr[(e + 1) % 3]); cnt.set(k, (cnt.get(k) ?? 0) + 1); }
  const cx = (S.box[0] + S.box[2]) / 2, cy = (S.box[1] + S.box[3]) / 2;
  for (const tr of S.tris) for (let e = 0; e < 3; e++) {
    const i = tr[e], j = tr[(e + 1) % 3];
    if (cnt.get(key(i, j)) !== 1) continue;
    const P = [to3(V[i][0], V[i][1], 0), to3(V[j][0], V[j][1], 0), to3(V[j][0], V[j][1], V[j][2] + t), to3(V[i][0], V[i][1], V[i][2] + t)];
    const mid = [(V[i][0] + V[j][0]) / 2 - cx, (V[i][1] + V[j][1]) / 2 - cy], out = unit(to3(mid[0], mid[1], 0));
    const f = m.face(tex, P, out, [[0, 0], [1, 0], [1, 1], [0, 1]], out, 0);
    f.hard = true;
    if (toneOf) f.vtone = [toneOf(V[i]), toneOf(V[j]), toneOf(V[j]), toneOf(V[i])];
  }
  // marks: a decal over the marks' bounds on a lifted copy of the top triangles under them (they follow the facets)
  let marks = a.marks;
  let stats = null;
  if (marks !== undefined && marks !== null) {
    if (!Array.isArray(marks)) throw new Error(`cloth marks must be a list: ${MARK_HELP}`);
    const flip = a.flip_text ? (MIRRORED[pl] ? false : 'u') : MIRRORED[pl];
    // X10 item 4: text turned / mirrored for the reader it names (read_from on the mark or the cloth)
    const o3 = to3(0, 0, 0), uw = sub(to3(1, 0, 0), o3), vw = sub(to3(0, 1, 0), o3);
    // INT8: a badge read for a reader: expanded first, so its letters turn / mirror for the reader (the shape stays)
    marks = marks.flatMap((q, i) => (q && q.badge !== undefined && q.text !== undefined && (q.read_from ?? a.read_from) !== undefined
      ? expandOne(q, `cloth marks[${i}]`).map((e) => (e.text !== undefined && q.read_from !== undefined ? { ...e, read_from: q.read_from } : e))
      : [q]));
    marks = marks.map((q, i) => resolveRead(q, { uw, vw, n0, flip0: flip }, a.read_from, `cloth marks[${i}]`));
    const defs = { style: a.mark_style, cell: a.mark_cell, flip, origin: [S.box[0], S.box[1]] };
    const B = marksBounds(marks, flip, 0.002 * U);
    if (B) {
      const { shapes, cells } = marksToShapes(marks, B, defs, 'cloth marks');
      const bw = B[2] - B[0], bh = B[3] - B[1], cs = marks.filter((q) => (q.style ?? defs.style) === 'stepped').map((q) => q.cell ?? a.mark_cell).filter((c) => fin(c) && c > 0), step = Math.min(0.003 * U, ...cs.map((c) => c / 4));
      const W = Math.max(8, Math.min(2048, Math.round(bw / step))), H = Math.max(8, Math.min(2048, Math.round(bh / step)));
      const k0 = `cloth:${JSON.stringify([W, H, shapes])}`;
      const data = decalRaster(W, H, shapes, []);
      const dt = { key: k0, name: `decal_${hashStr(k0)}`, width: W, height: H, data, gen: true, decal: true };
      const lift = a.mark_lift ?? 0.0006 * U;
      let n = 0;
      for (const { tr, n: nn } of top) {
        const q = tr.map((k) => V[k]);
        if (Math.max(...q.map((p) => p[0])) < B[0] || Math.min(...q.map((p) => p[0])) > B[2] || Math.max(...q.map((p) => p[1])) < B[1] || Math.min(...q.map((p) => p[1])) > B[3]) continue;
        // clipped to the marks' box (the texture must not repeat past it); the triangle is planar, so heights interpolate
        const poly = clipBox(q, B);
        if (poly.length < 3) continue;
        const P = poly.map((p) => { const b = to3(p[0], p[1], p[2] + t); return [b[0] + nn[0] * lift, b[1] + nn[1] * lift, b[2] + nn[2] * lift]; });
        const f = m.face(dt, P, nn, poly.map((p) => [Math.min(1, Math.max(0, (p[0] - B[0]) / bw)), Math.min(1, Math.max(0, 1 - (p[1] - B[1]) / bh))]), nn, 0);
        f.hard = true;
        n++;
      }
      stats = { marks: marks.length, triangles: n, texture: [W, H], ...(cells ? { stepped_cells: cells } : {}) };
    }
  }
  m.clothStats = { triangles: S.tris.length, grid: [S.nu, S.nv], ...(stats ? { marks: stats } : {}) };
  return m;
}
/** A polygon of [u, v, h] points clipped to the box [u0, v0, u1, v1] (h interpolated along the clipped edges). */
function clipBox(P, B) {
  const planes = [[0, B[0], 1], [0, B[2], -1], [1, B[1], 1], [1, B[3], -1]];
  let out = P;
  for (const [ax, val, sg] of planes) {
    const inp = out; out = [];
    for (let i = 0; i < inp.length; i++) {
      const a = inp[i], b = inp[(i + 1) % inp.length], da = (a[ax] - val) * sg, db = (b[ax] - val) * sg;
      if (da >= 0) out.push(a);
      if ((da >= 0) !== (db >= 0)) { const s = da / (da - db); out.push([a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s, a[2] + (b[2] - a[2]) * s]); }
    }
    if (out.length < 3) return [];
  }
  return out;
}
function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }
