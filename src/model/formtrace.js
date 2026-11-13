// X8 item 2: trace facets on the target. A mass field trace:{camera, polys:[{id?, pts:[[u,v], ..], tone?}], ridges?:[[[u,v], ..]]}
// keeps what the author drew on the reference image (pixels) and the fitted camera it was drawn through. Every build
// cuts the mass's current surface along the planes from the camera through each drawn line (only where that surface is
// the first thing the camera sees), so the drawing lands on the surface and the mass stays closed; the faces inside
// each drawn polygon merge into one designed facet with the polygon's id; drawn lines and polygon edges become hard
// ridges. A mirrored mass takes the same drawing on its hidden half (through the mirrored camera); any other mass keeps
// its own faces there. tone = a fixed light-to-dark step for the facet (vertex tone multiplier 1 + tone).
import { camOf } from './formcam.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = len(a); return l > 1e-15 ? mul(a, 1 / l) : [0, 0, 0]; };
const ek = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
const isUV = (p) => Array.isArray(p) && p.length === 2 && p.every((x) => Number.isFinite(Number(x)));
const newell = (Q) => { let n = [0, 0, 0]; for (let i = 0; i < Q.length; i++) { const a = Q[i], b = Q[(i + 1) % Q.length]; n = add(n, [(a[1] - b[1]) * (a[2] + b[2]), (a[2] - b[2]) * (a[0] + b[0]), (a[0] - b[0]) * (a[1] + b[1])]); } return n; };
export const TONE_MAX = 0.45;
/** Y3: a corner drawn up to this many image pixels off the mass is moved onto its outline. */
export const SNAP_PX = 12;

/** Validate a stored trace spec (pixels + a camera snapshot). -> normalised spec. */
export function normTrace(t, where) {
  if (!t || typeof t !== 'object' || Array.isArray(t)) throw new Error(`${where} trace must be {camera:{pos, look, fov, size, ..}, polys:[{id?, pts:[[u,v], ..], tone?}], ridges?:[[[u,v], ..]]} (form {trace:{cam, mass, polys}} writes it)`);
  if (!t.camera || !Array.isArray(t.camera.pos) || !Array.isArray(t.camera.look)) throw new Error(`${where} trace.camera must be a camera {pos, look, up?, fov, size, offset?} (form {trace:{cam:"<camera id>", ..}} stores the fitted one)`);
  const polys = (t.polys ?? []).map((p, i) => {
    const o = Array.isArray(p) ? { pts: p } : p;
    if (!o || !Array.isArray(o.pts) || o.pts.length < 3 || !o.pts.every(isUV)) throw new Error(`${where} trace.polys[${i}] must be {pts:[[u,v], ..] (3+ image pixels, in order round the facet), id?, tone?}`);
    if (o.tone !== undefined && !(Number.isFinite(Number(o.tone)) && Math.abs(Number(o.tone)) <= TONE_MAX)) throw new Error(`${where} trace.polys[${i}].tone must be -${TONE_MAX}..${TONE_MAX} (the facet's light-to-dark step: -0.2 = a darker facet)`);
    if (o.id !== undefined && (typeof o.id !== 'string' || !/^[a-z0-9_]+$/i.test(o.id))) throw new Error(`${where} trace.polys[${i}].id must be a short name (letters, digits, _)`);
    return { id: o.id, pts: o.pts.map((q) => [Number(q[0]), Number(q[1])]), ...(o.tone !== undefined ? { tone: Number(o.tone) } : {}), ...(o.auto ? { auto: true } : {}) };
  });
  const ridges = (t.ridges ?? []).map((r, i) => {
    if (!Array.isArray(r) || r.length < 2 || !r.every(isUV)) throw new Error(`${where} trace.ridges[${i}] must be [[u,v], [u,v], ..] (2+ image pixels along a crease)`);
    return r.map((q) => [Number(q[0]), Number(q[1])]);
  });
  if (!polys.length && !ridges.length) throw new Error(`${where} trace needs polys or ridges`);
  if (t.snap_px !== undefined && !(Number.isFinite(Number(t.snap_px)) && Number(t.snap_px) >= 0 && Number(t.snap_px) <= 200)) throw new Error(`${where} trace.snap_px must be 0..200 (how far, in image pixels, a corner drawn off the mass is moved onto its outline; default ${SNAP_PX}, 0 = never)`);
  return { camera: t.camera, polys, ridges, ...(typeof t.cam === 'string' ? { cam: t.cam } : {}), ...(t.snap_px !== undefined ? { snap_px: Number(t.snap_px) } : {}) };
}

