// T3 (B4): roofs on any footprint. A weighted straight skeleton of a simple polygon: every edge moves inward at its own
// speed (1 = a sloped roof plane, 0 = a vertical gable end), corners slide along the bisectors, an edge that shrinks to
// nothing drops out (edge event), a reflex corner that reaches another edge splits the wavefront (split event). The
// swept strips of every edge, lifted by a height function of time, are its roof face: planes for gable / hip roofs
// (height = time x tan pitch), curved strips for shells (a profile over time, sampled at stations).
// Pure geometry in plan metres [x, z]; no imports.

const EPS = 1e-9;
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]], add = (a, b) => [a[0] + b[0], a[1] + b[1]], mul = (a, k) => [a[0] * k, a[1] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1], crs = (a, b) => a[0] * b[1] - a[1] * b[0];
export const area2 = (P) => P.reduce((s, p, i) => s + crs(p, P[(i + 1) % P.length]), 0);

/** Drop repeated and collinear points (same direction) of a closed outline; CCW. */
export function cleanLoop(P0) {
  let P = area2(P0) < 0 ? P0.slice().reverse() : P0.slice();
  for (let changed = true; changed && P.length > 3;) {
    changed = false;
    for (let i = 0; i < P.length && P.length > 3; i++) {
      const a = P[(i + P.length - 1) % P.length], b = P[i], c = P[(i + 1) % P.length];
      const d1 = sub(b, a), d2 = sub(c, b), l1 = Math.hypot(...d1), l2 = Math.hypot(...d2);
      if (l1 < 1e-7 || (l2 > 1e-7 && Math.abs(crs(d1, d2)) / (l1 * l2) < 1e-7 && dot(d1, d2) > 0)) { P.splice(i, 1); changed = true; i--; }
    }
  }
  return P;
}

/**
 * Weighted straight skeleton. P: CCW simple outline [[x, z], ..] (no repeated or collinear points: cleanLoop), speeds:
 * one per edge (edge i = P[i] -> P[i+1]), stations: extra times (sorted) at which every strip is cut (curved roofs).
 * -> {strips:[{e, t0, t1, pts:[[x,z] x 4]}], tmax}; throws when the events do not settle (the caller falls back).
 */
