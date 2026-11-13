// Y1 joined bodies: several closed parts become ONE closed solid, and the edge work runs on that solid.
//
//   joinSolid(meshes, {chamfer, fillet, angle, one})
//     1. robust union (coplanar and touching faces, shared walls, parts of different depth; no inner faces left)
//     2. the union is read as flat faces: coplanar triangles of one source part merge into one polygon, straight runs
//        lose their extra points, every polygon is triangulated again (so a join leaves no seam triangles)
//     3. fillet: every inner (concave) edge takes one facet r wide (a wedge added along the edge)
//     4. chamfer: every outer (convex) edge sharper than `angle` is cut w wide by one wedge per edge, in one pass.
//        Edges are the solid's own, so a chamfer runs ACROSS a join; wedges meet on the bisector at an inner corner of
//        an outline and stop at a wall.
//   Faces keep the tag of the part they came from (regions stay addressable); chamfer faces are tagged edge:true
//   (edge_highlight, wear), fillet faces fillet:true.
import { Mesh } from './mesh.js';
import { soupOf, pointOf, edgeMap, sub3, cross3, dot3, norm3, len3, manifoldReport, TriBVH, SOUP_FACE_PROPS } from '../meshkit.js';
import { unionAll, subtractAll } from '../meshbool.js';
import { nestLoops, triangulateShape } from '../poly2d.js';
import { uvFace } from './faces.js';

const add3 = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul3 = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const DEG = Math.PI / 180;

/** A helper frame of a plane normal: two unit axes t, b with t x b = n. */
function frame(n) {
  const h = Math.abs(n[0]) < 0.6 ? [1, 0, 0] : Math.abs(n[1]) < 0.6 ? [0, 1, 0] : [0, 0, 1];
  const t = norm3(cross3(h, n));
  return { t, b: cross3(n, t) };
}

/**
 * The flat faces of a closed mesh: {S, pt, diag, faces:[{n, d, loops:[[point ids]], shapes, g, f, area, per, tris}]}.
 * A face is a connected run of coplanar triangles of one source tag (and one texture unless one is set).
 */
