// Exact triangle geometry for the critique: triangle-triangle crossing and distance, and piece-level
// queries on top of the BVHs (do two pieces cross, how far apart are they, how far must one move to
// clear the other). A "piece" is any {tris, bounds, bvh} record of the context (a part, or one
// mirror / array copy of it); `off` translates the second piece.
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const d2 = (a, b) => { const x = a[0] - b[0], y = a[1] - b[1], z = a[2] - b[2]; return x * x + y * y + z * z; };

/** Closest point to p on triangle abc (Ericson, Real-Time Collision Detection 5.1.5). */
export function closestOnTri(p, a, b, c) {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2_ = dot(ac, ap);
  if (d1 <= 0 && d2_ <= 0) return a;
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2_;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return lerp(a, b, d1 / (d1 - d3));
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2_ - d1 * d6;
  if (vb <= 0 && d2_ >= 0 && d6 <= 0) return lerp(a, c, d2_ / (d2_ - d6));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return lerp(b, c, (d4 - d3) / ((d4 - d3) + (d5 - d6)));
  const den = 1 / (va + vb + vc), v = vb * den, w = vc * den;
  return [a[0] + ab[0] * v + ac[0] * w, a[1] + ab[1] * v + ac[1] * w, a[2] + ab[2] * v + ac[2] * w];
}

/** Closest points of segments p1q1 and p2q2 (Ericson 5.1.9): [c1, c2]. */
export function segSeg(p1, q1, p2, q2) {
  const d1 = sub(q1, p1), d2v = sub(q2, p2), r = sub(p1, p2);
  const a = dot(d1, d1), e = dot(d2v, d2v), f = dot(d2v, r);
  let s, t;
  if (a <= 1e-18 && e <= 1e-18) return [p1, p2];
  if (a <= 1e-18) { s = 0; t = Math.min(1, Math.max(0, f / e)); } else {
    const c = dot(d1, r);
    if (e <= 1e-18) { t = 0; s = Math.min(1, Math.max(0, -c / a)); } else {
      const b = dot(d1, d2v), den = a * e - b * b;
      s = den > 1e-18 ? Math.min(1, Math.max(0, (b * f - c * e) / den)) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = Math.min(1, Math.max(0, -c / a)); } else if (t > 1) { t = 1; s = Math.min(1, Math.max(0, (b - c) / a)); }
    }
  }
  return [lerp(p1, q1, s), lerp(p2, q2, t)];
}

/**
 * Point where segment p0p1 crosses triangle abc, or null. The ends must lie on opposite sides of the
 * plane by more than eps: a segment that only touches the plane (resting faces, edges on faces) or
 * lies in it does not cross.
 */
export function segCross(p0, p1, a, b, c, eps) {
  const n = cross(sub(b, a), sub(c, a)), L = Math.hypot(n[0], n[1], n[2]);
  if (L < 1e-18) return null;
  const s0 = dot(n, sub(p0, a)) / L, s1 = dot(n, sub(p1, a)) / L;
  if (!((s0 > eps && s1 < -eps) || (s0 < -eps && s1 > eps))) return null;
  const x = lerp(p0, p1, s0 / (s0 - s1));
  // strictly inside abc: a crossing exactly on an edge of abc (coincident walls, an edge through an
  // edge) is a graze; a real crossing also passes through the inside of some triangle
  const tol = 1e-6 * L * L;
  if (dot(cross(sub(b, a), sub(x, a)), n) < tol || dot(cross(sub(c, b), sub(x, b)), n) < tol || dot(cross(sub(a, c), sub(x, c)), n) < tol) return null;
  return x;
}

/** Do triangles A and B ([p,p,p] each) cross (an edge of one passes through the other by more than eps)? -> point | null. */
export function trisCross(A, B, eps) {
  for (let k = 0; k < 3; k++) {
    const x = segCross(A[k], A[(k + 1) % 3], B[0], B[1], B[2], eps) || segCross(B[k], B[(k + 1) % 3], A[0], A[1], A[2], eps);
    if (x) return x;
  }
  return null;
}