/** Nearest ray hit on triangles T [{A,B,C,face}] from C along d. -> {t, face} | null */
function rayHit(T, C, d) {
  let best = null;
  for (const tr of T) {
    const e1 = sub(tr.B, tr.A), e2 = sub(tr.C, tr.A), p = cross(d, e2), det = dot(e1, p);
    if (Math.abs(det) < 1e-14) continue;
    const s = sub(C, tr.A), u = dot(s, p) / det; if (u < -1e-9 || u > 1 + 1e-9) continue;
    const q = cross(s, e1), v = dot(d, q) / det; if (v < -1e-9 || u + v > 1 + 1e-9) continue;
    const t = dot(e2, q) / det;
    if (t > 1e-9 && (!best || t < best.t)) best = { t, face: tr.face };
  }
  return best;
}
function trisOf(polys, P) {
  const T = [];
  polys.forEach((p, fi) => { const Q = p.ids.map((id) => P.get(id)); for (let i = 1; i + 1 < Q.length; i++) T.push({ A: Q[0], B: Q[i], C: Q[i + 1], face: fi }); });
  return T;
}
const nearOutline = (q, L) => { let d = Infinity; for (let i = 0; i < L.length; i++) { const a = L[i], b = L[(i + 1) % L.length], e = [b[0] - a[0], b[1] - a[1]], l = e[0] * e[0] + e[1] * e[1], t = l > 0 ? Math.max(0, Math.min(1, ((q[0] - a[0]) * e[0] + (q[1] - a[1]) * e[1]) / l)) : 0; d = Math.min(d, Math.hypot(q[0] - a[0] - e[0] * t, q[1] - a[1] - e[1] * t)); } return d; };
const inPoly = (pt, L) => { let ins = false; for (let i = 0, j = L.length - 1; i < L.length; j = i++) if ((L[i][1] > pt[1]) !== (L[j][1] > pt[1]) && pt[0] < ((L[j][0] - L[i][0]) * (pt[1] - L[i][1])) / (L[j][1] - L[i][1]) + L[i][0]) ins = !ins; return ins; };

/**
 * Cut one face (ring of ids, 3D P) by segments [[idA, idB], ..] (ids whose points lie on the face). -> list of rings.
 * Planar arrangement in the face's plane: crossings between segments become points, dangling ends are dropped, an
 * island (a drawn loop inside the face) is bridged to the ring so every piece is a simple polygon.
 */
