// Z1 (L11): decals that follow the BUILT surface. A wrap_decal part is laid on the finished triangles of the parts it
// names (after cuts and body joins), so one decal covers chamfers, round faces, recess floors and several parts at once.
// - project: straight along read_from (like a slide projector); faces steeper than angle are left bare.
// - wrap "up" | "right": the decal bends round that axis of its own frame. The outer section of the parts is measured
//   slice by slice (the farthest surface seen from the bend axis), and the decal's width runs along its arc length, so a
//   stripe keeps its true width past the silhouette, over corners and round the back.
// Every piece is the host triangle clipped to the decal's rectangle and lifted off its own face: facets stay facets.
import { Mesh } from './mesh.js';
import { decalRaster, decalBasis } from './bpdecal.js';
import { screenGraphics } from './formdecal.js';
import { applyP } from './math.js';

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const TAU = Math.PI * 2;
const wrapPi = (x) => x - TAU * Math.round(x / TAU);
const clampI = (i, n) => (i < 0 ? 0 : i > n - 1 ? n - 1 : i);

/** Host triangles of a mesh: faces passing pick(f, g) -> [{p:[a,b,c], vn:[na,nb,nc], n, f}] (overlay shells and decal textures are skipped). */
export function hostTriangles(mesh, pick = () => true) {
  const out = [];
  for (const g of mesh.groups.values()) {
    if (g.overlay || !g.faces || g.tex.decal) continue;
    const P = (v) => [g.pos[v * 3], g.pos[v * 3 + 1], g.pos[v * 3 + 2]], N = (v) => [g.nrm[v * 3], g.nrm[v * 3 + 1], g.nrm[v * 3 + 2]];
    for (const f of g.faces) {
      if (!pick(f, g)) continue;
      for (let i = f.i; i < f.i + f.ic; i += 3) {
        const a = g.idx[i], b = g.idx[i + 1], c = g.idx[i + 2], p = [P(a), P(b), P(c)];
        const e1 = sub(p[1], p[0]), e2 = sub(p[2], p[0]);
        const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]], l = Math.hypot(n[0], n[1], n[2]);
        if (!(l > 1e-12)) continue;
        out.push({ p, vn: [N(a), N(b), N(c)], n: [n[0] / l, n[1] / l, n[2] / l], f });
      }
    }
  }
  return out;
}

/** The segments where the plane b = bj cuts the triangles (2D points from to2). */
function sliceSegments(T, B, bj, to2, out) {
  out.length = 0;
  for (let t = 0; t < T.length; t++) {
    const b = B[t];
    if ((b[0] < bj && b[1] < bj && b[2] < bj) || (b[0] > bj && b[1] > bj && b[2] > bj)) continue;
    const X = [];
    for (let k = 0; k < 3 && X.length < 2; k++) {
      const k2 = (k + 1) % 3, d0 = b[k] - bj, d1 = b[k2] - bj;
      if ((d0 < 0) === (d1 < 0) || d0 === d1) continue;
      X.push(to2(lerp3(T[t].p[k], T[t].p[k2], d0 / (d0 - d1))));
    }
    if (X.length === 2) out.push(X[0], X[1]);
  }
  return out;
}

/**
 * Lay a decal on host triangles. F = {c (centre), n (read from), u (up), r (right)} (unit axes); o = {size:[w,h], wrap:
 * false | "up" | "right", reach, angle (deg), lift, depth?}. -> {polys:[{P, N, UV, n, f}], stats}. UV: u right, v up (0..1).
 */