/** Smallest distance between triangles A and B: {d2, p (on A), q (on B)}; 0 when they cross. */
export function triTriDist(A, B, eps = 1e-9) {
  const x = trisCross(A, B, eps);
  if (x) return { d2: 0, p: x, q: x };
  let best = { d2: Infinity, p: null, q: null };
  const take = (p, q) => { const v = d2(p, q); if (v < best.d2) best = { d2: v, p, q }; };
  for (const v of A) take(v, closestOnTri(v, B[0], B[1], B[2]));
  for (const v of B) take(closestOnTri(v, A[0], A[1], A[2]), v);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { const [c1, c2] = segSeg(A[i], A[(i + 1) % 3], B[j], B[(j + 1) % 3]); take(c1, c2); }
  return best;
}

/** Corners of soup triangle t, translated by off. */
export function triPts(S, t, off = null) {
  const out = [];
  for (let c = 0; c < 3; c++) {
    const v = S.T[t * 3 + c] * 3;
    out.push(off ? [S.P[v] + off[0], S.P[v + 1] + off[1], S.P[v + 2] + off[2]] : [S.P[v], S.P[v + 1], S.P[v + 2]]);
  }
  return out;
}
const triBox = (V, pad) => [[0, 1, 2].map((k) => Math.min(V[0][k], V[1][k], V[2][k]) - pad), [0, 1, 2].map((k) => Math.max(V[0][k], V[1][k], V[2][k]) + pad)];
const boxesMeet = (A, B, off, pad) => [0, 1, 2].every((k) => B.bounds.min[k] + off[k] <= A.bounds.max[k] + pad && B.bounds.max[k] + off[k] >= A.bounds.min[k] - pad);

/** Do the surfaces of pieces A and B (moved by off) cross by more than eps? -> point | null. */
export function surfacesCross(S, A, B, off = [0, 0, 0], eps = 1e-6) {
  if (!boxesMeet(A, B, off, eps)) return null;
  const mn = [0, 1, 2].map((k) => Math.max(A.bounds.min[k], B.bounds.min[k] + off[k]) - eps), mx = [0, 1, 2].map((k) => Math.min(A.bounds.max[k], B.bounds.max[k] + off[k]) + eps);
  const back = off.map((v) => -v);
  // walk B's triangles in the shared box (B's own frame), test against A's nearby triangles
  for (const tb of B.bvh.overlap(mn.map((v, k) => v + back[k]), mx.map((v, k) => v + back[k]))) {
    const VB = triPts(S, tb, off), [lo, hi] = triBox(VB, eps);
    for (const ta of A.bvh.overlap(lo, hi)) { const x = trisCross(triPts(S, ta), VB, eps); if (x) return x; }
  }
  return null;
}

/**
 * Smallest distance between pieces A and B, searched up to maxD (Infinity: all): {d, p (on A), q (on
 * B)} | null when nothing is within maxD. Exact (triangle to triangle), pruned by the BVHs: corners
 * of both pieces against the other's closest point give an upper bound first (usually the answer),
 * then only triangle pairs within that bound are compared (edge to edge cases).
 */