export function flatFaces(mesh, { one = false } = {}) {
  const S = soupOf(mesh);
  const { P, T, nt, np } = S;
  const pt = (i) => pointOf(P, i);
  let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < np; i++) for (let k = 0; k < 3; k++) { const v = P[i * 3 + k]; if (v < mn[k]) mn[k] = v; if (v > mx[k]) mx[k] = v; }
  const diag = Math.max(len3(sub3(mx, mn)), 1e-9), tol = diag * 2e-6;
  const E = edgeMap(T, np);
  const N = new Array(nt), A = new Float64Array(nt);
  for (let t = 0; t < nt; t++) { const a = pt(T[t * 3]), c = cross3(sub3(pt(T[t * 3 + 1]), a), sub3(pt(T[t * 3 + 2]), a)); A[t] = len3(c) / 2; N[t] = norm3(c); }
  const keyOf = (t) => `${one ? '' : S.G[t]}|${S.F[t]?.tag ?? ''}`;
  const order = Array.from({ length: nt }, (_, i) => i).sort((x, y) => A[y] - A[x] || x - y);
  const reg = new Int32Array(nt).fill(-1), seeds = [];
  const nbr = (t, k) => { const l = E.get(ekeyOf(T[t * 3 + k], T[t * 3 + ((k + 1) % 3)], np)); return l.length === 2 ? (l[0] === t ? l[1] : l[0]) : -1; };
  for (const s of order) {
    if (reg[s] >= 0) continue;
    const r = seeds.length, n = N[s], d = dot3(n, pt(T[s * 3])), key = keyOf(s);
    seeds.push({ n, d, t: s });
    reg[s] = r;
    const st = [s];
    while (st.length) {
      const t = st.pop();
      for (let k = 0; k < 3; k++) {
        const u = nbr(t, k);
        if (u < 0 || reg[u] >= 0 || keyOf(u) !== key) continue;
        if (A[u] > tol * tol && dot3(N[u], n) < 0.5) continue;
        let flat = true;
        for (let c = 0; c < 3 && flat; c++) if (Math.abs(dot3(n, pt(T[u * 3 + c])) - d) > tol) flat = false;
        if (!flat) continue;
        reg[u] = r; st.push(u);
      }
    }
  }
  // boundary edges (between two faces) and the points a straight run can lose
  const bnd = Array.from({ length: seeds.length }, () => []);
  const atV = new Map();
  const note = (v, o) => { let l = atV.get(v); if (!l) atV.set(v, (l = new Set())); l.add(o); };
  for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) {
    const u = nbr(t, k);
    if (u >= 0 && reg[u] === reg[t]) continue;
    const a = T[t * 3 + k], b = T[t * 3 + ((k + 1) % 3)];
    bnd[reg[t]].push([a, b]); note(a, b); note(b, a);
  }
  const drop = new Set();
  for (const [v, l] of atV) {
    if (l.size !== 2) continue;
    const [p, q] = [...l], a = sub3(pt(p), pt(v)), b = sub3(pt(q), pt(v));
    if (dot3(a, b) < 0 && len3(cross3(a, b)) <= 1e-7 * len3(a) * len3(b) + tol * tol) drop.add(v);
  }
  const faces = [];
  const k2 = 1000 / diag;
  seeds.forEach((sd, r) => {
    const { t: ax, b: bx } = frame(sd.n);
    const to2 = (i) => { const p = pt(i); const q = [dot3(p, ax) * k2, dot3(p, bx) * k2]; q.vi = i; return q; };
    const out = new Map();
    for (const [a, b] of bnd[r]) { const l = out.get(a); if (l) l.push(b); else out.set(a, [b]); }
    const loops = [];
    for (const [a0] of out) {
      while (out.get(a0)?.length) {
        const loop = [a0];
        let prev = null, cur = a0, guard = 0;
        for (;;) {
          const l = out.get(cur);
          if (!l || !l.length || guard++ > 1e6) break;
          let pick = 0;
          if (l.length > 1 && prev !== null) {
            // a pinch point: take the sharpest left turn (the face is on the left), so loops stay simple
            const c = to2(cur), p = to2(prev), fx = c[0] - p[0], fy = c[1] - p[1];
            let best = -Infinity;
            l.forEach((o, i) => { const q = to2(o), gx = q[0] - c[0], gy = q[1] - c[1], ang = Math.atan2(fx * gy - fy * gx, fx * gx + fy * gy); if (ang > best) { best = ang; pick = i; } });
          }
          const nx = l.splice(pick, 1)[0];
          prev = cur; cur = nx;
          if (cur === a0) break;
          loop.push(cur);
        }
        const kept = loop.filter((v) => !drop.has(v));
        if (kept.length >= 3) loops.push(kept);
      }
    }
    const shapes = nestLoops(loops.map((l) => l.map(to2)));
    let area = 0, per = 0;
    for (const sh of shapes) for (const [L, sg] of [[sh.outer, 1], ...sh.holes.map((h) => [h, -1])]) {
      let a2 = 0;
      for (let i = 0; i < L.length; i++) { const p = L[i], q = L[(i + 1) % L.length]; a2 += p[0] * q[1] - q[0] * p[1]; per += Math.hypot(q[0] - p[0], q[1] - p[1]); }
      area += (sg * Math.abs(a2)) / 2;
    }
    faces.push({ n: sd.n, d: sd.d, shapes, g: S.G[sd.t], f: S.F[sd.t], area: area / (k2 * k2), per: per / k2, r });
  });
  const tris = Array.from({ length: seeds.length }, () => []);
  for (let t = 0; t < nt; t++) tris[reg[t]].push(t);
  faces.forEach((F) => { F.tris = tris[F.r]; });
  return { S, pt, diag, tol, faces };
}
const ekeyOf = (a, b, np) => (a < b ? a * np + b : b * np + a);