export function wrapDecal(tris, F, o) {
  const wrap = o.wrap === true ? 'up' : o.wrap || false;
  if (wrap !== false && wrap !== 'up' && wrap !== 'right') throw new Error(`wrap must be "up" or "right" (the decal's own axis it bends round), true (= "up") or false (straight projection); got ${JSON.stringify(o.wrap)}`);
  // bending round the decal's right axis = the same job in a frame turned a quarter (up' = -right, right' = up)
  const turned = wrap === 'right';
  const n = F.n, u = turned ? F.r.map((x) => -x) : F.u, r = turned ? F.u : F.r;
  const [w, h] = turned ? [o.size[1], o.size[0]] : o.size;
  const lift = o.lift ?? 0, reach = o.reach ?? 0.15 * Math.min(w, h);
  const cosA = Math.cos(((o.angle ?? (wrap ? 89 : 80)) * Math.PI) / 180);
  // ---- candidates: triangles inside the decal's band along its up axis (and, projected, along its right axis)
  let c = F.c;
  const T = [], B = [];
  const band = (cc) => {
    T.length = 0; B.length = 0;
    for (const t of tris) {
      const b = t.p.map((p) => dot(sub(p, cc), u));
      if (Math.max(...b) < -h / 2 || Math.min(...b) > h / 2) continue;
      if (!wrap) { const a = t.p.map((p) => dot(sub(p, cc), r)); if (Math.max(...a) < -w / 2 || Math.min(...a) > w / 2) continue; }
      T.push(t); B.push(b);
    }
  };
  band(c);
  const none = { polys: [], stats: { triangles: 0, covered: 0, hosts: 0 } };
  if (!T.length) return none;
  // ---- the bend axis (wrap): through the middle of the parts behind the centre, along up
  let pivot = c;
  if (wrap) {
    let depth = o.depth;
    if (!(depth > 0)) { // the parts' extent along the reading direction, on the line through the centre
      let lo = Infinity, hi = -Infinity;
      for (const t of T) {
        const q = t.p.map((p) => { const x = sub(p, c); return [dot(x, r), dot(x, u), dot(x, n)]; });
        // does the line (a = 0, b = 0) pass through the triangle? barycentric test in the (r, u) plane
        const d = (q[1][1] - q[2][1]) * (q[0][0] - q[2][0]) + (q[2][0] - q[1][0]) * (q[0][1] - q[2][1]);
        if (Math.abs(d) < 1e-14) continue;
        const l0 = ((q[1][1] - q[2][1]) * (0 - q[2][0]) + (q[2][0] - q[1][0]) * (0 - q[2][1])) / d, l1 = ((q[2][1] - q[0][1]) * (0 - q[2][0]) + (q[0][0] - q[2][0]) * (0 - q[2][1])) / d, l2 = 1 - l0 - l1;
        if (l0 < -1e-9 || l1 < -1e-9 || l2 < -1e-9) continue;
        const z = l0 * q[0][2] + l1 * q[1][2] + l2 * q[2][2];
        if (z < lo) lo = z; if (z > hi) hi = z;
      }
      if (hi === -Infinity) throw new Error('a wrapped decal needs a part behind its centre: move at onto the part (read_from points out of the face), or give depth (the distance from at to the bend axis)');
      const mz = (hi + lo) / 2; // the middle of the parts on that line
      pivot = [c[0] + n[0] * mz, c[1] + n[1] * mz, c[2] + n[2] * mz];
    } else pivot = [c[0] - n[0] * depth, c[1] - n[1] * depth, c[2] - n[2] * depth];
  }
  // ---- envelope table: per slice along up, the outermost surface (project: height along n over a; wrap: radius over the angle)
  const NA = wrap ? 720 : Math.max(8, Math.min(160, Math.round(96 * Math.min(1, w / h) + 16))), NB = wrap ? 48 : Math.max(8, Math.min(160, Math.round(96 * Math.min(1, h / w) + 16)));
  const E = new Float64Array(NA * NB).fill(-Infinity);
  const o2 = wrap ? pivot : c;
  const to2 = wrap ? (p) => { const x = sub(p, o2); return [dot(x, n), dot(x, r)]; } : (p) => { const x = sub(p, o2); return [dot(x, r), dot(x, n)]; };
  const Bo = wrap ? T.map((t) => t.p.map((p) => dot(sub(p, o2), u))) : B;
  const seg = [], da = wrap ? TAU / NA : w / NA, db = h / NB;
  for (let j = 0; j < NB; j++) {
    sliceSegments(T, Bo, -h / 2 + (j + 0.5) * db, to2, seg);
    for (let s = 0; s < seg.length; s += 2) {
      const P0 = seg[s], P1 = seg[s + 1];
      if (wrap) {
        const t0 = Math.atan2(P0[1], P0[0]), dt = wrapPi(Math.atan2(P1[1], P1[0]) - t0), lo = Math.min(t0, t0 + dt), hi = Math.max(t0, t0 + dt);
        const ex = P1[0] - P0[0], ey = P1[1] - P0[1], cr0 = P0[0] * ey - P0[1] * ex;
        for (let i = Math.ceil((lo + Math.PI) / da - 0.5); i <= Math.floor((hi + Math.PI) / da - 0.5); i++) {
          const th = -Math.PI + (i + 0.5) * da, den = Math.cos(th) * ey - Math.sin(th) * ex;
          if (Math.abs(den) < 1e-14) continue;
          const R = cr0 / den, k = j * NA + (((i % NA) + NA) % NA);
          if (R > E[k]) E[k] = R;
        }
      } else {
        const lo = Math.min(P0[0], P1[0]), hi = Math.max(P0[0], P1[0]);
        for (let i = Math.max(0, Math.ceil((lo + w / 2) / da - 0.5)); i <= Math.min(NA - 1, Math.floor((hi + w / 2) / da - 0.5)); i++) {
          const a = -w / 2 + (i + 0.5) * da, t = hi - lo < 1e-14 ? 0 : (a - P0[0]) / (P1[0] - P0[0]), z = P0[1] + (P1[1] - P0[1]) * t, k = j * NA + i;
          if (z > E[k]) E[k] = z;
        }
      }
    }
  }
  // ---- arc length along each slice (wrap): S[j][i] at the angle of sample i, 0 at the reading direction
  let S = null, C = null;
  if (wrap) {
    S = new Float64Array(NA * NB); C = new Float64Array(NB);
    const Rf = new Float64Array(NA), ok = new Uint8Array(NB);
    for (let j = 0; j < NB; j++) {
      let last = -1;
      for (let i = 0; i < NA; i++) if (E[j * NA + i] > 0) last = i;
      if (last < 0) continue;
      ok[j] = 1;
      let v = E[j * NA + last];
      for (let i = 0; i < NA; i++) { if (E[j * NA + i] > 0) v = E[j * NA + i]; Rf[i] = v; } // a gap (the open end of a part) keeps the radius before it
      let s = 0;
      for (let i = 0; i < NA; i++) {
        S[j * NA + i] = s;
        const R0 = Rf[i], R1 = Rf[(i + 1) % NA];
        s += Math.sqrt(R0 * R0 + R1 * R1 - 2 * R0 * R1 * Math.cos(da));
      }
      C[j] = s;
      const i0 = NA / 2, s0 = (S[j * NA + i0 - 1] + S[j * NA + i0]) / 2; // angle 0 lies between samples NA/2 - 1 and NA/2
      for (let i = 0; i < NA; i++) S[j * NA + i] -= s0;
    }
    if (!ok.some((x) => x)) return none;
    for (let j = 0; j < NB; j++) if (!ok[j]) { // a slice past the end of the parts: the nearest measured slice
      let q = -1;
      for (let d = 1; d < NB && q < 0; d++) { if (j - d >= 0 && ok[j - d]) q = j - d; else if (j + d < NB && ok[j + d]) q = j + d; }
      for (let i = 0; i < NA; i++) S[j * NA + i] = S[q * NA + i];
      C[j] = C[q];
    }
  }
  const sAt = (th, b) => { // arc length at angle th (any turn) on the slice at b
    const k = Math.floor((th + Math.PI) / TAU), t = (th + Math.PI - k * TAU) / da - 0.5;
    const fj = clampF((b + h / 2) / db - 0.5, NB - 1), j0 = Math.floor(fj), j1 = Math.min(NB - 1, j0 + 1), tj = fj - j0;
    const at = (j) => {
      const i0 = Math.floor(t), ti = t - i0;
      const a0 = i0 < 0 ? S[j * NA + NA - 1] - C[j] : S[j * NA + i0], a1 = i0 + 1 >= NA ? S[j * NA] + C[j] : S[j * NA + i0 + 1];
      return a0 + (a1 - a0) * ti + k * C[j];
    };
    return at(j0) * (1 - tj) + at(j1) * tj;
  };
  const envAt = (a, b) => { // the lowest envelope near (a, b): lenient at steps
    const j = clampI(Math.floor((b + h / 2) / db), NB);
    const i = wrap ? Math.floor((wrapPi(a) + Math.PI) / da) : clampI(Math.floor((a + w / 2) / da), NA);
    let m = Infinity;
    for (let d = -1; d <= 1; d++) { const ii = wrap ? (((i + d) % NA) + NA) % NA : clampI(i + d, NA), v = E[j * NA + ii]; if (v < m) m = v; }
    return m;
  };
  // ---- clip every candidate triangle to the decal's rectangle in decal space
  const polys = [], hosts = new Set();
  let area = 0, ntri = 0;
  for (let t = 0; t < T.length; t++) {
    const tr = T[t];
    let V; // per vertex: {p, n, U, V, a, hgt}
    if (wrap) {
      const q = tr.p.map((p) => { const x = sub(p, pivot), b = dot(x, u), xn = dot(x, n), xr = dot(x, r); return { b, th: Math.atan2(xr, xn), rho: Math.hypot(xn, xr) }; });
      const cx = sub([(tr.p[0][0] + tr.p[1][0] + tr.p[2][0]) / 3, (tr.p[0][1] + tr.p[1][1] + tr.p[2][1]) / 3, (tr.p[0][2] + tr.p[1][2] + tr.p[2][2]) / 3], pivot);
      const thc = Math.atan2(dot(cx, r), dot(cx, n));
      const rad = [Math.cos(thc) * n[0] + Math.sin(thc) * r[0], Math.cos(thc) * n[1] + Math.sin(thc) * r[1], Math.cos(thc) * n[2] + Math.sin(thc) * r[2]];
      if (dot(tr.n, rad) <= cosA) continue;
      V = q.map((x, k) => { const th = thc + wrapPi(x.th - thc); return { p: tr.p[k], n: tr.vn[k], s: sAt(th, x.b), cj: x.b, U: 0, V: x.b / h + 0.5, a: th, hgt: x.rho }; });
    } else {
      if (dot(tr.n, n) <= cosA) continue;
      V = tr.p.map((p, k) => { const x = sub(p, c); return { p, n: tr.vn[k], U: dot(x, r) / w + 0.5, V: dot(x, u) / h + 0.5, a: dot(x, r), hgt: dot(x, n) }; });
    }
    for (const turn of wrap ? [0, -1, 1] : [0]) {
      let Pg = V;
      if (wrap) { // the same face one turn on: a decal longer than the way round, or one that crosses the back
        Pg = V.map((v) => ({ ...v, U: (v.s + turn * circ(C, v.cj, h, db, NB)) / w + 0.5 }));
        if (Math.max(...Pg.map((v) => v.U)) <= 0 || Math.min(...Pg.map((v) => v.U)) >= 1) continue;
      }
      for (const [key, sg] of [['U', 1], ['U', -1], ['V', 1], ['V', -1]]) { Pg = clipHalf(Pg, key, sg > 0 ? 0 : 1, sg); if (Pg.length < 3) break; } // against u >= 0, u <= 1, v >= 0, v <= 1
      if (Pg.length < 3) continue;
      // hidden under other parts = deeper than reach below the outer surface. A piece that is partly hidden is halved
      // (to 1/32 of the decal) and its hidden halves dropped, so nothing is laid under a part that covers the host
      const hid = (v) => v.hgt < envAt(v.a, (v.V - 0.5) * h) - reach;
      const emit = (Q, level) => {
        const mid = Q.reduce((s, v) => ({ a: s.a + v.a / Q.length, V: s.V + v.V / Q.length, U: s.U + v.U / Q.length, hgt: s.hgt + v.hgt / Q.length }), { a: 0, V: 0, U: 0, hgt: 0 });
        const hm = hid(mid), nh = Q.reduce((s, v) => s + (hid(v) ? 1 : 0), hm ? 1 : 0);
        if (nh === Q.length + 1) return;
        if (nh > 0 && level < 5) {
          const us = Q.map((v) => v.U), vs = Q.map((v) => v.V), du = (Math.max(...us) - Math.min(...us)) * w, dv = (Math.max(...vs) - Math.min(...vs)) * h;
          const key = du >= dv ? 'U' : 'V', k0 = key === 'U' ? (Math.max(...us) + Math.min(...us)) / 2 : (Math.max(...vs) + Math.min(...vs)) / 2;
          for (const sg of [1, -1]) { const H = clipHalf(Q, key, k0, sg); if (H.length >= 3) emit(H, level + 1); }
          return;
        }
        if (nh > 0 && hm) return;
        let A2 = 0;
        for (let i = 1; i < Q.length - 1; i++) A2 += Math.abs((Q[i].U - Q[0].U) * (Q[i + 1].V - Q[0].V) - (Q[i + 1].U - Q[0].U) * (Q[i].V - Q[0].V));
        if (!(A2 > 1e-12) && !wrap) return;
        area += A2 / 2; ntri += Q.length - 2;
        if (tr.f && tr.f.hp !== undefined) hosts.add(tr.f.hp);
        const uv = turned ? (v) => [1 - v.V, v.U] : (v) => [v.U, v.V];
        polys.push({ P: Q.map((v) => [v.p[0] + tr.n[0] * lift, v.p[1] + tr.n[1] * lift, v.p[2] + tr.n[2] * lift]), N: Q.map((v) => { const l = Math.hypot(v.n[0], v.n[1], v.n[2]) || 1; return [v.n[0] / l, v.n[1] / l, v.n[2] / l]; }), UV: Q.map(uv), n: tr.n, f: tr.f });
      };
      emit(Pg, 0);
    }
  }
  return { polys, stats: { triangles: ntri, covered: Math.round(area * 1000) / 1000, hosts: hosts.size, ...(wrap ? { girth: Math.round((C[NB >> 1] ?? 0) * 1e4) / 1e4 } : {}) }, hostIds: [...hosts] };
}
/** Sutherland-Hodgman: the part of polygon Pg with sg * (v[key] - k0) >= 0 (vertices carry p, n, U, V, a, hgt). */
function clipHalf(Pg, key, k0, sg) {
  const dist = (v) => sg * (v[key] - k0), next = [];
  for (let i = 0; i < Pg.length; i++) {
    const A = Pg[i], Bv = Pg[(i + 1) % Pg.length], dA = dist(A), dB = dist(Bv);
    if (dA >= 0) next.push(A);
    if ((dA >= 0) !== (dB >= 0)) { const k = dA / (dA - dB); next.push({ p: lerp3(A.p, Bv.p, k), n: lerp3(A.n, Bv.n, k), U: A.U + (Bv.U - A.U) * k, V: A.V + (Bv.V - A.V) * k, a: A.a + (Bv.a - A.a) * k, hgt: A.hgt + (Bv.hgt - A.hgt) * k }); }
  }
  return next;
}
const clampF = (x, hi) => (x < 0 ? 0 : x > hi ? hi : x);
function circ(C, b, h, db, NB) { const fj = clampF((b + h / 2) / db - 0.5, NB - 1), j0 = Math.floor(fj), j1 = Math.min(NB - 1, j0 + 1); return C[j0] + (C[j1] - C[j0]) * (fj - j0); }