export function piecesDistance(S, A, B, maxD = Infinity) {
  let best = maxD === Infinity ? Infinity : maxD * maxD, hit = null;
  const near = (P, pad) => (Number.isFinite(pad) ? P.bvh.overlap([0, 1, 2].map((k) => (P === A ? B : A).bounds.min[k] - pad), [0, 1, 2].map((k) => (P === A ? B : A).bounds.max[k] + pad)) : Array.from(P.tris));
  // upper bound: corners of each piece (near the other) against the other's closest surface point
  for (const [P, Q, flip] of [[A, B, false], [B, A, true]]) {
    const ts = near(P, Math.sqrt(best)), seen = new Set(), step = Math.max(1, Math.floor(ts.length / 256));
    for (let x = 0; x < ts.length; x += step) for (let c = 0; c < 3; c++) {
      const vi = S.T[ts[x] * 3 + c];
      if (seen.has(vi)) continue;
      seen.add(vi);
      const v = [S.P[vi * 3], S.P[vi * 3 + 1], S.P[vi * 3 + 2]], q = Q.bvh.closest(v, Math.sqrt(best));
      if (q && q.d2 < best) { best = q.d2; hit = flip ? { p: q.q, q: v } : { p: v, q: q.q }; }
    }
  }
  if (best === Infinity) return null;
  if (best === 0) return { d: 0, ...hit };
  // exact: both BVHs walked together, node pairs farther apart than the bound skipped, nearer first
  const a = A.bvh, b = B.bvh, ab = a.box, bb = b.box;
  const gap2 = (na, nb) => { let d = 0; for (let k = 0; k < 3; k++) { const g = Math.max(ab[na * 6 + k] - bb[nb * 6 + 3 + k], bb[nb * 6 + k] - ab[na * 6 + 3 + k], 0); d += g * g; } return d; };
  const vol = (B6, n) => (B6[n * 6 + 3] - B6[n * 6]) + (B6[n * 6 + 4] - B6[n * 6 + 1]) + (B6[n * 6 + 5] - B6[n * 6 + 2]);
  const st = [0, 0];
  while (st.length) {
    const nb = st.pop(), na = st.pop();
    if (gap2(na, nb) >= best) continue;
    const la = a.left[na] < 0, lb = b.left[nb] < 0;
    if (la && lb) {
      for (let i = a.start[na], ie = i + a.cnt[na]; i < ie; i++) {
        const V = triPts(S, a.ord[i]);
        for (let j = b.start[nb], je = j + b.cnt[nb]; j < je; j++) {
          const r2 = triTriDist(V, triPts(S, b.ord[j]));
          if (r2.d2 < best) { best = r2.d2; hit = { p: r2.p, q: r2.q }; if (best === 0) return { d: 0, ...hit }; }
        }
      }
      continue;
    }
    // split the larger node (a leaf never splits); push the farther child first so the nearer pops first
    const splitA = !la && (lb || vol(ab, na) >= vol(bb, nb));
    const pairs = splitA ? [[a.left[na], nb], [a.start[na], nb]] : [[na, b.left[nb]], [na, b.start[nb]]];
    const d0 = gap2(...pairs[0]), d1 = gap2(...pairs[1]);
    const [far, nearer] = d0 <= d1 ? [pairs[1], pairs[0]] : [pairs[0], pairs[1]];
    st.push(far[0], far[1], nearer[0], nearer[1]);
  }
  return hit && (maxD === Infinity || best <= maxD * maxD) ? { d: Math.sqrt(best), ...hit } : null;
}

/**
 * A point of piece B (moved by off) that lies inside piece A, when their surfaces do not cross: B is
 * then wholly inside A. Corners within `skin` of A's surface are skipped (they touch, they are not
 * inside). inside(q, p) = the context's inside test.
 */
export function enclosed(S, A, B, off, inside, skin) {
  if (![0, 1, 2].every((k) => B.bounds.min[k] + off[k] >= A.bounds.min[k] - skin && B.bounds.max[k] + off[k] <= A.bounds.max[k] + skin)) return false;
  const seen = new Set();
  for (const t of B.tris) for (let c = 0; c < 3; c++) {
    const v = S.T[t * 3 + c];
    if (seen.has(v)) continue;
    seen.add(v);
    const p = [S.P[v * 3] + off[0], S.P[v * 3 + 1] + off[1], S.P[v * 3 + 2] + off[2]];
    if (A.bvh.near(p, skin)) continue;
    return inside(A, p);
  }
  return false;
}

/**
 * A surface point of piece B (moved by off: corners, edge middles, centroids of its triangles in the
 * shared box) inside piece A deeper than skin. Catches overlaps whose surfaces only meet along
 * shared planes and edges (two aligned boxes, flush tops), where no edge passes through a face.
 */