const samePlane = (a, b, tol) => dot3(a.n, b.n) > 1 - 1e-7 && Math.abs(a.d - b.d) < tol * 4;
const onMark = (F, marks, tol) => marks.some((m) => dot3(F.n, m.n) > 1 - 1e-6 && Math.abs(F.d - m.d) < tol * 8);

/**
 * The flat faces as a new mesh: one polygon per face (triangulated with its holes), world-tiled UVs, the source
 * face's properties. A face whose polygon cannot be triangulated keeps its own triangles. marks: {edge, fillet} planes.
 */
function rebuild(A, { one = null, marks = {} } = {}) {
  const { S, pt, tol, faces } = A, out = new Mesh();
  let kept = 0;
  for (const F of faces) {
    const tex = one ?? S.groups[F.g].tex;
    const props = (rec) => {
      for (const k of SOUP_FACE_PROPS) if (F.f && F.f[k] !== undefined) rec[k] = F.f[k];
      if (marks.edge && onMark(F, marks.edge, tol)) rec.edge = true;
      else if (F.f?.edge) rec.edge = true;
      if (marks.fillet && onMark(F, marks.fillet, tol)) rec.fillet = true;
      else if (F.f?.fillet) rec.fillet = true;
    };
    let ok = F.shapes.length > 0, polys = [];
    if (ok) for (const sh of F.shapes) {
      const { pts, tris } = triangulateShape(sh);
      const need = sh.outer.length + sh.holes.reduce((s, h) => s + h.length + 2, 0) - 2;
      if (tris.length !== need) { ok = false; break; }
      polys.push({ pts, tris });
    }
    if (ok) for (const { pts, tris } of polys) {
      const P3 = pts.map((q) => pt(q.vi));
      props(out.polygon(tex, P3, F.n, uvFace(P3, F.n, tex, true), tris, 1));
    } else {
      kept++;
      for (const t of F.tris) { const P3 = [0, 1, 2].map((k) => pt(S.T[t * 3 + k])); props(out.polygon(tex, P3, F.n, uvFace(P3, F.n, tex, true), [[0, 1, 2]], 1)); }
    }
  }
  out.keptFaces = kept;
  return out;
}

/** Edges of the flat faces: {a, b, f1 (face of a>b), f2, d, a1, a2 (into each face), convex, cos} + per point lists. */
function solidEdges(A) {
  const { pt, faces } = A, dir = new Map();
  faces.forEach((F, fi) => { for (const sh of F.shapes) for (const L of [sh.outer, ...sh.holes]) for (let i = 0; i < L.length; i++) dir.set(`${L[i].vi}>${L[(i + 1) % L.length].vi}`, fi); });
  const edges = [], at = new Map();
  for (const [k, f1] of dir) {
    const [a, b] = k.split('>').map(Number);
    if (a > b && dir.has(`${b}>${a}`)) continue;
    const f2 = dir.get(`${b}>${a}`);
    if (f2 === undefined) continue;
    const F1 = faces[f1], F2 = faces[f2], cos = dot3(F1.n, F2.n);
    if (cos > 0.99995) continue;
    const pa = pt(a), pb = pt(b), l = len3(sub3(pb, pa));
    if (l < 1e-9) continue;
    const d = mul3(sub3(pb, pa), 1 / l), a1 = cross3(F1.n, d), a2 = cross3(F2.n, mul3(d, -1));
    const e = { a, b, f1, f2, d, a1, a2, len: l, cos, convex: dot3(F2.n, a1) < 0 };
    edges.push(e);
    for (const v of [a, b]) { const lst = at.get(v); if (lst) lst.push(e); else at.set(v, [e]); }
  }
  return { edges, at };
}

