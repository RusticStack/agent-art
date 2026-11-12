// T3 (B5): curved runs of a facade chain. A footprint arc (blueprint arcs {c, r, a0, a1, n} expand to short equal
// segments; hand-drawn polygons that turn evenly count too) becomes ONE chain segment: its elevation is laid along the
// arc's start tangent with u = arc length, and every part built on it carries arc_wrap (src/arch/wrap.js), so walls,
// window frames, mullions and holes bend along the true circle instead of breaking into flat panels. segments sets
// how finely the bend is cut (default one slice per 6 degrees).
const D = Math.PI / 180;

/** Circle through three points [x, z] -> {c, r} | null. */
function circle3(a, b, c) {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-12) return null;
  const s = (p) => p[0] * p[0] + p[1] * p[1];
  const x = (s(a) * (b[1] - c[1]) + s(b) * (c[1] - a[1]) + s(c) * (a[1] - b[1])) / d, z = (s(a) * (c[0] - b[0]) + s(b) * (a[0] - c[0]) + s(c) * (b[0] - a[0])) / d;
  return { c: [x, z], r: Math.hypot(a[0] - x, a[1] - z) };
}
const turnOf = (g, h) => Math.atan2(g.d[0] * h.d[1] - g.d[1] * h.d[0], g.d[0] * h.d[0] + g.d[1] * h.d[1]);

/**
 * chain (chainOf) -> a chain whose arc runs are single segments with arc:{c, from, dir, step}. Runs need 3+ segments
 * turning the same way by 1..40 degrees each, lengths within 35 %, all corners on one circle (1 % of r).
 */
export function curveChain(chain, { segments } = {}) {
  const S = chain.segs;
  if (S.length < 3) return chain;
  const out = [];
  let i = 0, shift = 0;
  while (i < S.length) {
    let j = i;
    const t0 = i + 1 < S.length ? turnOf(S[i], S[i + 1]) : 0;
    if (Math.abs(t0) > 1 * D && Math.abs(t0) < 40 * D) {
      while (j + 1 < S.length) {
        const t = turnOf(S[j], S[j + 1]), L0 = S[i].s1 - S[i].s0, L1 = S[j + 1].s1 - S[j + 1].s0;
        if (Math.sign(t) !== Math.sign(t0) || Math.abs(t - t0) > 0.35 * Math.abs(t0) + 0.5 * D || Math.abs(L1 - L0) > 0.35 * L0 || S[j].B !== S[j + 1].A && Math.hypot(S[j].B[0] - S[j + 1].A[0], S[j].B[1] - S[j + 1].A[1]) > 1e-6) break;
        j++;
      }
    }
    const run = S.slice(i, j + 1), pts = [run[0].A, ...run.map((g) => g.B)];
    const C = run.length >= 3 ? circle3(pts[0], pts[Math.floor(pts.length / 2)], pts[pts.length - 1]) : null;
    if (C && pts.every((p) => Math.abs(Math.hypot(p[0] - C.c[0], p[1] - C.c[1]) - C.r) < 0.01 * C.r)) {
      const a = pts[0], b = pts[pts.length - 1], ra = [a[0] - C.c[0], a[1] - C.c[1]], rb = [b[0] - C.c[0], b[1] - C.c[1]];
      let th = Math.atan2(ra[0] * rb[1] - ra[1] * rb[0], ra[0] * rb[0] + ra[1] * rb[1]);
      const sgn = Math.sign(t0);
      if (Math.sign(th) !== sgn) th += sgn * 2 * Math.PI;
      const len = C.r * Math.abs(th), chord = run.reduce((s, g) => s + (g.s1 - g.s0), 0);
      // the tangent at the start, turning the way the run turns
      const ru = [ra[0] / C.r, ra[1] / C.r], d = sgn > 0 ? [-ru[1], ru[0]] : [ru[1], -ru[0]];
      const s0 = run[0].s0 + shift, step = len / Math.max(1, segments ?? Math.max(run.length, Math.ceil(Math.abs(th) / (6 * D))));
      out.push({ A: a, B: b, d, n: [-d[1], d[0]], s0, s1: s0 + len, yaw: Math.atan2(-d[1], d[0]) / D, ext0: run[0].ext0, ext1: run[run.length - 1].ext1, arc: { c: C.c, from: a, dir: d, step }, merged: run.length });
      shift += len - chord;
      i = j + 1;
      continue;
    }
    out.push({ ...S[i], s0: S[i].s0 + shift, s1: S[i].s1 + shift });
    i++;
  }
  return { ...chain, segs: out, length: chain.length + shift };
}
