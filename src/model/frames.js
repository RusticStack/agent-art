// Spines and frames for loft v2, ribbons and hull v2 (P1.4): a 3D centreline (polyline, centripetal
// Catmull-Rom, cubic Bezier, or Hermite through points with given tangents), evaluated by arc length,
// and rotation-minimising frames along it (double reflection, Wang et al. 2008), so a spine that
// starts straight up, loops or climbs does not flip its sections.
//
// Frame at a station: T = tangent (along the spine), N = section "up", S = N x T = section "side".
// (S, N, T) is right-handed: a straight spine along +z gives S = +x, N = +y (the hull convention).
// Section point (x, y) -> p + S x + N y.
//
// up modes: "auto" (default) = rotation-minimising, seeded with world +y at the first station that is
// not near vertical (a path that starts vertical gets the frame it will have when it levels out);
// "world" = keep N as close to world +y as the tangent allows (level roofs, ribbons, decks), falling
// back to the rotation-minimising frame where the spine runs near vertical; [x,y,z] = seed vector.
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a, fb = [0, 0, 1]) => { const l = len(a); return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : fb.slice(); };
export { add, sub, mul, dot, cross, len, norm };

const v3 = (p, name) => {
  if (!Array.isArray(p) || p.length < 3 || p.slice(0, 3).some((x) => !Number.isFinite(Number(x)))) throw new Error(`${name} must be [x,y,z] numbers (got ${JSON.stringify(p)})`);
  return [Number(p[0]), Number(p[1]), Number(p[2])];
};

/**
 * Normalise a spine spec: [[x,y,z],..] | {points, curve?:"catmull"|"linear"|"bezier", tangents?:[[x,y,z]|null,..], closed?}.
 * -> {points, curve, tangents, closed}
 */
export function spineSpec(spec, name = 'spine') {
  const o = Array.isArray(spec) ? { points: spec } : spec && typeof spec === 'object' ? spec : null;
  if (!o || !Array.isArray(o.points)) throw new Error(`${name} must be [[x,y,z], ...] (2+ points) or {points:[[x,y,z],..], curve?:"catmull"|"linear"|"bezier", tangents?, closed?}`);
  const points = o.points.map((p, i) => v3(p, `${name}[${i}]`));
  const closed = !!o.closed;
  const curve = o.curve ?? (o.tangents ? 'hermite' : 'catmull');
  if (!['catmull', 'linear', 'bezier', 'hermite'].includes(curve)) throw new Error(`${name}.curve must be catmull, linear, bezier or hermite (hermite = through the points with the given tangents) (got ${JSON.stringify(o.curve)})`);
  if (points.length < 2) throw new Error(`${name} needs 2+ points (got ${points.length})`);
  for (let i = 1; i < points.length; i++) if (len(sub(points[i], points[i - 1])) < 1e-9) throw new Error(`${name} points ${i - 1} and ${i} are the same point. Fix: remove one`);
  if (curve === 'bezier' && ((points.length - 1) % 3 || closed)) throw new Error(`${name} with curve:"bezier" needs 3n+1 points (start, control, control, end, ...) and cannot be closed`);
  let tangents = null;
  if (o.tangents !== undefined) {
    if (!Array.isArray(o.tangents) || o.tangents.length !== points.length) throw new Error(`${name}.tangents must list one [x,y,z] (or null = automatic) per point (${points.length})`);
    tangents = o.tangents.map((t, i) => (t === null || t === undefined ? null : v3(t, `${name}.tangents[${i}]`)));
  }
  return { points, curve, tangents, closed };
}

/**
 * A spine curve evaluated by arc length: {length, at(s) -> {p, T} (s = 0..1 of the arc length),
 * knots: [s of each input point], closed, straight}.
 */