function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }
const TEX = new Map();
/** The decal texture of a wrap_decal part (same raster as bp_decal: shapes, text, screen, glow). */
export function wrapDecalTexture(a) {
  const [W, H] = Array.isArray(a.px) ? a.px.map((x) => Math.max(4, Math.min(2048, Math.round(x)))) : [256, 256];
  const scr = a.screen ? screenGraphics(a.screen) : null;
  const shapes = [...(scr ? scr.shapes : []), ...(a.shapes ?? [])], text = [...(scr ? scr.text : []), ...(a.text ?? [])], glow = a.glow ?? !!scr;
  const key = `bpd:${JSON.stringify([W, H, shapes, text, !!glow])}`; // the bp_decal key: the same picture is one texture
  let t = TEX.get(key);
  if (!t) {
    const data = decalRaster(W, H, shapes, text);
    t = { key, name: `decal_${hashStr(key)}`, width: W, height: H, data, gen: true, decal: true, ...(glow ? { emissive: data } : {}) };
    if (TEX.size > 32) TEX.clear();
    TEX.set(key, t);
  }
  return t;
}

export const WRAP_DECAL_SKIP = new Set(['wrap_decal', 'bp_decal', 'decal', 'cloth', 'light', 'body']);
/**
 * Build the wrap_decal parts of a definition onto the finished mesh (faces carry f.hp = the part they belong to after
 * cuts and joins). items: [{i, p (the part, internal units), mats (its placement matrices)}]; joined: part -> its body.
 * -> the records per part: {i, triangles, covered, hosts, ms}.
 */