function splitFace(ring, segs, P, newId) {
  const Q = ring.map((id) => P.get(id)), n = unit(newell(Q));
  if (len(n) < 0.5 || !segs.length) return [ring];
  const u0 = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], ex = unit(cross(u0, n)), ey = cross(n, ex), o = Q[0];
  const to2 = (X) => [dot(sub(X, o), ex), dot(sub(X, o), ey)];
  const pos = new Map(); for (const id of ring) pos.set(id, to2(P.get(id)));
  for (const [a, b] of segs) for (const id of [a, b]) if (!pos.has(id)) pos.set(id, to2(P.get(id)));
  // split segments at their crossings
  let S = segs.filter(([a, b]) => a !== b).map(([a, b]) => ({ a, b, cuts: [] }));
  for (let i = 0; i < S.length; i++) for (let j = i + 1; j < S.length; j++) {
    const s = S[i], t = S[j];
    if (s.a === t.a || s.a === t.b || s.b === t.a || s.b === t.b) continue;
    const p = pos.get(s.a), r = sub2(pos.get(s.b), p), q = pos.get(t.a), w = sub2(pos.get(t.b), q), den = r[0] * w[1] - r[1] * w[0];
    if (Math.abs(den) < 1e-14) continue;
    const qp = sub2(q, p), tt = (qp[0] * w[1] - qp[1] * w[0]) / den, uu = (qp[0] * r[1] - qp[1] * r[0]) / den;
    if (tt <= 1e-6 || tt >= 1 - 1e-6 || uu <= 1e-6 || uu >= 1 - 1e-6) continue;
    const id = newId('x');
    P.set(id, add(P.get(s.a), mul(sub(P.get(s.b), P.get(s.a)), tt)));
    pos.set(id, [p[0] + r[0] * tt, p[1] + r[1] * tt]);
    s.cuts.push([tt, id]); t.cuts.push([uu, id]);
  }
  const E = new Map(); // adjacency
  const link = (a, b) => { if (a === b) return; (E.get(a) ?? E.set(a, new Set()).get(a)).add(b); (E.get(b) ?? E.set(b, new Set()).get(b)).add(a); };
  ring.forEach((id, i) => link(id, ring[(i + 1) % ring.length]));
  for (const s of S) { const ch = [s.a, ...s.cuts.sort((x, y) => x[0] - y[0]).map((c) => c[1]), s.b]; for (let k = 0; k + 1 < ch.length; k++) link(ch[k], ch[k + 1]); }
  // a dangling end (a drawn crease that stops inside the face) runs on to the nearest corner of the face
  const onRing = new Set(ring);
  for (const [v, nb] of [...E]) {
    if (onRing.has(v) || nb.size !== 1) continue;
    let bi = null, bd = Infinity;
    for (const r of ring) { if (nb.has(r)) continue; const d = Math.hypot(...sub2(pos.get(r), pos.get(v))); if (d < bd) { bd = d; bi = r; } }
    if (bi !== null) link(v, bi);
  }
  for (let changed = true; changed;) {
    changed = false;
    for (const [v, nb] of E) if (!onRing.has(v) && nb.size <= 1) { for (const w of nb) E.get(w).delete(v); E.delete(v); changed = true; }
  }
  if ([...E.keys()].every((v) => onRing.has(v)) && [...E].every(([v, nb]) => [...nb].every((w) => onRing.has(w)) && nb.size === 2)) return [ring];
  // islands: components without a ring point are bridged twice to the ring (their extreme points to the nearest ring points)
  const seen = new Set();
  for (const v of E.keys()) {
    if (seen.has(v) || onRing.has(v)) continue;
    const comp = [], stack = [v]; let touches = false;
    while (stack.length) { const x = stack.pop(); if (seen.has(x)) continue; seen.add(x); comp.push(x); for (const w of E.get(x)) { if (onRing.has(w)) touches = true; else if (!seen.has(w)) stack.push(w); } }
    if (touches) continue;
    const ext = [comp.reduce((a, b) => (pos.get(b)[0] < pos.get(a)[0] ? b : a)), comp.reduce((a, b) => (pos.get(b)[0] > pos.get(a)[0] ? b : a))];
    for (const x of ext) { let bi = ring[0], bd = Infinity; for (const r of ring) { const d = Math.hypot(...sub2(pos.get(r), pos.get(x))); if (d < bd) { bd = d; bi = r; } } link(x, bi); }
  }
  // face traversal: half-edge u->v continues at v with the neighbour just clockwise of u
  const ang = (a, b) => { const p = pos.get(a), q = pos.get(b); return Math.atan2(q[1] - p[1], q[0] - p[0]); };
  const sorted = new Map(); for (const [v, nb] of E) sorted.set(v, [...nb].sort((x, y) => ang(v, x) - ang(v, y)));
  const used = new Set(), loops = [];
  for (const [v, nb] of E) for (const w of nb) {
    if (used.has(`${v}>${w}`)) continue;
    const loop = []; let a = v, b = w, guard = 0;
    while (!used.has(`${a}>${b}`) && guard++ < 10000) {
      used.add(`${a}>${b}`); loop.push(a);
      const L = sorted.get(b), i = L.indexOf(a), c = L[(i - 1 + L.length) % L.length];
      a = b; b = c;
    }
    loops.push(loop);
  }
  const area = (L) => { let s = 0; for (let i = 0; i < L.length; i++) { const p = pos.get(L[i]), q = pos.get(L[(i + 1) % L.length]); s += p[0] * q[1] - q[0] * p[1]; } return s / 2; };
  const ringCCW = area(ring) > 0;
  // the traversal gives CCW pieces (positive area) and one CW outer boundary; keep the pieces, in the ring's winding
  const pieces = loops.filter((L) => L.length >= 3 && area(L) > 1e-12).map((L) => (ringCCW ? L : L.slice().reverse()));
  return pieces.length ? pieces : [ring];
}
const sub2 = (a, b) => [a[0] - b[0], a[1] - b[1]];

/**
 * Apply a trace to a built mass m (polys over P), in place. mirrored: also the hidden half through the mirrored camera.
 * -> report {facets, ridges, reprojection_px, not_projected?:[..]}
 */