export function spineCurve(spec, name = 'spine') {
  const { points: P, curve, tangents, closed } = spineSpec(spec, name);
  const n = P.length;
  const at = (i) => (closed ? P[((i % n) + n) % n] : P[Math.max(0, Math.min(n - 1, i))]);
  // spans: each a cubic Bezier (p0, c1, c2, p3); linear spans have controls on the line
  const spans = [];
  if (curve === 'bezier') for (let i = 0; i + 3 < n; i += 3) spans.push([P[i], P[i + 1], P[i + 2], P[i + 3]]);
  else {
    const m = closed ? n : n - 1;
    // centripetal Catmull-Rom handles (or the given tangents, Hermite: c = p +- t / 3)
    const tan = (i) => {
      if (tangents && tangents[((i % n) + n) % n]) return tangents[((i % n) + n) % n];
      if (!closed && (i <= 0 || i >= n - 1)) {
        // end tangent: the chord to the neighbour (natural-ish end)
        return i <= 0 ? sub(at(1), at(0)) : sub(at(n - 1), at(n - 2));
      }
      // direction: the bisector of the two chord directions (robust to uneven point spacing)
      const a = at(i - 1), b = at(i), c = at(i + 1);
      return add(norm(sub(b, a)), norm(sub(c, b)));
    };
    for (let i = 0; i < m; i++) {
      const p0 = at(i), p3 = at(i + 1);
      if (curve === 'linear') { spans.push([p0, add(p0, mul(sub(p3, p0), 1 / 3)), add(p0, mul(sub(p3, p0), 2 / 3)), p3]); continue; }
      const L = len(sub(p3, p0));
      let t0 = tan(i), t3 = tan(i + 1);
      // scale the tangents so each handle is a third of the chord (keeps spans from looping)
      const k0 = len(t0) > 1e-12 ? L / len(t0) : 0, k3 = len(t3) > 1e-12 ? L / len(t3) : 0;
      t0 = mul(t0, k0); t3 = mul(t3, k3);
      spans.push([p0, add(p0, mul(t0, 1 / 3)), sub(p3, mul(t3, 1 / 3)), p3]);
    }
  }
  const bez = (s, u) => { const v = 1 - u; return [0, 1, 2].map((c) => v * v * v * s[0][c] + 3 * v * v * u * s[1][c] + 3 * v * u * u * s[2][c] + u * u * u * s[3][c]); };
  const dbez = (s, u) => { const v = 1 - u; return [0, 1, 2].map((c) => 3 * v * v * (s[1][c] - s[0][c]) + 6 * v * u * (s[2][c] - s[1][c]) + 3 * u * u * (s[3][c] - s[2][c])); };
  // arc-length table: 48 samples per span
  const K = 48, tab = [{ si: 0, u: 0, l: 0 }];
  let acc = 0;
  for (let si = 0; si < spans.length; si++) {
    let prev = bez(spans[si], 0);
    for (let k = 1; k <= K; k++) { const u = k / K, p = bez(spans[si], u); acc += len(sub(p, prev)); prev = p; tab.push({ si, u, l: acc }); }
  }
  const total = acc;
  if (!(total > 1e-9)) throw new Error(`${name} has zero length`);
  const knots = [0];
  for (let si = 0; si < spans.length; si++) knots.push(tab[(si + 1) * K].l / total);
  const straight = spans.every((s) => { const d = norm(sub(s[3], s[0])); return [s[1], s[2]].every((c) => len(cross(sub(c, s[0]), d)) < 1e-9 * (1 + len(sub(s[3], s[0])))); }) && spans.every((s, i) => i === 0 || dot(norm(sub(s[3], s[0])), norm(sub(spans[i - 1][3], spans[i - 1][0]))) > 1 - 1e-12);
  const atS = (s) => {
    const target = Math.max(0, Math.min(1, s)) * total;
    let lo = 0, hi = tab.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (tab[mid].l < target) lo = mid; else hi = mid; }
    const A = tab[lo], B = tab[hi];
    const f = B.l - A.l > 1e-12 ? (target - A.l) / (B.l - A.l) : 0;
    const si = B.si, u = A.si === B.si ? A.u + (B.u - A.u) * f : B.u * f;
    const sp = spans[si];
    let T = dbez(sp, u);
    if (len(T) < 1e-9) T = sub(sp[3], sp[0]);
    return { p: bez(sp, u), T: norm(T) };
  };
  return { length: total, at: atS, knots, closed, straight, points: P, curve };
}