export function applyWrapDecals(def, mesh, items, { joined = new Map(), node = () => undefined, nested = false, upm = 1 } = {}) {
  const out = [];
  for (const { i, p, mats } of items) {
    const t0 = performance.now();
    const size = Array.isArray(p.size) ? p.size.map(Number) : [Number(p.size), Number(p.size)];
    if (!(size[0] > 0) || !(size[1] > 0)) throw new Error('size must be [w, h] > 0 (w along the decal\'s right, h along its up)');
    // hosts: on = part ids / names / blueprint path ids (a part inside a body = the body); default every solid part
    let hostSet = null;
    if (p.on !== undefined && p.on !== null && p.on !== 'all') {
      const list = Array.isArray(p.on) ? p.on : [p.on];
      hostSet = new Set();
      for (const k of list) {
        const hit = [];
        def.parts.forEach((q, j) => { if (q && j !== i && !q.boolean && q.type !== 'wrap_decal' && (q.id === k || q.name === k || q.tag === k || (typeof q.id === 'string' && q.id.replace(/^bp:/, '') === k) || j === k)) hit.push(j); });
        if (!hit.length) throw new Error(`on "${k}" is not a part id, name or tag (parts: ${def.parts.filter((q) => q && !q.boolean && q.type !== 'wrap_decal' && (q.id ?? q.name)).map((q) => q.id ?? q.name).slice(0, 12).join(', ') || 'none have an id'})`);
        for (const j of hit) hostSet.add(joined.has(j) ? joined.get(j) : j);
      }
    }
    const skip = new Set();
    def.parts.forEach((q, j) => { if (q && (q.type === 'wrap_decal' || q.type === 'bp_decal' || q.type === 'decal' || q.type === 'cloth' || q.type === 'light')) skip.add(j); });
    const tris = hostTriangles(mesh, (f) => f.hp !== undefined && (hostSet ? hostSet.has(f.hp) : !skip.has(f.hp)));
    const tex = wrapDecalTexture(p), m = new Mesh();
    const rec = { i, triangles: 0, covered: 0, hosts: 0 };
    for (const mm of mats) {
      const c = applyP(mm, [0, 0, 0]), dir = (v) => sub(applyP(mm, v), c);
      const B = decalBasis(dir(p.read_from ?? [1, 0, 0]), p.up ? dir(p.up) : undefined); // r is rebuilt from up and n: a mirrored copy still reads the right way
      const r = wrapDecal(tris, { c, ...B }, { size, wrap: p.wrap, reach: p.reach, angle: p.angle, lift: p.lift ?? 0.00015 * upm, depth: p.depth });
      for (const q of r.polys) {
        const f = m.face(tex, q.P, q.N, q.UV.map(([U, V]) => [U, 1 - V]), q.n, 0);
        for (const k of ['crease', 'nm', 'soft', 'hard']) if (q.f && q.f[k] !== undefined) f[k] = q.f[k];
        const nd = node(i);
        if (nd !== undefined && nd !== null) f.node = nd; else if (q.f && q.f.node !== undefined) f.node = q.f.node; // a decal over moving parts moves with each
        if (!nested) f.pi = i;
        f.hp = i; f.tag = p.ctm_tag ?? p.tag; f.cs = false; f.wrapdecal = true;
      }
      rec.triangles += r.stats.triangles; rec.covered = Math.round((rec.covered + r.stats.covered) * 1000) / 1000; rec.hosts = Math.max(rec.hosts, r.stats.hosts);
      if (r.stats.girth !== undefined) rec.girth_m = Math.round((r.stats.girth / upm) * 1e4) / 1e4;
    }
    m.tagFaces({});
    mesh.add(m);
    rec.ms = Math.round(performance.now() - t0);
    out.push(rec);
  }
  return out;
}