export function deepPoint(S, A, B, off, inside, skin, cap = 1500) {
  const mn = [0, 1, 2].map((k) => Math.max(A.bounds.min[k], B.bounds.min[k] + off[k])), mx = [0, 1, 2].map((k) => Math.min(A.bounds.max[k], B.bounds.max[k] + off[k]));
  if ([0, 1, 2].some((k) => mx[k] - mn[k] <= 0)) return false;
  const ts = B.bvh.overlap(mn.map((v, k) => v - off[k]), mx.map((v, k) => v - off[k]));
  const step = Math.max(1, Math.floor(ts.length / cap));
  // corners, edge middles and the centroid of each triangle (one scratch array: this is the hot loop)
  // (the same arithmetic as before: corners, a + (b - a) * 0.5 for the edge middles, the plain mean)
  const V = new Float64Array(9), p = [0, 0, 0];
  const at = (j, k) => (j < 3 ? V[j * 3 + k] : j < 6 ? V[(j - 3) * 3 + k] + (V[((j - 2) % 3) * 3 + k] - V[(j - 3) * 3 + k]) * 0.5 : (V[k] + V[3 + k] + V[6 + k]) / 3);
  for (let x = 0; x < ts.length; x += step) {
    const t = ts[x];
    for (let c = 0; c < 3; c++) { const v = S.T[t * 3 + c] * 3; V[c * 3] = S.P[v] + off[0]; V[c * 3 + 1] = S.P[v + 1] + off[1]; V[c * 3 + 2] = S.P[v + 2] + off[2]; }
    for (let j = 0; j < 7; j++) {
      let out = false;
      for (let k = 0; k < 3; k++) {
        p[k] = at(j, k);
        if (p[k] < mn[k] || p[k] > mx[k]) { out = true; break; }
      }
      if (out) continue;
      if (A.bvh.near(p, skin)) continue;
      if (inside(A, [p[0], p[1], p[2]])) return true;
    }
  }
  return false;
}

/**
 * Do pieces A and B (B moved by off) overlap in volume: surfaces crossing, a surface point of one
 * deep inside the other, or one wholly inside the other? Touching (resting faces, an edge on a face,
 * coincident walls) is not an overlap.
 */
export function piecesOverlap(S, A, B, off, inside, eps, skin, cap = 1500) {
  if (!boxesMeet(A, B, off, -eps)) return false;
  if (surfacesCross(S, A, B, off, eps)) return true;
  const back = off.map((v) => -v);
  return deepPoint(S, A, B, off, inside, skin, cap) || deepPoint(S, B, A, back, inside, skin, cap) || enclosed(S, A, B, off, inside, skin) || enclosed(S, B, A, back, inside, skin);
}

const DIRS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

/**
 * Contact normals of an overlap of piece B into piece A, and how far B must travel along each to leave
 * A. Candidate normals: the outward normals of A's triangles that B's surface crosses, and the
 * reversed normals of B's crossed triangles (clustered within 3 deg, weighted by area). For a normal
 * n the distance s is the longest way out along n (a ray to the far surface) of the points of B inside
 * A (its corners, points along its crossing edges, the crossings themselves) and of A inside B
 * (backwards). width = B's extent along n. -> [{n, s, width, w (crossed area)}] shortest s first ([] when
 * one is inside the other; when no edge crosses a face strictly but corners are inside and part of B
 * is outside, the six axes are the candidates, w 0).
 */
