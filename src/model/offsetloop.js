// Inward offset of a closed 2D loop that stays a valid loop when short edges would turn inside out (K1, limit A).
// A plain miter offset moves every point along its miter; when the offset is larger than a short edge can take
// (a chamfered corner, a dense curved outline, a layer inset on top of a chamfer) that edge reverses and the
// loop crosses itself, so a plate's rim bands and cap no longer meet: open edges. Here the offset runs in steps:
// each step goes as far as the first edge reaching zero length, that edge's two points merge, and the walk goes
// on with the shorter loop (an edge-event straight skeleton without split events). The result keeps one
// displacement per input point; merged points share a position, so ring-to-ring bands stay index-aligned.
// When no edge would reverse, the plain one-shot miter offset is returned unchanged (same numbers, same bytes).

/** Unit-offset miter vectors of a 2D loop (CCW: inward), miter limited to 3. */
function miters(P) {
  const N = P.length, out = [];
  for (let i = 0; i < N; i++) {
    const a = P[(i + N - 1) % N], b = P[i], c = P[(i + 1) % N];
    const e0 = [b[0] - a[0], b[1] - a[1]], e1 = [c[0] - b[0], c[1] - b[1]];
    const l0 = Math.hypot(...e0) || 1, l1 = Math.hypot(...e1) || 1;
    const n0 = [-e0[1] / l0, e0[0] / l0], n1 = [-e1[1] / l1, e1[0] / l1];
    const s = 1 + n0[0] * n1[0] + n0[1] * n1[1];
    let mx = s > 1e-6 ? (n0[0] + n1[0]) / s : n0[0], my = s > 1e-6 ? (n0[1] + n1[1]) / s : n0[1];
    const ml = Math.hypot(mx, my);
    if (ml > 3) { mx *= 3 / ml; my *= 3 / ml; }
    out.push([mx, my]);
  }
  return out;
}

/** True when moving every point of P by D (displacements) turns some edge around (or shrinks it to nothing). */
export function offsetFolds(P, D) {
  const N = P.length;
  let span = 0;
  for (const p of P) span = Math.max(span, Math.abs(p[0]), Math.abs(p[1]));
  const eps = 1e-12 * Math.max(1, span * span);
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N;
    const e = [P[j][0] - P[i][0], P[j][1] - P[i][1]];
    const f = [P[j][0] + D[j][0] - P[i][0] - D[i][0], P[j][1] + D[j][1] - P[i][1] - D[i][1]];
    const ee = e[0] * e[0] + e[1] * e[1];
    if (ee <= eps) continue; // a zero edge in the input stays one
    if (e[0] * f[0] + e[1] * f[1] <= 1e-9 * ee) return true;
  }
  return false;
}

/**
 * Offset a CCW 2D loop inward by d (or a clockwise loop outward: the same miter rule), merging points whose
 * edge shrinks to nothing on the way. plain = the one-shot miter displacements the caller already has.
 * -> one displacement [dx, dy] per input point.
 */
export function collapseOffset(P, d, plain = null) {
  const N = P.length;
  if (plain && !offsetFolds(P, plain)) return plain;
  if (!(d > 0) || N < 3) return plain ?? P.map(() => [0, 0]);
  let Q = P.map((p) => [p[0], p[1]]), groups = P.map((_, i) => [i]), left = d;
  let span = 0;
  for (const p of P) span = Math.max(span, Math.abs(p[0]), Math.abs(p[1]));
  const tiny = 1e-9 * Math.max(1, span);
  for (let guard = 0; guard < 4 * N + 8 && left > 1e-12 && Q.length >= 3; guard++) {
    const M = miters(Q), n = Q.length;
    let t = left;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const e = [Q[j][0] - Q[i][0], Q[j][1] - Q[i][1]], dm = [M[j][0] - M[i][0], M[j][1] - M[i][1]];
      const de = e[0] * dm[0] + e[1] * dm[1];
      if (de < 0) t = Math.min(t, -(e[0] * e[0] + e[1] * e[1]) / de);
    }
    t = Math.max(0, t);
    Q = Q.map((q, i) => [q[0] + M[i][0] * t, q[1] + M[i][1] * t]);
    left -= t;
    // merge every edge that reached zero length (keep at least a triangle)
    let merged = false;
    for (let i = 0; i < Q.length && Q.length > 3; ) {
      const j = (i + 1) % Q.length;
      if (Math.hypot(Q[j][0] - Q[i][0], Q[j][1] - Q[i][1]) <= tiny * 1e3) {
        const m = [(Q[i][0] + Q[j][0]) / 2, (Q[i][1] + Q[j][1]) / 2];
        Q[i] = m; groups[i] = groups[i].concat(groups[j]);
        Q.splice(j, 1); groups.splice(j, 1);
        merged = true;
        if (j === 0) i = Math.max(0, i - 1);
      } else i++;
    }
    if (!merged && t <= 0) break; // nothing moves and nothing merges: stop rather than loop
  }
  const out = new Array(N);
  groups.forEach((g, k) => { for (const i of g) out[i] = [Q[k][0] - P[i][0], Q[k][1] - P[i][1]]; });
  return out;
}
