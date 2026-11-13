// Z1 (L10): trim a closed mesh to a straight prism (an outline of another view pushed through a depth range) without a
// mesh boolean. The outline is cut into convex pieces; the mesh is clipped by the plane of every outline edge and the
// cut is closed with the section the plane makes (a cap). Exact, closed, and a few milliseconds where the robust
// boolean takes hundreds. Planes are moved out by 0.3 micrometres so a wall that lies exactly on the outline is kept
// whole instead of being cut along itself.
import { Mesh } from './mesh.js';
import { uvFace } from './faces.js';
import { triangulateShape } from '../poly2d.js';

// Every tolerance follows the size of the outline (set per trim): the nudge is a millionth of its longer side
// (0.3 micrometres on a 0.3 m part), points are matched on a grid a hundredth of that.
let NUDGE = 1e-5, EPS = 1e-9, Q = 1e7, TOL = 1e-7;
// Point ids by position: the same point reached along two different chains of clips differs in its last bits, and the
// outline's 0.3 micrometre nudge makes real features a few 1e-6 apart, so points are matched on a 1e-7 grid, and a
// point that sits on a cell border is also looked up in the next cell.
function welder() {
  const ids = new Map();
  const find = (p) => {
    const r0 = p[0] * Q, r1 = p[1] * Q, r2 = p[2] * Q, b0 = Math.round(r0), b1 = Math.round(r1), b2 = Math.round(r2);
    const k0 = `${b0},${b1},${b2}`;
    let id = ids.get(k0);
    if (id !== undefined) return id;
    const a0 = Math.abs(r0 - b0) > 0.499 ? b0 + (r0 > b0 ? 1 : -1) : null, a1 = Math.abs(r1 - b1) > 0.499 ? b1 + (r1 > b1 ? 1 : -1) : null, a2 = Math.abs(r2 - b2) > 0.499 ? b2 + (r2 > b2 ? 1 : -1) : null;
    if (a0 !== null || a1 !== null || a2 !== null) for (let m = 1; m < 8; m++) {
      if ((m & 1 && a0 === null) || (m & 2 && a1 === null) || (m & 4 && a2 === null)) continue;
      id = ids.get(`${m & 1 ? a0 : b0},${m & 2 ? a1 : b1},${m & 4 ? a2 : b2}`);
      if (id !== undefined) return id;
    }
    ids.set(k0, (id = ids.size));
    return id;
  };
  const f = (p) => p.k3 ?? (p.k3 = find(p)); // remembered on the point (points are made new for every trim)
  f.rep = (p) => p;
  return f;
}
let key3 = welder();
const key2 = (q) => `${q[0].toFixed(9)},${q[1].toFixed(9)}`;
const less = (a, b) => a[0] < b[0] || (a[0] === b[0] && (a[1] < b[1] || (a[1] === b[1] && a[2] < b[2])));
/** The point where edge a-b meets the plane (the same bits whichever way the edge is walked). */
function cross3(a, b, da, db) {
  if (less(b.p, a.p)) { const t = a; a = b; b = t; const d = da; da = db; db = d; }
  const k = da / (da - db);
  return { p: [a.p[0] + (b.p[0] - a.p[0]) * k, a.p[1] + (b.p[1] - a.p[1]) * k, a.p[2] + (b.p[2] - a.p[2]) * k], uv: [a.uv[0] + (b.uv[0] - a.uv[0]) * k, a.uv[1] + (b.uv[1] - a.uv[1]) * k] };
}
/**
 * Keep the part of every polygon with dist(p) <= 0. segs (when given) collects the cut edges, walked the way the cap
 * must walk them. keepOn = what to do with a polygon lying in the plane.
 */
