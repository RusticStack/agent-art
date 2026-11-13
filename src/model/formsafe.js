// X8 item 6: solids that never cross themselves. A prism / wedge loop whose points are at different depths is built on
// the loop's best plane (the shift is reported) instead of a base and cap that pass through each other; a recess or
// frame on a raked face keeps its floor inside the mass (the depth is reduced and reported) instead of poking through
// the neighbouring face at the acute edge.
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = len(a); return l > 1e-15 ? mul(a, 1 / l) : [0, 0, 0]; };
const r4 = (x) => Math.round(x * 1e4) / 1e4;
const newell = (Q) => { let n = [0, 0, 0]; for (let i = 0; i < Q.length; i++) { const a = Q[i], b = Q[(i + 1) % Q.length]; n = add(n, [(a[1] - b[1]) * (a[2] + b[2]), (a[2] - b[2]) * (a[0] + b[0]), (a[0] - b[0]) * (a[1] + b[1])]); } return n; };

/**
 * A loop for a prism: flat enough for its depth -> {Q, moved:0}; else the loop projected onto its best plane along n
 * -> {Q, moved (largest shift, m), spread (m)}. Flat enough = the points spread less than a quarter of |depth| along n.
 */
export function planarLoop(Q, n, depth) {
  const c = mul(Q.reduce(add, [0, 0, 0]), 1 / Q.length), dv = Q.map((q) => dot(sub(q, c), n));
  const spread = Math.max(...dv) - Math.min(...dv);
  if (!(spread > 1e-6 && spread > 0.25 * Math.abs(depth))) return { Q, moved: 0 };
  return { Q: Q.map((q, k) => sub(q, mul(n, dv[k]))), moved: r4(Math.max(...dv.map(Math.abs))), spread: r4(spread) };
}

/** Is X inside the closed polygon set (ray parity, a fixed skew direction)? */
function inside(polys, P, X, skip) {
  const d = unit([0.5773, 0.5779, 0.5767]);
  let hits = 0;
  for (const p of polys) {
    if (p.id === skip) continue;
    const Q = p.ids.map((id) => P.get(id));
    for (let i = 1; i + 1 < Q.length; i++) {
      const A = Q[0], e1 = sub(Q[i], A), e2 = sub(Q[i + 1], A), h = cross(d, e2), det = dot(e1, h);
      if (Math.abs(det) < 1e-14) continue;
      const s = sub(X, A), u = dot(s, h) / det; if (u < 0 || u > 1) continue;
      const q = cross(s, e1), v = dot(d, q) / det; if (v < 0 || u + v > 1) continue;
      if (dot(e2, q) / det > 1e-9) hits++;
    }
  }
  return hits % 2 === 1;
}
/**
 * The recess / frame depth that keeps the recess floor inside the mass: the inset ring (the same corners inset makes)
 * moved d into the face; reduced in steps until every floor corner and edge middle is inside. -> {d, reduced?}
 */
export function safeRecessDepth(m, P, faceId, w, d, normalOf) {
  const f = m.polys.find((p) => p.id === faceId);
  if (!f) return { d };
  const Q = f.ids.map((id) => P.get(id)), n = normalOf(P, f.ids), N = Q.length;
  const inner = Q.map((b, k) => {
    const a = Q[(k + N - 1) % N], c = Q[(k + 1) % N], in1 = unit(cross(n, unit(sub(b, a)))), in2 = unit(cross(n, unit(sub(c, b)))), bis = unit(add(in1, in2)), s = Math.max(0.2, dot(bis, in1));
    return add(b, mul(bis, w / s));
  });
  // the recess goes along -n (as extrude does); when -n is not into the mass (a face wound the other way) nothing is changed
  const probe = (t) => inner.every((q, k) => { const a = add(q, mul(n, -d * t)), b = add(inner[(k + 1) % N], mul(n, -d * t)); return inside(m.polys, P, a, null) && inside(m.polys, P, mul(add(a, b), 0.5), null); });
  if (!inside(m.polys, P, add(mul(Q.reduce(add, [0, 0, 0]), 1 / N), mul(n, -Math.min(d, w) * 0.25)), null)) return { d };
  for (const t of [1, 0.8, 0.6, 0.45, 0.3, 0.2, 0.12]) if (probe(t)) return t === 1 ? { d } : { d: r4(d * t), reduced: true };
  return { d: r4(d * 0.08), reduced: true };
}