export function skeleton(P, speeds, { stations = [] } = {}) {
  const n = P.length;
  const E = P.map((a, i) => {
    const b = P[(i + 1) % n], L = Math.hypot(...sub(b, a)), d = mul(sub(b, a), 1 / L), nn = [-d[1], d[0]];
    return { a, d, n: nn, s: speeds[i], c: dot(nn, a) };
  });
  const vel = (eL, eR) => {
    const A = E[eL], B = E[eR], det = A.n[0] * B.n[1] - A.n[1] * B.n[0];
    if (Math.abs(det) < 1e-9) return dot(A.n, B.n) > 0 ? mul(A.n, Math.max(A.s, B.s)) : null;
    return [(A.s * B.n[1] - B.s * A.n[1]) / det, (A.n[0] * B.s - B.n[0] * A.s) / det];
  };
  const vtx = (x, t, eL, eR) => ({ x, t, eL, eR, v: vel(eL, eR) ?? [0, 0], dead: !vel(eL, eR) });
  const at = (V, t) => add(V.x, mul(V.v, t - V.t));
  // a corner between two edges that now run against each other (a closed ridge: a needle of no area) is folded away:
  // the shorter side of the needle goes, the longer edge carries on from the neighbour's corner
  const settle = (L) => {
    for (let guard = 0; guard < 4 * L.length + 8 && L.length >= 3; guard++) {
      const j = L.findIndex((V) => V.dead);
      if (j < 0) break;
      const k = L.length, a = L[(j + k - 1) % k], V = L[j], b = L[(j + 1) % k];
      const da = Math.hypot(...sub(a.x, V.x)), db = Math.hypot(...sub(b.x, V.x));
      let N, drop;
      if (Math.abs(da - db) < 1e-7) { N = vtx(a.x, V.t, a.eL, b.eR); drop = [(j + k - 1) % k, j, (j + 1) % k]; }
      else if (da < db) { N = vtx(a.x, V.t, a.eL, V.eR); drop = [(j + k - 1) % k, j]; }
      else { N = vtx(b.x, V.t, V.eL, b.eR); drop = [j, (j + 1) % k]; }
      if (drop.length >= k) return [];
      // rebuild the cycle: the kept corners in order, N where the dropped run was (the run's first index = start)
      const out = [], start = drop.find((i) => !drop.includes((i + k - 1) % k));
      for (let s = 0; s < k; s++) { const i = (start + s) % k; if (i === start) out.push(N); if (!drop.includes(i)) out.push(L[i]); }
      L = out;
    }
    return L;
  };
  const strips = [];
  let tmax = 0;
  const lavs = [P.map((p, i) => vtx(p, 0, (i + n - 1) % n, i))];
  const st = stations.slice().sort((a, b) => a - b);
  let guard = 0;
  while (lavs.length) {
    if (++guard > 20000) throw new Error('straight skeleton did not settle');
    const L = settle(lavs.pop());
    if (L.length < 3 || L.some((V) => V.dead) || Math.abs(area2(L.map((V) => V.x))) < 1e-10) continue;
    const T = L[0].t, k = L.length;
    // the next event of this wavefront
    let best = { t: Infinity };
    for (let j = 0; j < k; j++) {
      const A = L[j], B = L[(j + 1) % k], d = E[A.eR].d, len0 = dot(d, sub(B.x, A.x)), rate = dot(d, sub(B.v, A.v));
      if (len0 < 1e-9) { if (T < best.t) best = { t: T, type: 'edge', j }; continue; }
      if (rate < -1e-12) { const t = T - len0 / rate; if (t < best.t) best = { t, type: 'edge', j }; }
    }
    for (let j = 0; j < k; j++) {
      const V = L[j], dL = E[V.eL].d, dR = E[V.eR].d;
      if (crs(dL, dR) > -1e-9) continue; // convex corner
      for (let m = 0; m < k; m++) {
        const A = L[m], B = L[(m + 1) % k], e = A.eR;
        if (m === j || (m + 1) % k === j || e === V.eL || e === V.eR) continue;
        const Ed = E[e], dist = dot(Ed.n, V.x) - (Ed.c + Ed.s * T), rate = dot(Ed.n, V.v) - Ed.s;
        if (dist < -1e-9 || rate > -1e-12) continue;
        const t = T + Math.max(0, dist) / -rate;
        if (!(t < best.t)) continue;
        const X = at(V, t), s = dot(Ed.d, X), sa = dot(Ed.d, at(A, t)), sb = dot(Ed.d, at(B, t));
        if (s >= sa - 1e-7 && s <= sb + 1e-7) best = { t, type: 'split', j, m };
      }
    }
    // a station before the event: cut every strip there and carry on
    const nextSt = st.find((q) => q > T + 1e-9);
    if (nextSt !== undefined && nextSt < best.t - 1e-9) best = { t: nextSt, type: 'station' };
    if (!Number.isFinite(best.t)) continue;
    const t1 = best.t;
    // sweep every wavefront edge from T to t1
    if (t1 > T + 1e-12) for (let j = 0; j < k; j++) { const A = L[j], B = L[(j + 1) % k]; strips.push({ e: A.eR, t0: T, t1, pts: [A.x, B.x, at(B, t1), at(A, t1)] }); }
    tmax = Math.max(tmax, t1);
    const moved = L.map((V) => ({ ...V, x: at(V, t1), t: t1 }));
    if (best.type === 'station') { lavs.push(moved); continue; }
    if (best.type === 'edge') {
      const j = best.j, A = moved[j], B = moved[(j + 1) % k];
      if (A.eL === B.eR) continue; // the last two edges met: this wavefront is done
      const N = vtx(A.x, t1, A.eL, B.eR), out = moved.filter((_, i) => i !== j && i !== (j + 1) % k);
      out.splice(Math.min(j, out.length), 0, N);
      if (j === k - 1) { out.pop(); out.unshift(N); }
      lavs.push(out);
      continue;
    }
    // split: two wavefronts
    const { j, m } = best, V = moved[j], e = moved[m].eR;
    const A = [vtx(V.x, t1, e, V.eR)], B = [vtx(V.x, t1, V.eL, e)];
    for (let i = (j + 1) % k; ; i = (i + 1) % k) { A.push(moved[i]); if (i === m) break; }
    for (let i = (m + 1) % k; i !== j; i = (i + 1) % k) B.push(moved[i]);
    lavs.push(A, B);
  }
  return { strips, tmax };
}