function clipPolys(polys, dist, segs, keepOn = true) {
  const out = [];
  for (const P of polys) {
    const d = P.V.map((v) => dist(v.p));
    let pos = 0, neg = 0;
    for (const x of d) { if (x > EPS) pos++; else if (x < -EPS) neg++; }
    if (!pos) { if (neg || keepOn) out.push(P); continue; }
    if (!neg) continue;
    const V = [];
    let ea = null, eb = null; // the new edge on the plane: from where the polygon leaves the kept side to where it comes back
    for (let i = 0; i < P.V.length; i++) {
      const a = P.V[i], b = P.V[(i + 1) % P.V.length], da = d[i], db = d[(i + 1) % P.V.length];
      if (da <= EPS) V.push(a);
      if ((da > EPS && db < -EPS) || (da < -EPS && db > EPS)) { const x = cross3(a, b, da, db); V.push(x); if (da < 0) ea = x; else eb = x; }
      else if (da <= EPS && da >= -EPS && db > EPS) ea = a;
      else if (da > EPS && db <= EPS && db >= -EPS) eb = b;
    }
    if (V.length < 3) continue;
    out.push({ ...P, V });
    if (segs && ea && eb) segs.push([eb.p, ea.p]);
  }
  return out;
}
/** Chain directed segments into closed loops (by welded end points). null when a chain does not close. */
function chainLoops(segs) {
  const from = new Map();
  for (const s of segs) { const k = key3(s[0]); if (key3(s[1]) === k) continue; if (!from.has(k)) from.set(k, []); from.get(k).push(s); }
  const loops = [];
  for (const list of from.values()) while (list.length) {
    const s0 = list.pop(), L = [s0[0]], k0 = key3(s0[0]);
    let cur = s0[1];
    for (let guard = 0; guard < 100000; guard++) {
      if (key3(cur) === k0) break;
      L.push(cur);
      const nx = from.get(key3(cur));
      if (!nx || !nx.length) return null;
      cur = nx.pop()[1];
    }
    if (L.length >= 3) loops.push(L);
  }
  return loops;
}
const area2 = (L) => { let s = 0; for (let i = 0; i < L.length; i++) { const a = L[i], b = L[(i + 1) % L.length]; s += a[0] * b[1] - b[0] * a[1]; } return s; };
function inside2(q, L) { let c = false; for (let i = 0, j = L.length - 1; i < L.length; j = i++) if ((L[i][1] > q[1]) !== (L[j][1] > q[1]) && q[0] < ((L[j][0] - L[i][0]) * (q[1] - L[i][1])) / (L[j][1] - L[i][1]) + L[i][0]) c = !c; return c; }
/** Cap polygons of one plane (normal n, in-plane axes e1, e2 with e1 x e2 = n) from its cut segments. */
function capPolys(segs, n, e1, e2, proto) {
  if (!segs.length) return [];
  const loops = chainLoops(segs);
  if (!loops) throw new Error('open section');
  const to2 = (p) => [p[0] * e1[0] + p[1] * e1[1] + p[2] * e1[2], p[0] * e2[0] + p[1] * e2[1] + p[2] * e2[2]];
  let L2 = loops.map((L) => ({ L, q: L.map(to2) })).map((x) => ({ ...x, a: area2(x.q) })).filter((x) => Math.abs(x.a) > 1e-12);
  if (!L2.length) return [];
  // the biggest loop is an outer one: its turn sets which way round "outer" is in these axes
  if (L2.reduce((m, x) => (Math.abs(x.a) > Math.abs(m.a) ? x : m)).a < 0) L2 = L2.map((x) => ({ L: x.L.slice().reverse(), q: x.q.slice().reverse(), a: -x.a }));
  const outers = L2.filter((x) => x.a > 0).map((x) => ({ ...x, holes: [] }));
  for (const h of L2.filter((x) => x.a < 0)) {
    const host = outers.filter((o) => inside2(h.q[0], o.q)).sort((a, b) => a.a - b.a)[0];
    if (!host) throw new Error('stray hole in a section');
    host.holes.push(h);
  }
  const out = [];
  for (const o of outers) {
    const back = new Map();
    for (const x of [o, ...o.holes]) x.q.forEach((q, i) => back.set(key2(q), x.L[i]));
    const r = triangulateShape({ outer: o.q, holes: o.holes.map((h) => h.q) });
    for (const [a, b, c] of r.tris) {
      const T = [a, b, c].map((i) => back.get(key2(r.pts[i])));
      if (T.some((p) => !p)) throw new Error('section point lost');
      out.push({ ...proto, n, cap: true, V: T.map((p) => ({ p, uv: [0, 0] })) });
    }
  }
  return out;
}
/** Convex pieces of an outline with holes: triangles merged across shared edges while the result stays convex. -> [{pts:[[u,v]..] ccw, bound:[true = an outline edge]}]. */
export function convexPieces(outer, holes = []) {
  const r = triangulateShape({ outer, holes });
  const bnd = new Set();
  for (const L of [outer, ...holes]) for (let i = 0; i < L.length; i++) { const a = key2(L[i]), b = key2(L[(i + 1) % L.length]); bnd.add(`${a}|${b}`); bnd.add(`${b}|${a}`); }
  let pieces = r.tris.map((t) => { let P = t.map((i) => r.pts[i]); if (area2(P) < 0) P = P.reverse(); return P; }).filter((P) => area2(P) > 1e-14);
  const convex = (P) => { for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length], c = P[(i + 2) % P.length]; if ((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) < -1e-12) return false; } return true; };
  for (let merged = true; merged;) {
    merged = false;
    outer: for (let i = 0; i < pieces.length; i++) for (let j = i + 1; j < pieces.length; j++) {
      const A = pieces[i], B = pieces[j];
      for (let x = 0; x < A.length; x++) {
        const a0 = key2(A[x]), a1 = key2(A[(x + 1) % A.length]);
        if (bnd.has(`${a0}|${a1}`)) continue;
        const y = B.findIndex((q, k) => key2(q) === a1 && key2(B[(k + 1) % B.length]) === a0);
        if (y < 0) continue;
        const M = [];
        for (let k = 1; k <= A.length - 1; k++) M.push(A[(x + k) % A.length]); // A from a1 round to a0
        for (let k = 1; k <= B.length - 1; k++) M.push(B[(y + k) % B.length]); // B from a0 round to a1
        // a0 and a1 each appear twice (end of one run, start of the other): drop the doubles
        const U = M.filter((q, k) => key2(q) !== key2(M[(k + M.length - 1) % M.length]));
        if (U.length >= 3 && convex(U)) { pieces[i] = U; pieces.splice(j, 1); merged = true; break outer; }
      }
    }
  }
  return pieces.map((P) => ({ pts: P, bound: P.map((q, i) => bnd.has(`${key2(q)}|${key2(P[(i + 1) % P.length])}`)) }));
}