// ---------- blueprint decal paths: wrap ----------
const VAX = { side: { U: [0, 0, 1], V: [0, 1, 0], D: [1, 0, 0], read: -1 }, top: { U: [0, 0, 1], V: [1, 0, 0], D: [0, 1, 0], read: 1 }, front: { U: [1, 0, 0], V: [0, 1, 0], D: [0, 0, 1], read: 1 } };
/** A decal path's follow fields: follow true (laid on the built faces, straight along the view axis) | "u" | "v" (that side of its box runs along the surface, round the part), across:[path ids] | "all", reach, angle, bend_depth. */
export function normPathWrap(p, where) {
  if (p.follow !== true && p.follow !== 'u' && p.follow !== 'v') throw new Error(`${where}: follow must be true (the decal lies on the built faces under it: chamfers, round faces, every part in across), "u" or "v" (that side of its box runs along the surface and bends round the part past the silhouette); got ${JSON.stringify(p.follow)}`);
  if (p.across !== undefined && p.across !== 'all' && !(Array.isArray(p.across) && p.across.every((x) => typeof x === 'string'))) throw new Error(`${where}: across lists the other add paths (or bodies) the decal also lands on, e.g. across:["cover", "rail"], or "all"`);
  for (const k of ['reach', 'angle', 'bend_depth']) if (p[k] !== undefined && !(Number.isFinite(p[k]) && p[k] > 0)) throw new Error(`${where}: ${k} must be a number > 0`);
  return { wrap: p.follow, ...(p.across !== undefined ? { across: p.across } : {}), ...(p.reach !== undefined ? { reach: p.reach } : {}), ...(p.angle !== undefined ? { angle: p.angle } : {}), ...(p.bend_depth !== undefined ? { bend_depth: p.bend_depth } : {}) };
}
/**
 * The wrap_decal parts of one decal path (metres). o = {box:[u0,v0,u1,v1], px:[W,H], shapes, marks (both in 0..1 of the box, u as
 * drawn), text:[..], faces:[{f (depth of the host face), s (its side, +1 | -1)}], glow, parent}.
 */