export function applyTrace(m, P, tr, mirrored) {
  const cam0 = camOf(tr.camera), rep = { facets: 0, ids: [], ridges: 0, reprojection_px: 0 }, missed = [], errs = [];
  const passes = [{ cam: cam0, flip: false, suffix: '', side: Math.sign(cam0.pos[0]) || 1 }];
  if (mirrored) passes.push({ cam: camOf({ ...tr.camera, pos: [-tr.camera.pos[0], tr.camera.pos[1], tr.camera.pos[2]], look: [-tr.camera.look[0], tr.camera.look[1], tr.camera.look[2]], up: tr.camera.up ? [-tr.camera.up[0], tr.camera.up[1], tr.camera.up[2]] : undefined, offset: [-(tr.camera.offset?.[0] ?? 0), tr.camera.offset?.[1] ?? 0] }), flip: true, suffix: '_m', side: -(Math.sign(cam0.pos[0]) || 1) });
  // Y3 (2d): a face that is not flat is cut as its triangles (the surface the rays hit), so a drawing on it lands
  {
    const all = [...tr.polys.flatMap((p) => p.pts), ...tr.ridges.flat()];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [u, v] of all) { x0 = Math.min(x0, u); y0 = Math.min(y0, v); x1 = Math.max(x1, u); y1 = Math.max(y1, v); }
    const under = (Q) => {
      let a0 = Infinity, b0 = Infinity, a1 = -Infinity, b1 = -Infinity;
      for (const X of Q) { const q = cam0.project(X); if (!q) return true; a0 = Math.min(a0, q[0]); b0 = Math.min(b0, q[1]); a1 = Math.max(a1, q[0]); b1 = Math.max(b1, q[1]); }
      return a0 <= x1 + 2 && a1 >= x0 - 2 && b0 <= y1 + 2 && b1 >= y0 - 2;
    };
    const out = [];
    let split = 0;
    for (const p of m.polys) {
      if (p.ids.length < 4) { out.push(p); continue; }
      const Q = p.ids.map((id) => P.get(id)), n = unit(newell(Q)), c = mul(Q.reduce(add, [0, 0, 0]), 1 / Q.length);
      let offp = 0, size = 0;
      for (const X of Q) { offp = Math.max(offp, Math.abs(dot(sub(X, c), n))); size = Math.max(size, len(sub(X, c))); }
      if (offp <= Math.max(1e-5, size * 2e-5) || !(under(Q) || (mirrored && under(Q.map((X) => [-X[0], X[1], X[2]]))))) { out.push(p); continue; }
      for (let i = 1; i + 1 < p.ids.length; i++) out.push({ ...p, ids: [p.ids[0], p.ids[i], p.ids[i + 1]], id: `${p.id}~n${i - 1}`, of: p.of ?? p.id, ofIds: p.ofIds ?? p.ids });
      split++;
    }
    if (split) { m.polys = out; rep.non_planar_split = split; }
  }
  const snapMax = tr.snap_px ?? SNAP_PX, clamped = [];
  let firstPolyV = [];
  let first = null;   // the first pass's lifted vertices: the mirrored pass repeats only drawings wholly on the seen half
  for (const pass of passes) {
    const { cam } = pass, fx = (q) => (pass.flip ? [cam.W - q[0], q[1]] : q);
    // the first pass draws on everything the camera sees; the mirrored pass only on the hidden half, never over a traced facet
    const sideOf = (p) => { if (!pass.flip) return true; if (p.traced || p.cut1) return false; const c = p.ids.reduce((s, id) => s + P.get(id)[0], 0) / p.ids.length; return c * pass.side >= -1e-6; };
    let T = trisOf(m.polys, P);
    // drawn vertices: merged within 2 px, lifted along their rays onto the first surface hit
    const verts = [], vid = (q) => { for (let i = 0; i < verts.length; i++) if (Math.hypot(verts[i].px[0] - q[0], verts[i].px[1] - q[1]) <= 2) return i; verts.push({ px: q }); return verts.length - 1; };
    const edges = [], polyV = [], ridgeV = [];
    tr.polys.forEach((p) => polyV.push(p.pts.map((q) => vid(fx(q)))));
    tr.ridges.forEach((r) => ridgeV.push(r.map((q) => vid(fx(q)))));
    // Y3 (2a): a corner drawn off the mass moves to the nearest point of its outline (within snap_px). A corner further
    // off, in a polygon that is mostly on the mass, is cut back along its two edges to where they enter the mass (the
    // polygon clipped to the outline, its shape kept). The mirrored pass repeats the first pass's corners.
    if (pass.flip) {
      verts.length = 0;
      for (const v of first) verts.push({ px: [cam.W - v.px[0], v.px[1]] });
      polyV.splice(0, polyV.length, ...firstPolyV.map((L) => L.slice()));
    } else if (snapMax > 0) {
      const on = (q) => { const h = rayHit(T, cam.pos, cam.ray(q[0], q[1])); return !!h && sideOf(m.polys[h.face]); };
      const snap = (v) => {
        for (let r = 1; r <= snapMax; r++) {
          const n = Math.max(8, Math.ceil((2 * Math.PI * r) / 2));
          for (let k = 0; k < n; k++) {
            const q = [v.px0[0] + r * Math.cos((2 * Math.PI * k) / n), v.px0[1] + r * Math.sin((2 * Math.PI * k) / n)];
            if (!on(q)) continue;
            let lo = 0, hi = 1;   // along px0 -> q: the first point on the mass, then 0.75 px further in
            for (let it = 0; it < 10; it++) { const t = (lo + hi) / 2; if (on([v.px0[0] + (q[0] - v.px0[0]) * t, v.px0[1] + (q[1] - v.px0[1]) * t])) hi = t; else lo = t; }
            const t = Math.min(1, hi + 0.75 / r);
            v.px = [v.px0[0] + (q[0] - v.px0[0]) * t, v.px0[1] + (q[1] - v.px0[1]) * t];
            v.moved = Math.round(r * t * 10) / 10;
            return true;
          }
        }
        return false;
      };
      /** From A (off the mass) toward B (on it): the first point on the mass, 0.75 px further in. -> {px, dist} | null */
      const enter = (A, B) => {
        const l = Math.hypot(B[0] - A[0], B[1] - A[1]), at = (t) => [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t], N = Math.max(8, Math.min(200, Math.ceil(l / 3)));
        if (l < 1e-9) return null;
        for (let i = 1; i <= N; i++) {
          if (!on(at(i / N))) continue;
          let lo = (i - 1) / N, hi = i / N;
          for (let it = 0; it < 10; it++) { const t = (lo + hi) / 2; if (on(at(t))) hi = t; else lo = t; }
          const t = Math.min(1, hi + 0.75 / l);
          return { px: at(t), dist: Math.round(l * t * 10) / 10 };
        }
        return null;
      };
      const off = verts.map((v) => { v.px0 = v.px; return !on(v.px); });
      verts.forEach((v, i) => { if (off[i] && snap(v)) off[i] = false; });
      const name = (pi) => tr.polys[pi].id ?? `t${pi}`;
      polyV.forEach((L, pi) => {
        const far = new Set(L.filter((k) => off[k]));
        if (!far.size || far.size * 2 > new Set(L).size) return;
        const out = [];
        L.forEach((k, ci) => {
          if (!off[k]) { out.push(k); return; }
          const made = [];
          for (const nb of [L[(ci - 1 + L.length) % L.length], L[(ci + 1) % L.length]]) {
            if (off[nb]) continue;
            const e = enter(verts[k].px0, verts[nb].px);
            if (e) { verts.push({ px: e.px, px0: e.px, moved: e.dist }); off.push(false); made.push(verts.length - 1); }
          }
          if (made.length) out.push(...made); else out.push(k);
        });
        polyV[pi] = out;
      });
      polyV.forEach((L, pi) => {
        const mv = L.map((k, ci) => (verts[k].moved ? `corner ${ci} ${verts[k].moved} px` : null)).filter(Boolean);
        if (mv.length && !L.some((k) => off[k])) clamped.push(`${name(pi)}: ${mv.join(', ')}`);
        const bad = L.map((k, ci) => (off[k] ? ci : -1)).filter((ci) => ci >= 0);
        if (bad.length) tr.polys[pi]._miss = bad.length * 2 > L.length ? `most of it misses the mass (${bad.length} of ${L.length} corners)` : `corner ${bad.join(', ')} misses the mass and so do its neighbours`;
        else delete tr.polys[pi]._miss;
      });
    }
    if (!pass.flip) firstPolyV = polyV.map((L) => L.slice());
    polyV.forEach((L) => L.forEach((p, i) => edges.push({ a: p, b: L[(i + 1) % L.length] })));
    ridgeV.forEach((L) => { for (let i = 0; i + 1 < L.length; i++) edges.push({ a: L[i], b: L[i + 1], ridge: true }); });
    verts.forEach((v, i) => {
      const d = cam.ray(v.px[0], v.px[1]), h = rayHit(T, cam.pos, d);
      v.id = `${m.id}.tv${i}${pass.suffix}`;
      const seenHalf = !pass.flip || (first[i] && first[i].face !== undefined && P.get(first[i].id)[0] * -pass.side > 1e-6);
      if (h && seenHalf && sideOf(m.polys[h.face])) { v.face = h.face; P.set(v.id, add(cam.pos, mul(d, h.t))); }
    });
    if (!pass.flip) first = verts;
    // each drawn edge: the plane through the camera and both rays cuts every face it crosses; keep the visible pieces
    const segsOf = new Map(), onEdge = new Map(), dedupe = new Set();
    const chainPts = edges.map(() => []);
    edges.forEach((e, ei) => {
      const A = verts[e.a], B = verts[e.b];
      if (e.a === e.b || dedupe.has(ek(String(e.a), String(e.b))) || (pass.flip && (A.face === undefined || B.face === undefined))) { e.skip = true; return; }
      dedupe.add(ek(String(e.a), String(e.b)));
      const ra = cam.ray(A.px[0], A.px[1]), rb = cam.ray(B.px[0], B.px[1]), np = unit(cross(ra, rb));
      if (len(np) < 0.5) { e.skip = true; return; }
      const tau = (X) => { const q = cam.project(X); if (!q) return NaN; const d = sub2(B.px, A.px), l2 = d[0] * d[0] + d[1] * d[1] || 1; return ((q[0] - A.px[0]) * d[0] + (q[1] - A.px[1]) * d[1]) / l2; };
      m.polys.forEach((p, fi) => {
        if (!sideOf(p)) return;
        const ids = p.ids, sd = ids.map((id) => dot(sub(P.get(id), cam.pos), np)), X = [];
        for (let i = 0; i < ids.length; i++) {
          const j = (i + 1) % ids.length, si = sd[i], sj = sd[j];
          if ((si > 0) === (sj > 0) || Math.abs(si - sj) < 1e-15) continue;
          const lo = ids[i] < ids[j] ? i : j, hi = lo === i ? j : i, t = sd[lo] / (sd[lo] - sd[hi]);
          if (t <= 1e-9 || t >= 1 - 1e-9) continue;   // through a corner: the neighbouring faces carry it
          const id = `${ids[lo]}~${ids[hi]}~e${ei}${pass.suffix}`, Pt = add(P.get(ids[lo]), mul(sub(P.get(ids[hi]), P.get(ids[lo])), t));
          X.push({ id, X: Pt, edge: ek(ids[lo], ids[hi]), t: ids[lo] < ids[hi] ? t : 1 - t, lo: ids[lo] < ids[hi] ? ids[lo] : ids[hi] });
        }
        // corners on the plane count as crossings too
        ids.forEach((id, i) => { if (Math.abs(sd[i]) < 1e-12) X.push({ id, X: P.get(id), corner: true }); });
        if (X.length < 2) { if (A.face === fi && B.face === fi) addSeg(fi, A.id, B.id, ei); return; }
        X.forEach((x) => { x.tau = tau(x.X); });
        const ok = X.filter((x) => Number.isFinite(x.tau)).sort((a, b) => a.tau - b.tau);
        for (let k = 0; k + 1 < ok.length; k += 2) {
          let x0 = ok[k], x1 = ok[k + 1];
          if (x1.tau <= 0 || x0.tau >= 1) continue;
          let e0 = x0.id, e1 = x1.id;
          if (x0.tau < 0) { if (A.face !== fi) continue; e0 = A.id; }
          if (x1.tau > 1) { if (B.face !== fi) continue; e1 = B.id; }
          // visible: the middle of the piece is the first thing the camera sees
          const Pa = e0 === A.id ? P.get(A.id) : x0.X, Pb = e1 === B.id ? P.get(B.id) : x1.X, M = mul(add(Pa, Pb), 0.5), d = unit(sub(M, cam.pos)), h = rayHit(T, cam.pos, d);
          if (!h || h.t < len(sub(M, cam.pos)) * (1 - 1e-4) - 1e-6) continue;
          for (const x of [x0, x1]) if (!x.corner && (x.id === e0 || x.id === e1)) { P.set(x.id, x.X); (onEdge.get(x.edge) ?? onEdge.set(x.edge, new Map()).get(x.edge)).set(x.id, { t: x.t, lo: x.lo }); }
          addSeg(fi, e0, e1, ei);
        }
      });
    });
    function addSeg(fi, a, b, ei) { if (a === b) return; (segsOf.get(fi) ?? segsOf.set(fi, []).get(fi)).push([a, b]); chainPts[ei].push(a, b); }
    // insert the edge points into every face ring that has that edge (no T-junctions), then split the cut faces
    let xn = 0;
    const out = [];
    m.polys.forEach((p, fi) => {
      let ring = [];
      p.ids.forEach((a, i) => {
        const b = p.ids[(i + 1) % p.ids.length], ins = onEdge.get(ek(a, b));
        ring.push(a);
        if (ins) { const L = [...ins.entries()].map(([id, o]) => [o.lo === a ? o.t : 1 - o.t, id]).sort((x, y) => x[0] - y[0]); for (const [, id] of L) ring.push(id); }
      });
      const segs = segsOf.get(fi);
      if (!segs) { out.push(ring.length === p.ids.length ? p : { ...p, ids: ring }); return; }
      const pieces = splitFace(ring, segs, P, (k) => `${p.id}~${k}${xn++}${pass.suffix}`), cut1 = !pass.flip;
      if (pieces.length === 1) { out.push({ ...p, ids: pieces[0], cut1 }); return; }
      pieces.forEach((L, k) => out.push({ ...p, ids: L, id: `${p.id}~t${k}${pass.suffix}`, of: p.of ?? p.id, ofIds: p.ofIds ?? p.ids, cut1 }));
    });
    m.polys = out;
    // the faces inside each drawn polygon merge into one facet
    T = trisOf(m.polys, P);
    tr.polys.forEach((tp, pi) => {
      const L = polyV[pi].map((k) => verts[k]), px = L.map((v) => v.px), fid = `${m.id}.${tp.id ?? `t${pi}`}${pass.suffix}`;
      if (L.some((v) => v.face === undefined)) { if (!pass.flip) missed.push(`${tp.id ?? `t${pi}`} (${tp._miss ?? 'a corner misses the mass'})`); return; }
      for (const v of L) { const q = cam.project(P.get(v.id)); if (q && !pass.flip) errs.push(Math.hypot(q[0] - v.px[0], q[1] - v.px[1])); }
      const region = [];
      m.polys.forEach((p, fi) => {
        if (!sideOf(p) || p.traced) return;
        // inside: every edge middle of the face lies in the drawn polygon or on its outline (faces are cut along it)
        const Q = p.ids.map((id) => P.get(id)), mids = Q.map((a, i) => mul(add(a, Q[(i + 1) % Q.length]), 0.5));
        // Y3 (2b): a thin face lying along the outside of the outline (a rim band) is not part of the facet
        if (len(newell(Q)) < 1e-10) return;   // a sliver with no area
        const cq = cam.project(mul(Q.reduce(add, [0, 0, 0]), 1 / Q.length));
        if (cq && !inPoly(cq, px) && nearOutline(cq, px) > 0.75) return;
        let vis = 0;
        for (const M of mids) {
          const q = cam.project(M);
          if (!q || !(inPoly(q, px) || nearOutline(q, px) < 1.5)) return;
          const dd = len(sub(M, cam.pos)), h = rayHit(T, cam.pos, unit(sub(M, cam.pos)));
          if (h && h.t >= dd * (1 - 1e-4) - 1e-6) vis++;
        }
        if (vis * 2 >= mids.length) region.push(fi);
      });
      if (!region.length) { if (!pass.flip) missed.push(`${tp.id ?? `t${pi}`} (no visible face inside)`); return; }
      // Y3 (2d): faces in one plane merge into one polygon; a facet over a bend keeps its flat pieces (<facet>.<n>), or
      // the merged outline would be triangulated across the bend and stand off the surface
      const flat = (() => {
        const N = region.map((fi) => unit(newell(m.polys[fi].ids.map((id) => P.get(id))))), n0 = unit(N.reduce(add, [0, 0, 0])), o = P.get(m.polys[region[0]].ids[0]);
        if (N.some((n) => dot(n, n0) < 0.99996)) return false;   // about 0.5 deg
        let off = 0, size = 0;
        for (const fi of region) for (const id of m.polys[fi].ids) { const v = sub(P.get(id), o); off = Math.max(off, Math.abs(dot(v, n0))); size = Math.max(size, len(v)); }
        return off <= Math.max(1e-5, size * 2e-3);
      })();
      const merged = flat ? mergeRegion(region.map((fi) => m.polys[fi].ids)) : null;
      // Y3 (2b): the facet takes the material (and group) of the face most of it was cut from, not of the first one
      const areaOf = (fi) => len(newell(m.polys[fi].ids.map((id) => P.get(id))));
      const base = m.polys[region.reduce((a, b) => (areaOf(b) > areaOf(a) * (1 + 1e-9) ? b : a))], rec = { ...base, id: fid, of: fid, traced: true, ...(tp.tone !== undefined ? { tstep: tp.tone } : {}) };
      delete rec.ofIds; delete rec.k;
      const keep = m.polys.filter((_, fi) => !region.includes(fi));
      if (merged) m.polys = [...keep, { ...rec, ids: merged }];
      else m.polys = [...keep, ...region.map((fi, k) => ({ ...m.polys[fi], id: `${fid}.${k}`, of: fid, traced: true, ...(tp.tone !== undefined ? { tstep: tp.tone } : {}) }))];
      T = trisOf(m.polys, P);
      if (!pass.flip) { rep.facets++; rep.ids.push(fid); }   // INT7: the ids skin detail and decals take
    });
    // ridges along every drawn line: the points it put on the surface, in order along the line
    const present = new Set(); for (const p of m.polys) for (const id of p.ids) present.add(id);
    edges.forEach((e, ei) => {
      if (e.skip) return;
      const A = verts[e.a], B = verts[e.b], ids = [...new Set(chainPts[ei])].filter((id) => present.has(id));
      if (ids.length < 2) return;
      const d = sub2(B.px, A.px), l2 = d[0] * d[0] + d[1] * d[1] || 1, tq = (id) => { const q = cam.project(P.get(id)); return q ? ((q[0] - A.px[0]) * d[0] + (q[1] - A.px[1]) * d[1]) / l2 : 0; };
      ids.sort((x, y) => tq(x) - tq(y));
      m.ridges.push({ ids, crease: 'hard', id: `${m.id}.tr${ei}${pass.suffix}` });
      if (!pass.flip) rep.ridges++;
    });
  }
  rep.reprojection_px = errs.length ? Math.round((errs.reduce((a, b) => a + b, 0) / errs.length) * 1000) / 1000 : null;
  if (missed.length) rep.not_projected = missed;
  if (clamped.length) { rep.clamped = clamped.slice(0, 12); if (clamped.length > 12) rep.clamped_more = clamped.length - 12; }
  for (const p of tr.polys) delete p._miss;
  return rep;
}
/** The outline of a set of faces sharing edges (one loop) or null. */
function mergeRegion(rings) {
  const dir = new Map();
  for (const L of rings) L.forEach((a, i) => { const b = L[(i + 1) % L.length]; dir.set(`${a}>${b}`, [a, b]); });
  const bnd = [...dir.values()].filter(([a, b]) => !dir.has(`${b}>${a}`));
  if (!bnd.length) return null;
  const next = new Map();
  for (const [a, b] of bnd) { if (next.has(a)) return null; next.set(a, b); }
  const loop = [bnd[0][0]];
  for (let g = 0; g < bnd.length + 1; g++) { const n = next.get(loop[loop.length - 1]); if (n === undefined) return null; if (n === loop[0]) break; loop.push(n); }
  return loop.length === bnd.length ? loop : null;
}