/** A wedge along an edge: three lines parallel to d through V + c[k], cut by the two end planes. -> Mesh | null */
function wedge(tex, rec, pa, pb, d, c, endA, endB) {
  const at = (V, end, sg) => c.map((ck) => {
    const m = end.m, dm = dot3(d, m);
    const s = Math.abs(dm) < 0.2 ? 0 : -dot3(ck, m) / dm;
    return add3(add3(V, ck), mul3(d, s + sg * end.ext));
  });
  const QA = at(pa, endA, -1), QB = at(pb, endB, 1);
  for (let k = 0; k < 3; k++) if (dot3(sub3(QB[k], QA[k]), d) < 1e-9) return null;
  const cen = mul3([...QA, ...QB].reduce(add3, [0, 0, 0]), 1 / 6), m = new Mesh();
  const put = (P) => {
    let n = [0, 0, 0];
    for (let i = 1; i < P.length - 1; i++) n = add3(n, cross3(sub3(P[i], P[0]), sub3(P[i + 1], P[0])));
    if (len3(n) < 1e-18) return;
    n = norm3(n);
    if (dot3(n, sub3(P[0], cen)) < 0) n = mul3(n, -1);
    const f = m.face(tex, P, n, P.map(() => [0, 0]), n, 0);
    for (const k of SOUP_FACE_PROPS) if (rec && rec[k] !== undefined) f[k] = rec[k];
  };
  put(QA); put(QB);
  for (let k = 0; k < 3; k++) { const j = (k + 1) % 3; put([QA[k], QA[j], QB[j], QB[k]]); }
  return m;
}

/** The end plane of an edge cutter at point v (dOut = along the edge, away from it). */
function cutEnd(A, at, e, v, dOut, w) {
  const { faces, tol, pt } = A, F1 = faces[e.f1], F2 = faces[e.f2], V = pt(v);
  const others = (at.get(v) || []).filter((o) => o !== e);
  const shares = (o) => [o.f1, o.f2].map((fi) => (samePlane(faces[fi], F1, tol) ? 1 : samePlane(faces[fi], F2, tol) ? 2 : 0));
  const gOf = (o) => { const q = pt(o.a === v ? o.b : o.a); return norm3(sub3(q, V)); };
  // a straight continuation with the same two faces: a flat cap at the point
  for (const o of others) { const s = shares(o); if (o.convex && s[0] && s[1] && s[0] !== s[1] && dot3(gOf(o), dOut) > 0.9999) return { m: e.d, ext: 0 }; }
  // an inner corner of a face's outline: both cutters stop on the bisector
  for (const o of others) {
    if (!o.convex) continue;
    const s = shares(o), which = s[0] || s[1];
    if (!which || (s[0] && s[1])) continue;
    const Fi = which === 1 ? F1 : F2, ai = which === 1 ? e.a1 : e.a2, g = gOf(o), back = mul3(dOut, -1);
    let th = Math.atan2(dot3(g, ai), dot3(g, back));
    if (th < 0) th += 2 * Math.PI;
    if (th <= Math.PI + 0.02) continue;
    const bis = add3(mul3(back, Math.cos(th / 2)), mul3(ai, Math.sin(th / 2)));
    return { m: norm3(cross3(Fi.n, bis)), ext: 0 };
  }
  // a wall: the cutter stops on it
  for (const o of others) {
    if (o.convex) continue;
    const s = shares(o);
    if (!!s[0] === !!s[1]) continue;
    const wall = faces[s[0] ? o.f2 : o.f1];
    return { m: wall.n, ext: 0 };
  }
  return { m: e.d, ext: 2.2 * w };
}