/**
 * Faces of a skeleton's strips lifted to 3D: strips grouped by key(strip) (an edge, or an edge and a station band),
 * merged into one outline per group (shared sides cancel). H(t) = height at time t. -> [{key, e, pts:[[x,y,z],..]}]
 */
export function liftFaces(strips, H, key = (s) => String(s.e)) {
  const groups = new Map();
  for (const s of strips) {
    const P3 = [[s.pts[0], s.t0], [s.pts[1], s.t0], [s.pts[2], s.t1], [s.pts[3], s.t1]].map(([p, t]) => [p[0], H(t), p[1]]);
    const k = key(s);
    if (!groups.has(k)) groups.set(k, { e: s.e, polys: [] });
    groups.get(k).polys.push(P3);
  }
  const K = (p) => p.map((v) => Math.round(v * 1e5)).join(',');
  const out = [];
  for (const [k, g] of groups) {
    // directed edges of every strip (repeats dropped), split where another strip's corner lies on them, opposite pairs cancel
    const pts = new Map(), edges = [];
    for (const P of g.polys) {
      const Q = P.filter((p, i) => K(p) !== K(P[(i + P.length - 1) % P.length]));
      if (Q.length < 3) continue;
      for (const p of Q) pts.set(K(p), p);
      for (let i = 0; i < Q.length; i++) edges.push([Q[i], Q[(i + 1) % Q.length]]);
    }
    const all = [...pts.values()], split = [];
    for (const [a, b] of edges) {
      const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
      const on = all.map((p) => { const t = ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1] + (p[2] - a[2]) * ab[2]) / L2; const q = [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t]; return { p, t, d: Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) }; }).filter((x) => x.t > 1e-6 && x.t < 1 - 1e-6 && x.d < 1e-5).sort((x, y) => x.t - y.t);
      let prev = a;
      for (const x of on) { split.push([prev, x.p]); prev = x.p; }
      split.push([prev, b]);
    }
    const cnt = new Map();
    for (const [a, b] of split) { const f = `${K(a)}|${K(b)}`, r = `${K(b)}|${K(a)}`; if (cnt.get(r) > 0) cnt.set(r, cnt.get(r) - 1); else cnt.set(f, (cnt.get(f) ?? 0) + 1); }
    const next = new Map();
    for (const [f, c] of cnt) if (c > 0) { const [a, b] = f.split('|'); if (!next.has(a)) next.set(a, []); next.get(a).push(b); }
    // chain the boundary into loops; keep the longest
    let best = null;
    while (next.size) {
      const start = next.keys().next().value, loop = [];
      let cur = start;
      for (let guard = 0; guard < 10000; guard++) {
        loop.push(pts.get(cur));
        const L = next.get(cur);
        if (!L || !L.length) break;
        const nx = L.shift();
        if (!L.length) next.delete(cur);
        cur = nx;
        if (cur === start) break;
      }
      if (!best || loop.length > best.length) best = loop;
    }
    if (!best || best.length < 3) continue;
    // drop collinear points
    const C = best.filter((p, i) => {
      const a = best[(i + best.length - 1) % best.length], b = best[(i + 1) % best.length];
      const u = [p[0] - a[0], p[1] - a[1], p[2] - a[2]], v = [b[0] - p[0], b[1] - p[1], b[2] - p[2]];
      const c = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      return Math.hypot(...c) > 1e-7 * Math.hypot(...u) * Math.hypot(...v) + 1e-12;
    });
    if (C.length >= 3) out.push({ key: k, e: g.e, pts: C });
  }
  return out;
}