/**
 * tone_from:"ref": each traced facet's relative tone in the reference image (mean luminance inside its polygon)
 * against the shading its normal gets from a key light estimated from those same facets. -> {tones:[..], key_dir, steps}
 */
export function tonesFromRef(img, facets) {
  // facets: [{px:[[u,v]..], n:[x,y,z] (unit, facing the camera)}]
  const lumOf = (px) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [u, v] of px) { x0 = Math.min(x0, u); y0 = Math.min(y0, v); x1 = Math.max(x1, u); y1 = Math.max(y1, v); }
    let s = 0, k = 0;
    const st = Math.max(1, Math.floor(Math.max(x1 - x0, y1 - y0) / 40));
    for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(img.height - 1, Math.ceil(y1)); y += st) for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(img.width - 1, Math.ceil(x1)); x += st) {
      if (!inPoly([x + 0.5, y + 0.5], px)) continue;
      const o = (y * img.width + x) * 4; s += 0.2126 * img.data[o] + 0.7152 * img.data[o + 1] + 0.0722 * img.data[o + 2]; k++;
    }
    return k ? s / k : null;
  };
  const L = facets.map((f) => lumOf(f.px));
  const ok = facets.map((f, i) => (L[i] !== null && f.n ? i : -1)).filter((i) => i >= 0);
  if (!ok.length) return { tones: facets.map(() => null) };
  const mean = ok.reduce((s, i) => s + L[i], 0) / ok.length;
  // key light: the brightness-weighted normal direction (brighter facets face the light)
  let kd = [0, 0, 0]; for (const i of ok) kd = add(kd, mul(facets[i].n, L[i] - mean));
  kd = len(kd) > 1e-9 ? unit(kd) : [0.4, 0.8, 0.5];
  const shade = (n) => 0.35 + 0.65 * Math.max(0, dot(n, kd)), ms = ok.reduce((s, i) => s + shade(facets[i].n), 0) / ok.length;
  const tones = facets.map((f, i) => (L[i] === null || !f.n ? null : Math.round(Math.max(-TONE_MAX, Math.min(TONE_MAX, L[i] / Math.max(1, mean) / (shade(f.n) / ms) - 1)) * 1000) / 1000));
  return { tones, key_dir: kd.map((v) => Math.round(v * 1000) / 1000), mean_lum: Math.round(mean) };
}