/** Outer (convex) edges cut w wide. -> {mesh, marks, count} | null when no edge qualifies. */
function chamferPass(A, w, cosMin, one, skip, sink) {
  const { faces, pt, S } = A, { edges, at } = solidEdges(A);
  const cutters = [], marks = [];
  for (const e of edges) {
    if (!e.convex || e.cos > cosMin) continue;
    const F1 = faces[e.f1], F2 = faces[e.f2];
    if ((F1.f?.fillet || F2.f?.fillet) && e.cos > 0.5) continue;
    if (skip && (skip(F1.f) || skip(F2.f))) continue; // faces a cutter made (pockets, stages) keep their crisp rim
    const we = Math.min(w, (0.8 * F1.area) / F1.per, (0.8 * F2.area) / F2.per, e.len * 0.45);
    if (!(we >= w * 0.1)) continue;
    const c1 = mul3(e.a1, we), c2 = mul3(e.a2, we), u = norm3(sub3(c1, c2)), dl = we * sink;
    const o = norm3(add3(e.a1, e.a2));
    const c = [add3(c1, mul3(u, dl)), sub3(c2, mul3(u, dl)), mul3(o, -dl * 1.5)];
    const pa = pt(e.a), pb = pt(e.b);
    const endA = cutEnd(A, at, e, e.a, mul3(e.d, -1), we), endB = cutEnd(A, at, e, e.b, e.d, we);
    const big = F1.area >= F2.area ? F1 : F2;
    const m = wedge(one ?? S.groups[big.g].tex, big.f, pa, pb, e.d, c, endA, endB);
    if (!m) continue;
    cutters.push(m);
    const nc = norm3(cross3(e.d, u)), n = dot3(nc, add3(F1.n, F2.n)) < 0 ? mul3(nc, -1) : nc;
    marks.push({ n, d: dot3(n, add3(pa, c1)) });
  }
  return { list: cutters, marks };
}

/** Inner (concave) edges filled with one facet r wide. */
function filletPass(A, r, one, sink, minLen = 0) {
  const { faces, pt, S, tol } = A, { edges, at } = solidEdges(A);
  const adds = [], marks = [];
  for (const e of edges) {
    if (e.convex || e.cos > 0.94) continue;
    if (e.len < minLen) continue; // Y5 min_facet: an inner edge shorter than this takes no facet (no crowd of slivers at a junction)
    const F1 = faces[e.f1], F2 = faces[e.f2];
    const re = Math.min(r, (0.8 * F1.area) / F1.per, (0.8 * F2.area) / F2.per);
    if (!(re >= r * 0.1)) continue;
    const c1 = mul3(e.a1, re), c2 = mul3(e.a2, re), u = norm3(sub3(c1, c2)), dl = re * sink;
    const inward = norm3(add3(F1.n, F2.n));
    const c = [add3(c1, mul3(u, dl)), sub3(c2, mul3(u, dl)), mul3(inward, -dl * 1.5)];
    const end = (v) => {
      // two inner edges on one face (a ring round a tube that meets a wall): both facets stop on the bisector
      for (const o of at.get(v) || []) {
        if (o === e || o.convex) continue;
        const s = [o.f1, o.f2].map((fi) => (samePlane(faces[fi], F1, tol) ? 1 : samePlane(faces[fi], F2, tol) ? 2 : 0)), which = s[0] || s[1];
        if (!which || (s[0] && s[1])) continue;
        const V = pt(v), g = norm3(sub3(pt(o.a === v ? o.b : o.a), V)), back = v === e.a ? e.d : mul3(e.d, -1), ai = which === 1 ? e.a1 : e.a2;
        let th = Math.atan2(dot3(g, ai), dot3(g, back));
        if (th < 0) th += 2 * Math.PI;
        const bis = add3(mul3(back, Math.cos(th / 2)), mul3(ai, Math.sin(th / 2)));
        return { m: norm3(cross3((which === 1 ? F1 : F2).n, bis)), ext: 0 };
      }
      for (const o of at.get(v) || []) {
        if (o === e || !o.convex) continue;
        const s = [o.f1, o.f2].map((fi) => samePlane(faces[fi], F1, tol) || samePlane(faces[fi], F2, tol));
        if (s[0] === s[1]) continue;
        return { m: faces[s[0] ? o.f2 : o.f1].n, ext: 0 };
      }
      return { m: e.d, ext: 0 };
    };
    const big = F1.area >= F2.area ? F1 : F2, pa = pt(e.a), pb = pt(e.b);
    const m = wedge(one ?? S.groups[big.g].tex, big.f, pa, pb, e.d, c, end(e.a), end(e.b));
    if (!m) continue;
    adds.push(m);
    const nc = norm3(cross3(e.d, u)), n = dot3(nc, inward) < 0 ? mul3(nc, -1) : nc;
    marks.push({ n, d: dot3(n, add3(pa, c1)) });
  }
  return { list: adds, marks };
}