export function contactMoves(S, A, B, inside, eps, cap = 400) {
  const mn = [0, 1, 2].map((k) => Math.max(A.bounds.min[k], B.bounds.min[k]) - eps), mx = [0, 1, 2].map((k) => Math.min(A.bounds.max[k], B.bounds.max[k]) + eps);
  if ([0, 1, 2].some((k) => mx[k] < mn[k])) return [];
  const normals = [];
  const unitN = (V) => { const n = cross(sub(V[1], V[0]), sub(V[2], V[0])), L = Math.hypot(n[0], n[1], n[2]); return L < 1e-12 ? null : { u: n.map((v) => v / L), a: L / 2 }; };
  const add = (V, sg) => {
    const r = unitN(V);
    if (!r) return;
    const u = r.u.map((v) => sg * v);
    const c = normals.find((x) => dot(x.n, u) > 0.99863);
    if (c) c.w += r.a; else normals.push({ n: u, w: r.a });
  };
  // crossings: an edge of B through a face of A (a point of B on A's surface: it leaves A at once when
  // B moves out through that face, else it crosses A), and an edge of A through a face of B
  const xB = [], xA = [];
  const tbs = B.bvh.overlap(mn, mx), step = Math.max(1, Math.ceil(tbs.length / cap));
  for (let x = 0; x < tbs.length; x += step) {
    const VB = triPts(S, tbs[x]), [lo, hi] = triBox(VB, eps);
    for (const ta of A.bvh.overlap(lo, hi)) {
      const VA = triPts(S, ta);
      let hit = false;
      for (let k = 0; k < 3; k++) {
        const p = segCross(VB[k], VB[(k + 1) % 3], VA[0], VA[1], VA[2], eps);
        if (p) { hit = true; if (xB.length < 4 * cap) xB.push({ p, n: unitN(VA)?.u, a: VB[k], e: sub(VB[(k + 1) % 3], VB[k]) }); }
        const q = segCross(VA[k], VA[(k + 1) % 3], VB[0], VB[1], VB[2], eps);
        if (q) { hit = true; if (xA.length < 4 * cap) xA.push({ p: q, n: unitN(VB)?.u, a: VA[k], e: sub(VA[(k + 1) % 3], VA[k]) }); }
      }
      if (hit) { add(VA, 1); add(VB, -1); }
    }
  }
  // the main contact normals only (a curved face crossed facet by facet gives one per facet)
  normals.sort((a, b) => b.w - a.w);
  normals.splice(6);
  // corners of one piece inside the other (in the shared box)
  const corners = (P, Q) => {
    const out = [], seen = new Set(), ts = P.bvh.overlap(mn, mx), st = Math.max(1, Math.ceil(ts.length / cap));
    for (let x = 0; x < ts.length; x += st) for (let c = 0; c < 3; c++) {
      const v = S.T[ts[x] * 3 + c];
      if (seen.has(v)) continue;
      seen.add(v);
      const p = [S.P[v * 3], S.P[v * 3 + 1], S.P[v * 3 + 2]];
      if ([0, 1, 2].every((k) => p[k] >= mn[k] && p[k] <= mx[k]) && inside(Q, p)) out.push(p);
    }
    return out;
  };
  const bIn = corners(B, A), aIn = corners(A, B);
  if (!normals.length) {
    // no edge crosses a face strictly: edges that end on the other's face (a chamfer sunk exactly to
    // where its side walls begin) still leave corners inside. When part of B is outside A (no
    // containment), the six axes are the candidate normals
    if (!bIn.length && !aIn.length) return [];
    const ts = B.bvh.overlap(B.bounds.min, B.bounds.max), st = Math.max(1, Math.ceil(ts.length / cap));
    let outside = false;
    for (let x = 0; x < ts.length && !outside; x += st) for (let c = 0; c < 3 && !outside; c++) {
      const v = S.T[ts[x] * 3 + c], p = [S.P[v * 3], S.P[v * 3 + 1], S.P[v * 3 + 2]];
      if (!inside(A, p) && !A.bvh.near(p, eps * 10)) outside = true;
    }
    if (!outside) return [];
    for (const n of DIRS) normals.push({ n, w: 0 });
  }
  // points along each crossing edge, between its crossings: a beam through a block has no corner
  // inside it, but its edges are, and the deepest point of an edge inside a part can lie between the
  // crossings (the way out along n is concave along a segment, not largest at its ends)
  const along = (list, Q, out) => {
    const byEdge = new Map();
    for (const x of list) {
      const e = x.e, L2 = dot(e, e);
      if (L2 < 1e-18) continue;
      const k = `${x.a.map((v) => v.toFixed(6)).join(',')}|${e.map((v) => v.toFixed(6)).join(',')}`;
      const r = byEdge.get(k) || { a: x.a, e, ts: [] };
      r.ts.push(dot(sub(x.p, x.a), e) / L2);
      byEdge.set(k, r);
    }
    let n = 0;
    for (const { a, e, ts } of byEdge.values()) {
      const t = [0, ...ts.sort((u, v) => u - v), 1];
      for (let i = 0; i + 1 < t.length && n < 8 * cap; i++) for (const f of [0.02, 0.25, 0.5, 0.75, 0.98]) {
        const p = a.map((v, k) => v + e[k] * (t[i] + (t[i + 1] - t[i]) * f));
        n++;
        if ([0, 1, 2].every((k) => p[k] >= mn[k] && p[k] <= mx[k]) && inside(Q, p)) out.push(p);
      }
    }
  };
  along(xB, A, bIn); along(xA, B, aIn);
  // B's extent along a direction (its corners, sampled)
  const vs = [], seenB = new Set(), stB = Math.max(1, Math.ceil(B.tris.length / (4 * cap)));
  for (let x = 0; x < B.tris.length; x += stB) for (let c = 0; c < 3; c++) { const v = S.T[B.tris[x] * 3 + c]; if (!seenB.has(v)) { seenB.add(v); vs.push([S.P[v * 3], S.P[v * 3 + 1], S.P[v * 3 + 2]]); } }
  const out = [];
  for (const { n, w } of normals) {
    let s = 0;
    const back = n.map((v) => -v);
    for (const p of bIn) { const t = A.bvh.first(p, n); if (Number.isFinite(t)) s = Math.max(s, t); }
    for (const p of aIn) { const t = B.bvh.first(p, back); if (Number.isFinite(t)) s = Math.max(s, t); }
    // crossing points: B's on A's face must cross A unless n leaves through that face (and A's on B's)
    const nudge = Math.max(eps, 1e-7);
    for (const { p, n: f } of xB) if (f && dot(f, n) < -1e-9) { const t = A.bvh.first(p.map((v, k) => v + n[k] * nudge), n); if (Number.isFinite(t)) s = Math.max(s, t + nudge); }
    for (const { p, n: f } of xA) if (f && dot(f, back) < -1e-9) { const t = B.bvh.first(p.map((v, k) => v + back[k] * nudge), back); if (Number.isFinite(t)) s = Math.max(s, t + nudge); }
    let lo = Infinity, hi = -Infinity;
    for (const v of vs) { const d = dot(v, n); if (d < lo) lo = d; if (d > hi) hi = d; }
    out.push({ n, s, width: Math.max(0, hi - lo), w });
  }
  return out.filter((c) => c.s > 0).sort((a, b) => a.s - b.s || b.w - a.w);
}