/**
 * mesh ∩ prism. ax = {u, v, d} (the world axis of the outline's u, v and of its depth), outer / holes = the outline
 * (internal units), depth = [d0, d1] | null (unbounded). tex = the texture of the caps. -> Mesh, or throws when a
 * section does not close or the outline needs more than maxPieces convex pieces (the caller falls back to the boolean).
 */
export function clipToPrism(mesh, { ax, outer, holes = [], depth = null, maxPieces = 12 }, tex, hard = true) {
  const us = outer.map((q) => q[0]), vs = outer.map((q) => q[1]), size = Math.max(Math.max(...us) - Math.min(...us), Math.max(...vs) - Math.min(...vs), 1e-9);
  NUDGE = 1e-6 * size; EPS = 1e-10 * size; TOL = NUDGE / 100; Q = 1 / TOL;
  key3 = welder();
  let O = outer.slice();
  if (area2(O) < 0) O.reverse();
  let H = holes.map((h) => (area2(h) > 0 ? h.slice().reverse() : h));
  // the outline itself is moved out by NUDGE (every corner along its mitre), so all pieces share the same corners
  const grow = (L) => L.map((b, i) => {
    const a = L[(i + L.length - 1) % L.length], c = L[(i + 1) % L.length];
    const l0 = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, l1 = Math.hypot(c[0] - b[0], c[1] - b[1]) || 1;
    const n0 = [(b[1] - a[1]) / l0, -(b[0] - a[0]) / l0], n1 = [(c[1] - b[1]) / l1, -(c[0] - b[0]) / l1], k = NUDGE / Math.max(0.2, 1 + n0[0] * n1[0] + n0[1] * n1[1]);
    return [b[0] + (n0[0] + n1[0]) * k, b[1] + (n0[1] + n1[1]) * k];
  });
  O = grow(O); H = H.map(grow);
  let polys = [];
  for (const g of mesh.groups.values()) {
    if (g.overlay || !g.faces) continue;
    for (const f of g.faces) for (let i = f.i; i < f.i + f.ic; i += 3) polys.push({ g, f, n: f.n, V: [0, 1, 2].map((k) => { const v = g.idx[i + k]; return { p: [g.pos[v * 3], g.pos[v * 3 + 1], g.pos[v * 3 + 2]], uv: [g.uv[v * 2], g.uv[v * 2 + 1]] }; }) });
  }
  const axis = (i, s = 1) => { const q = [0, 0, 0]; q[i] = s; return q; };
  const proto = { g: { tex }, f: { mode: 1, ...(hard ? { hard: true } : {}) } };
  const capped = (list, dist, n, e1, e2) => { const segs = [], out = clipPolys(list, dist, segs); return out.concat(capPolys(segs, n, e1, e2, proto)); };
  if (depth) {
    polys = capped(polys, (p) => p[ax.d] - depth[1] - NUDGE, axis(ax.d), axis(ax.u), axis(ax.v, ax.d === 1 ? -1 : 1));
    polys = capped(polys, (p) => depth[0] - NUDGE - p[ax.d], axis(ax.d, -1), axis(ax.v, ax.d === 1 ? -1 : 1), axis(ax.u));
  }
  const ed = axis(ax.d);
  const pieces = convexPieces(O, H), out = [], internal = [], byPiece = [];
  // every piece sections the whole mesh once per outline edge: past a dozen pieces (a long concave curve) the robust boolean is the faster tool
  if (pieces.length > maxPieces) throw new Error('too many convex pieces');
  for (const [pi, pc] of pieces.entries()) {
    let cur = polys;
    const N = pc.pts.length;
    for (const pass of [true, false]) for (let i = 0; i < N && cur.length; i++) { // outline edges first (the solid is closed: capped), then the joins to the next pieces
      if (pc.bound[i] !== pass) continue;
      const a = pc.pts[i], b = pc.pts[(i + 1) % N], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = (b[1] - a[1]) / l, ny = -(b[0] - a[0]) / l; // outward (ccw piece)
      if (pass) {
        const n3 = [0, 0, 0]; n3[ax.u] = nx; n3[ax.v] = ny;
        const t3 = [0, 0, 0]; t3[ax.u] = -ny; t3[ax.v] = nx; // along the edge
        cur = capped(cur, (p) => (p[ax.u] - a[0]) * nx + (p[ax.v] - a[1]) * ny, n3, t3, ed);
      } else {
        // the same number for both pieces that share the edge: measured from its smaller end
        const fwd = a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]), p0 = fwd ? a : b, p1 = fwd ? b : a, L = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) || 1, mx = (p1[1] - p0[1]) / L, my = -(p1[0] - p0[0]) / L, sg = fwd ? 1 : -1;
        cur = clipPolys(cur, (p) => sg * ((p[ax.u] - p0[0]) * mx + (p[ax.v] - p0[1]) * my), null, fwd);
        internal.push({ p0, mx, my, pi });
      }
    }
    for (const P of cur) out.push(P);
    byPiece.push(cur);
  }
  // T-junctions on the joins between pieces: a point of one piece inside an edge of the next is added to that edge
  if (internal.length) {
    const planes = new Map(); // one entry per join line, with the pieces that meet on it
    for (const pl of internal) {
      const k = `${key2(pl.p0)}|${pl.mx.toFixed(9)},${pl.my.toFixed(9)}`;
      if (!planes.has(k)) planes.set(k, { ...pl, pcs: new Set() });
      planes.get(k).pcs.add(pl.pi);
    }
    for (const pl of planes.values()) {
      const near = [...pl.pcs].flatMap((i) => byPiece[i]);
      const on = (p) => Math.abs((p[ax.u] - pl.p0[0]) * pl.mx + (p[ax.v] - pl.p0[1]) * pl.my) <= TOL;
      const pts = new Map(), touch = [];
      for (const P of near) {
        let c = 0;
        const F = P.V.map((v) => { const o = on(v.p); if (o) { c++; pts.set((v.id ??= key3(v.p)), v.p); } return o; });
        if (c >= 2) touch.push([P, F]);
      }
      if (pts.size < 3) continue;
      const list = [...pts.values()];
      const hx = -pl.my, hy = pl.mx, LS = new Float64Array(list.length * 2); // along the join line, and along the depth
      list.forEach((q, k) => { LS[k * 2] = q[ax.u] * hx + q[ax.v] * hy; LS[k * 2 + 1] = q[ax.d]; });
      for (const [P, F] of touch) {
        let V = null;
        for (let i = 0; i < F.length; i++) {
          const a = P.V[i], b = P.V[(i + 1) % F.length];
          if (V) V.push(a);
          if (!F[i] || !F[(i + 1) % F.length]) continue;
          const e = [b.p[0] - a.p[0], b.p[1] - a.p[1], b.p[2] - a.p[2]], l2 = e[0] * e[0] + e[1] * e[1] + e[2] * e[2];
          if (!(l2 > 1e-14)) continue;
          const mids = [], ap = a.p, e0 = e[0], e1 = e[1], e2 = e[2], ka = (a.id ??= key3(a.p)), kb = (b.id ??= key3(b.p));
          if (ka === kb) continue;
          const sa = ap[ax.u] * hx + ap[ax.v] * hy, sb = b.p[ax.u] * hx + b.p[ax.v] * hy, s0 = Math.min(sa, sb) - TOL * 4, s1 = Math.max(sa, sb) + TOL * 4, d0 = Math.min(ap[ax.d], b.p[ax.d]) - TOL * 4, d1 = Math.max(ap[ax.d], b.p[ax.d]) + TOL * 4;
          for (let k = 0; k < list.length; k++) {
            if (LS[k * 2] < s0 || LS[k * 2] > s1 || LS[k * 2 + 1] < d0 || LS[k * 2 + 1] > d1) continue;
            const q = list[k];
            const w0 = q[0] - ap[0], w1 = q[1] - ap[1], w2 = q[2] - ap[2], t = (w0 * e0 + w1 * e1 + w2 * e2) / l2;
            if (t <= 0 || t >= 1 || q.k3 === ka || q.k3 === kb) continue;
            const dx = w0 - e0 * t, dy = w1 - e1 * t, dz = w2 - e2 * t;
            if (dx * dx + dy * dy + dz * dz > TOL * TOL * 9) continue;
            mids.push({ t, v: { p: q, uv: [a.uv[0] + (b.uv[0] - a.uv[0]) * t, a.uv[1] + (b.uv[1] - a.uv[1]) * t] } });
          }
          if (!mids.length) continue;
          if (!V) V = P.V.slice(0, i + 1);
          mids.sort((x, y) => x.t - y.t);
          for (const x of mids) V.push(x.v);
        }
        if (V) { P.V = V; P.fan = true; }
      }
    }
  }
  // ---- the pieces of one source face (or of one cap plane) become one face again: their outer boundary, re-triangulated
  const groups = new Map(), uvOf = new Map();
  for (const P of out) {
    const id = P.cap ? `cap:${P.n.map((x) => Math.round(x * 1e6)).join(',')}:${Math.round((P.V[0].p[0] * P.n[0] + P.V[0].p[1] * P.n[1] + P.V[0].p[2] * P.n[2]) * 1e4)}` : P.f;
    let G = groups.get(id);
    if (!G) groups.set(id, (G = { n: P.n, tex: P.g.tex, f: P.f, cap: !!P.cap, edges: new Map() }));
    const K = P.V.map((v) => (v.id ??= key3(v.p)));
    for (let k = 0; k < P.V.length; k++) {
      const a = K[k], b = K[(k + 1) % K.length];
      if (a === b) continue;
      if (!P.cap && !uvOf.has(a)) uvOf.set(a, P.V[k].uv);
      if (G.edges.has(`${b}|${a}`)) G.edges.delete(`${b}|${a}`); else G.edges.set(`${a}|${b}`, [key3.rep(P.V[k].p), key3.rep(P.V[(k + 1) % K.length].p)]);
    }
  }
  const all = [];
  for (const G of groups.values()) {
    if (!G.edges.size) continue;
    const loops = chainLoops([...G.edges.values()]);
    if (!loops) throw new Error('open face boundary');
    G.loops = loops;
    for (const L of loops) all.push(L);
  }
  // a point that lies on a straight run in every boundary it is part of is not a corner of anything: dropped everywhere
  const straight = new Map();
  for (const L of all) for (let k = 0; k < L.length; k++) {
    const a = L[(k + L.length - 1) % L.length], b = L[k], c = L[(k + 1) % L.length], e0 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e1 = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
    const cr = [e0[1] * e1[2] - e0[2] * e1[1], e0[2] * e1[0] - e0[0] * e1[2], e0[0] * e1[1] - e0[1] * e1[0]], l0 = Math.hypot(...e0), l1 = Math.hypot(...e1);
    const st = Math.hypot(...cr) <= 1e-7 * l0 * l1 && e0[0] * e1[0] + e0[1] * e1[1] + e0[2] * e1[2] > 0, kb = key3(b);
    straight.set(kb, (straight.get(kb) ?? true) && st);
  }
  const m = new Mesh();
  for (const G of groups.values()) {
    if (!G.loops) continue;
    const n = G.n, ax0 = Math.abs(n[0]) < 0.6 ? [1, 0, 0] : Math.abs(n[1]) < 0.6 ? [0, 1, 0] : [0, 0, 1];
    let e1 = [ax0[1] * n[2] - ax0[2] * n[1], ax0[2] * n[0] - ax0[0] * n[2], ax0[0] * n[1] - ax0[1] * n[0]];
    const l = Math.hypot(...e1); e1 = e1.map((x) => x / l);
    const e2 = [n[1] * e1[2] - n[2] * e1[1], n[2] * e1[0] - n[0] * e1[2], n[0] * e1[1] - n[1] * e1[0]];
    const to2 = (p) => [p[0] * e1[0] + p[1] * e1[1] + p[2] * e1[2], p[0] * e2[0] + p[1] * e2[1] + p[2] * e2[2]];
    const L2 = G.loops.map((L) => L.filter((p) => !straight.get(key3(p)))).filter((L) => L.length >= 3).map((L) => ({ L, q: L.map(to2) })).map((x) => ({ ...x, a: area2(x.q) })).filter((x) => Math.abs(x.a) > 1e-12);
    const outers = L2.filter((x) => x.a > 0).map((x) => ({ ...x, holes: [] }));
    for (const h of L2.filter((x) => x.a < 0)) {
      const host = outers.filter((o) => inside2(h.q[0], o.q)).sort((a, b) => a.a - b.a)[0];
      if (!host) throw new Error('stray hole in a face');
      host.holes.push(h);
    }
    for (const o of outers) {
      const back = new Map();
      for (const x of [o, ...o.holes]) x.q.forEach((q, k) => back.set(key2(q), x.L[k]));
      const r = triangulateShape({ outer: o.q, holes: o.holes.map((h) => h.q) });
      if (!r.tris.length) continue;
      const pts = r.pts.map((q) => back.get(key2(q)));
      if (pts.some((p) => !p)) throw new Error('face point lost');
      const mode = G.cap ? 1 : G.f.mode ?? 0;
      const f = m.polygon(G.tex, pts, n, mode === 1 ? uvFace(pts, n, G.tex, true) : pts.map((p) => uvOf.get(key3(p)) ?? [0, 0]), r.tris, mode);
      for (const [k, v] of Object.entries(G.f)) if (!['v', 'vc', 'i', 'ic', 'n', 'mode'].includes(k) && f[k] === undefined) f[k] = v;
    }
  }
  return m;
}