export function pathWrapDecals(p, host, view, o) {
  const A = VAX[view], [u0, v0, u1, v1] = o.box, w = u1 - u0, h = v1 - v0, c = [(u0 + u1) / 2, (v0 + v1) / 2], d = p.deco;
  const bend = d.wrap === 'u' ? 'up' : d.wrap === 'v' ? 'right' : undefined;
  const fu = (L) => L.map(([x, y]) => [1 - x, y]);
  const out = [];
  for (const F of bend ? o.faces.slice(0, 1) : o.faces) {
    const back = F.s !== A.read; // read from the far side of the sheet: the drawn shapes keep their place, so their u runs the other way
    const shapes = back ? o.shapes.map((s) => ({ ...s, ...(s.multi ? { multi: s.multi.map(fu) } : { pts: fu(s.pts) }), ...(s.holes ? { holes: s.holes.map(fu) } : {}) })) : o.shapes;
    out.push({ type: 'wrap_decal', at: [0, 1, 2].map((k) => A.U[k] * c[0] + A.V[k] * c[1] + A.D[k] * F.f), read_from: A.D.map((x) => x * F.s), up: A.V, size: [w, h], px: o.px,
      on: d.across === 'all' ? 'all' : [host.id, ...(d.across ?? [])], ...(bend ? { wrap: bend } : {}), ...(d.reach !== undefined ? { reach: d.reach } : {}), ...(d.angle !== undefined ? { angle: d.angle } : {}), ...(d.bend_depth !== undefined ? { depth: d.bend_depth } : {}),
      shapes: [...shapes, ...o.marks], text: o.text, ...(o.glow ? { glow: true } : {}), tag: p.id, ...(o.parent ? { parent: o.parent } : {}) });
  }
  return out;
}