/** Rotate v about unit axis k by angle a (rad), Rodrigues. */
export function rot(v, k, a) {
  const c = Math.cos(a), s = Math.sin(a);
  return add(add(mul(v, c), mul(cross(k, v), s)), mul(k, dot(k, v) * (1 - c)));
}
const Y = [0, 1, 0];
/** Double-reflection step: frame normal r at (p0, t0) carried to (p1, t1). */
function reflect(r, p0, t0, p1, t1) {
  const v1 = sub(p1, p0), c1 = dot(v1, v1);
  if (c1 < 1e-18) return norm(sub(r, mul(t1, dot(r, t1))), r);
  const rL = sub(r, mul(v1, (2 / c1) * dot(v1, r))), tL = sub(t0, mul(v1, (2 / c1) * dot(v1, t0)));
  const v2 = sub(t1, tL), c2 = dot(v2, v2);
  const out = c2 < 1e-18 ? rL : sub(rL, mul(v2, (2 / c2) * dot(v2, rL)));
  return norm(sub(out, mul(t1, dot(out, t1))), r);
}
/** Any unit vector perpendicular to t, preferring world up, then -z (a vertical spine). */
function perp(t, pref) {
  for (const c of [pref, Y, [0, 0, -1], [1, 0, 0]]) { if (!c) continue; const q = sub(c, mul(t, dot(c, t))); if (len(q) > 1e-6) return norm(q); }
  return [1, 0, 0];
}

/**
 * Frames at samples [{p, T}] -> [{p, T, N, S}]. o: {up:"auto"|"world"|[x,y,z], closed, roll?: (i) -> rad}.
 * Closed spines spread the seam mismatch evenly as roll so the last frame meets the first.
 */
export function rmFrames(samples, o = {}) {
  const n = samples.length, up = o.up ?? 'auto';
  if (!n) return [];
  if (up !== 'auto' && up !== 'world' && !Array.isArray(up)) throw new Error(`up must be "auto", "world" or [x,y,z] (got ${JSON.stringify(up)})`);
  const N = new Array(n);
  const near = (i) => Math.abs(samples[i].T[1]) > 0.97;
  let seed = 0;
  if (Array.isArray(up)) { const u = v3(up, 'up'); N[0] = len(sub(u, mul(samples[0].T, dot(u, samples[0].T)))) > 1e-6 ? perp(samples[0].T, norm(u)) : perp(samples[0].T); }
  else {
    // seed where the spine is not near vertical (world up there), carried back to the start
    seed = samples.findIndex((_, i) => !near(i));
    if (seed < 0) { seed = 0; N[0] = perp(samples[0].T, [0, 0, -1]); }
    else {
      N[seed] = perp(samples[seed].T, Y);
      for (let i = seed - 1; i >= 0; i--) N[i] = reflect(N[i + 1], samples[i + 1].p, samples[i + 1].T, samples[i].p, samples[i].T);
    }
  }
  const start = Array.isArray(up) ? 1 : seed + 1;
  for (let i = start; i < n; i++) {
    let r = reflect(N[i - 1], samples[i - 1].p, samples[i - 1].T, samples[i].p, samples[i].T);
    if (up === 'world') {
      const T = samples[i].T, w = sub(Y, mul(T, dot(Y, T))), wl = len(w);
      // full world-up where the spine is level enough, rotation-minimising near vertical; the sign
      // that agrees with the carried frame keeps the section from flipping through a loop
      const k = Math.max(0, Math.min(1, (wl - 0.2) / 0.3));
      if (k > 0) { let wn = mul(w, 1 / wl); if (dot(wn, r) < 0) wn = mul(wn, -1); r = norm(sub(add(mul(r, 1 - k), mul(wn, k)), mul(T, dot(add(mul(r, 1 - k), mul(wn, k)), T))), r); }
    }
    N[i] = r;
  }
  // closed: the seam mismatch, spread as roll
  let seam = 0;
  if (o.closed && n > 2) {
    const r = reflect(N[n - 1], samples[n - 1].p, samples[n - 1].T, samples[0].p, samples[0].T);
    seam = Math.atan2(dot(cross(r, N[0]), samples[0].T), dot(r, N[0]));
  }
  return samples.map((s, i) => {
    let Ni = N[i];
    const extra = (o.closed ? (seam * i) / n : 0) + (o.roll ? o.roll(i) : 0);
    if (extra) Ni = norm(rot(Ni, s.T, extra), Ni);
    return { p: s.p, T: s.T, N: Ni, S: cross(Ni, s.T) };
  });
}

/** Largest angle (deg) between neighbouring frames' N (after removing the tangent turn): a flip shows as ~180. */
export function maxFrameJump(F) {
  let worst = 0;
  for (let i = 1; i < F.length; i++) {
    const r = reflect(F[i - 1].N, F[i - 1].p, F[i - 1].T, F[i].p, F[i].T);
    worst = Math.max(worst, (Math.acos(Math.max(-1, Math.min(1, dot(r, F[i].N)))) * 180) / Math.PI);
  }
  return worst;
}