/**
 * Axis moves of piece B that clear piece A, measured on the real triangles, for each of the six axis
 * directions: the box clearance clears for sure; a bisection down to `prec` finds the smallest clear
 * distance, then the distance snaps onto true face contact (a vertex plane of B meeting a vertex plane
 * of A along that axis) when one clears between the last overlapping and the first clear distance.
 * -> {d, s, axis, dir (the shortest), candidates: [{dir, s, contact (snapped)}] shortest first}.
 * overlapping:true skips the test at distance 0 (the caller knows they overlap); deadline (ms,
 * performance.now()) stops the bisections (the box clearance is used for what is left).
 */
export function separation(S, A, B, { inside, eps, skin, prec, dirs = DIRS, overlapping = false, deadline = Infinity, shortest = false }) {
  // shortest:true wants only the shortest distance (a depth, no move): no snapping, and a direction is
  // searched only below the best one so far
  if (shortest) {
    let best = Infinity;
    for (const u of dirs) {
      const k = u.findIndex((v) => v !== 0), sg = u[k];
      const h0 = sg > 0 ? A.bounds.max[k] - B.bounds.min[k] : B.bounds.max[k] - A.bounds.min[k];
      if (h0 <= 0) return { s: 0 };
      const clear = (s) => !piecesOverlap(S, A, B, u.map((v) => v * s), inside, eps, skin, 400);
      let hi = Math.min(h0, best), lo = 0;
      if (hi < h0 && !clear(hi)) continue;
      for (let it = 0; it < 40 && hi - lo > prec && performance.now() <= deadline; it++) { const m = (lo + hi) / 2; if (clear(m)) hi = m; else lo = m; }
      best = hi;
    }
    return { s: best };
  }
  const out = [];
  const planes = (P, k) => {
    const v = new Set();
    for (const t of P.tris) for (let c = 0; c < 3; c++) { v.add(Math.round(S.P[S.T[t * 3 + c] * 3 + k] * 1e6) / 1e6); if (v.size > 256) return [...v]; }
    return [...v];
  };
  for (const u of dirs) {
    const k = u.findIndex((v) => v !== 0), sg = u[k];
    const h0 = sg > 0 ? A.bounds.max[k] - B.bounds.min[k] : B.bounds.max[k] - A.bounds.min[k];
    const clear = (s) => !piecesOverlap(S, A, B, u.map((v) => v * s), inside, eps, skin, 400);
    if (h0 <= 0) { out.push({ dir: u, s: 0, contact: true }); continue; }
    if (!overlapping && clear(0)) { out.push({ dir: u, s: 0, contact: true }); continue; }
    let hi = h0, lo = 0;
    if (performance.now() > deadline) { out.push({ dir: u, s: hi, contact: true }); continue; }
    for (let it = 0; it < 40 && hi - lo > prec && performance.now() <= deadline; it++) { const m = (lo + hi) / 2; if (clear(m)) hi = m; else lo = m; }
    // snap: s = a - b for a vertex plane a of A and b of B (sg flips for the negative direction)
    const pa = planes(A, k), pb = planes(B, k), snaps = [];
    for (const a of pa) for (const b of pb) { const s = sg > 0 ? a - b : b - a; if (s > lo - 1e-9 && s <= hi + 2 * skin + 1e-9) snaps.push(s); }
    snaps.sort((x, y) => x - y);
    let s = hi, contact = false;
    // the bisection stops up to a skin short of true contact (a sub-skin overlap reads clear): prefer
    // the first plane contact at or past the bisection result, else any clear one below it
    const past = snaps.filter((c) => c >= hi - 1e-9), below = snaps.filter((c) => c < hi - 1e-9);
    for (const c of [...past.slice(0, 4), ...below.slice(0, 4)]) if (c >= 0 && clear(c)) { s = c; contact = true; break; }
    out.push({ dir: u, s, contact });
  }
  out.sort((x, y) => x.s - y.s);
  const r = out[0];
  return { d: r.dir.map((v) => v * r.s), s: r.s, axis: r.dir.findIndex((v) => v !== 0), dir: r.dir, candidates: out };
}

/**
 * Does some axis move of B no longer than dist clear A (the cheap question separation answers in full:
 * one overlap test per direction instead of a bisection)?
 */
export function clearsWithin(S, A, B, { inside, eps, skin, dist, dirs = DIRS }) {
  for (const u of dirs) {
    const k = u.findIndex((v) => v !== 0), sg = u[k];
    const h0 = sg > 0 ? A.bounds.max[k] - B.bounds.min[k] : B.bounds.max[k] - A.bounds.min[k];
    if (h0 <= dist) return true;
    if (!piecesOverlap(S, A, B, u.map((v) => v * dist), inside, eps, skin, 400)) return true;
  }
  return false;
}

/** Inverse of a 3x3 matrix given as rows [[a,b,c],[d,e,f],[g,h,i]] (null when singular). */
export function inv3(m) {
  const [[a, b, c], [d, e, f], [g, h, i]] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) return null;
  return [[A / det, -(b * i - c * h) / det, (b * f - c * e) / det], [B / det, (a * i - c * g) / det, -(a * f - c * d) / det], [C / det, -(a * h - b * g) / det, (a * e - b * d) / det]];
}
export const mul3 = (m, v) => [dot(m[0], v), dot(m[1], v), dot(m[2], v)];
