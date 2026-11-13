// K3 (L9): an edge-weighted inward offset that follows strongly curved outlines. Each edge moves along its own
// normal by its own distance (a profile's top / bottom / front / back insets weighted by the edge direction), in
// steps: a step runs until the first edge shrinks to nothing, that edge's two points merge (its distance is
// dropped) and the walk goes on with the shorter loop (an edge-event straight skeleton, no split events). So a
// chamfer keeps its full size along a tight curve instead of the whole station being eased back, and the points
// where the curve is tighter than the chamfer meet in a ridge. One displacement per input point; merged points
// share a position, so station rings stay index-aligned.

/** Point velocities for unit time: n_prev . v = w_prev, n_next . v = w_next (left normals: inward on a CCW loop). */
function velocities(Q, W) {
  const n = Q.length, N = [];
  for (let i = 0; i < n; i++) {
    const a = Q[i], b = Q[(i + 1) % n], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    N.push([-(b[1] - a[1]) / l, (b[0] - a[0]) / l]);
  }
  return Q.map((_, j) => {
    const i = (j + n - 1) % n, n0 = N[i], n1 = N[j], w0 = W[i], w1 = W[j];
    if (!(w0 > 0) && !(w1 > 0)) return [0, 0];
    const det = n0[0] * n1[1] - n0[1] * n1[0];
    let v;
    if (Math.abs(det) < 0.08) { const m = [n0[0] + n1[0], n0[1] + n1[1]], ml = Math.hypot(...m); v = ml < 1e-6 ? [n1[0] * w1, n1[1] * w1] : [(m[0] * Math.max(w0, w1)) / ml, (m[1] * Math.max(w0, w1)) / ml]; }
    else v = [(w0 * n1[1] - w1 * n0[1]) / det, (w1 * n0[0] - w0 * n1[0]) / det];
    const vl = Math.hypot(...v), cap = 3 * Math.max(w0, w1);
    return vl > cap ? [(v[0] * cap) / vl, (v[1] * cap) / vl] : v;
  });
}

/**
 * P: a 2D loop; w: one inward distance per edge (edge i = P[i] -> P[i+1]; inward = left of the run, so a CCW
 * outline shrinks and a CW hole grows). -> one displacement [dx, dy] per input point.
 */
export function weightedCollapse(P, w) {
  const N = P.length;
  let Q = P.map((p) => [p[0], p[1]]), W = w.slice(), groups = P.map((_, i) => [i]), left = 1;
  let span = 0;
  for (const p of P) span = Math.max(span, Math.abs(p[0]), Math.abs(p[1]));
  const tiny = 1e-9 * Math.max(1, span);
  for (let guard = 0; guard < 4 * N + 8 && left > 1e-12 && Q.length >= 3; guard++) {
    const V = velocities(Q, W), n = Q.length;
    let t = left;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const e = [Q[j][0] - Q[i][0], Q[j][1] - Q[i][1]], dv = [V[j][0] - V[i][0], V[j][1] - V[i][1]];
      const de = e[0] * dv[0] + e[1] * dv[1];
      if (de < 0) t = Math.min(t, -(e[0] * e[0] + e[1] * e[1]) / de);
    }
    t = Math.max(0, t);
    Q = Q.map((q, i) => [q[0] + V[i][0] * t, q[1] + V[i][1] * t]);
    left -= t;
    let merged = false;
    for (let i = 0; i < Q.length && Q.length > 3; ) {
      const j = (i + 1) % Q.length;
      if (Math.hypot(Q[j][0] - Q[i][0], Q[j][1] - Q[i][1]) <= tiny * 1e3) {
        // edge i (Q[i] -> Q[j]) is gone: the points merge, its distance is dropped
        Q[i] = [(Q[i][0] + Q[j][0]) / 2, (Q[i][1] + Q[j][1]) / 2];
        groups[i] = groups[i].concat(groups[j]);
        W.splice(i, 1, W[j]); W.splice(j === 0 ? 0 : j, 1);
        Q.splice(j, 1); groups.splice(j, 1);
        merged = true;
        if (j === 0) i = Math.max(0, i - 1);
      } else i++;
    }
    if (!merged && t <= 0) break;
  }
  const out = new Array(N);
  groups.forEach((g, k) => { for (const i of g) out[i] = [Q[k][0] - P[i][0], Q[k][1] - P[i][1]]; });
  return out;
}