/** Triangle pairs of a mesh that cross each other (pairs sharing a point are neighbours and are skipped). */
export function selfIntersections(mesh) {
  const S = soupOf(mesh), { P, T, nt } = S;
  if (!nt) return 0;
  const bvh = new TriBVH(P, T), p = (t, k) => pointOf(P, T[t * 3 + k]);
  let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) { if (P[i + k] < mn[k]) mn[k] = P[i + k]; if (P[i + k] > mx[k]) mx[k] = P[i + k]; }
  const eps = Math.max(len3(sub3(mx, mn)), 1e-9) * 1e-6;
  const pierces = (t, u) => {
    const a = p(u, 0), b = p(u, 1), c = p(u, 2), n = cross3(sub3(b, a), sub3(c, a)), nl = len3(n);
    if (nl < 1e-18) return false;
    const nn = mul3(n, 1 / nl);
    for (let k = 0; k < 3; k++) {
      const q0 = p(t, k), q1 = p(t, (k + 1) % 3), s0 = dot3(nn, sub3(q0, a)), s1 = dot3(nn, sub3(q1, a));
      if (!((s0 > eps && s1 < -eps) || (s0 < -eps && s1 > eps))) continue;
      const x = add3(q0, mul3(sub3(q1, q0), s0 / (s0 - s1)));
      const w0 = dot3(cross3(sub3(b, x), sub3(c, x)), nn) / nl, w1 = dot3(cross3(sub3(c, x), sub3(a, x)), nn) / nl, w2 = 1 - w0 - w1;
      if (w0 > 1e-6 && w1 > 1e-6 && w2 > 1e-6) return true;
    }
    return false;
  };
  let count = 0;
  const hits = [];
  for (let t = 0; t < nt; t++) {
    const lo = [0, 1, 2].map((k) => Math.min(p(t, 0)[k], p(t, 1)[k], p(t, 2)[k])), hi = [0, 1, 2].map((k) => Math.max(p(t, 0)[k], p(t, 1)[k], p(t, 2)[k]));
    hits.length = 0;
    bvh.overlap(lo, hi, hits);
    for (const u of hits) {
      if (u <= t) continue;
      let shared = false;
      for (let i = 0; i < 3 && !shared; i++) for (let j = 0; j < 3; j++) if (T[t * 3 + i] === T[u * 3 + j]) { shared = true; break; }
      if (!shared && (pierces(t, u) || pierces(u, t))) count++;
    }
  }
  return count;
}

/** closed / manifold / self-intersection numbers of a mesh (the measured statement of a joined body). */
export function solidReport(mesh) {
  const r = manifoldReport(mesh);
  return { triangles: r.triangles, closed: r.closed, manifold: r.closed && r.flipped === 0 && r.nonManifoldVertices === 0, open_edges: r.open, non_manifold_edges: r.nonManifold, shells: r.components, self_intersections: selfIntersections(mesh) };
}

/**
 * Several closed meshes -> one closed solid. o: {chamfer?: w, fillet?: r, angle?: 30 (deg, the least fold a chamfer
 * takes), one?: texture for every face (default: each face keeps its own)}. -> {mesh, stats}
 */
export function joinSolid(meshes, o = {}) {
  const tin = meshes.reduce((s, m) => s + m.triangles, 0);
  const notes = [];
  let mesh = unionAll(meshes).mesh;
  const bad = (m) => { const r = manifoldReport(m); return r.open + r.nonManifold + r.nonManifoldVertices + r.flipped; };
  const flat = (m, marks) => {
    const A = flatFaces(m, { one: !!o.one });
    const r = rebuild(A, { one: o.one ?? null, marks });
    // a rebuild that opened the solid (a polygon the triangulator could not close) is not used
    return bad(r) <= bad(m) ? r : m;
  };
  // Y5: a union of all parts at once that left a defect is tried again part by part, forwards then backwards
  if (meshes.length > 2 && bad(mesh) > 0) {
    for (const order of [meshes, meshes.slice().reverse()]) {
      let acc = null;
      try { acc = order.reduce((m, x) => (m ? unionAll([m, x]).mesh : x), null); } catch { acc = null; }
      if (acc && bad(acc) < bad(mesh)) mesh = acc;
      if (bad(mesh) === 0) break;
    }
  }
  mesh = flat(mesh);
  const stats = { parts: meshes.length, triangles_in: tin, fillets: 0, chamfered_edges: 0 };
  const r = Number(o.fillet ?? 0), w = Number(o.chamfer ?? 0);
  // wedges all at once (exact sections first, then sections sunk a little past the faces); when both leave a
  // defect the list is halved and applied piece by piece, and an edge that cannot be done alone is left sharp
  const apply = (mk, cut) => {
    const run = (m, list) => { try { return cut ? subtractAll(m, list).mesh : unionAll([m, ...list]).mesh; } catch { return null; } };
    const b0 = bad(mesh);
    let first = null;
    for (const sink of [0, 0.1]) {
      const W = mk(sink);
      first ??= W;
      if (!W.list.length) return { n: 0, of: 0, marks: [] };
      const next = run(mesh, W.list);
      if (next && bad(next) <= b0) { mesh = next; return { n: W.list.length, of: W.list.length, marks: W.marks }; }
    }
    let n = 0;
    const rec = (m, list) => {
      const next = run(m, list);
      if (next && bad(next) <= b0) { n += list.length; return next; }
      if (list.length === 1) return m;
      const h = list.length >> 1;
      return rec(rec(m, list.slice(0, h)), list.slice(h));
    };
    mesh = rec(mesh, first.list);
    return { n, of: first.list.length, marks: first.marks };
  };
  let fm = [];
  if (r > 0) {
    const A = flatFaces(mesh), f = apply((sink) => filletPass(A, r, o.one ?? null, sink, Number(o.min_facet ?? 0)), false);
    mesh = flat(mesh, { fillet: f.marks });
    stats.fillets = f.n; fm = f.marks;
    if (f.n < f.of) notes.push(`${f.of - f.n} of ${f.of} inner corners were left sharp (the fillet could not be built there); a smaller fillet reaches more`);
  }
  if (w > 0) {
    const A = flatFaces(mesh), c = apply((sink) => chamferPass(A, w, Math.cos(Number(o.angle ?? 30) * DEG), o.one ?? null, o.skip ?? null, sink), true);
    mesh = flat(mesh, { edge: c.marks, fillet: fm });
    stats.chamfered_edges = c.n;
    if (c.n < c.of) notes.push(`${c.of - c.n} of ${c.of} outer edges were left sharp (the chamfer could not be built there); a smaller chamfer reaches more`);
  }
  Object.assign(stats, solidReport(mesh));
  if (!stats.closed) notes.push(stats.non_manifold_edges && !stats.open_edges ? 'two parts touch only along an edge: overlap them a little (move one a few millimetres into the other) so the body is one closed solid' : 'the body is not closed: every part of a body must be a closed solid that overlaps or touches another on a face');
  if (stats.shells > 1) notes.push(`${stats.shells} separate pieces: some parts do not touch the others; overlap them or take them out of the body`);
  if (notes.length) stats.notes = notes;
  return { mesh, stats };
}
