// Anti-aliased vector rasterizing: exact horizontal coverage of polygon loops over 16 sub-scanlines (nonzero or
// even-odd), strokes expanded to polygon loops (miter / bevel / round joins, butt / square / round caps), and the
// homography of a projected quad. Pure functions on plain arrays; coordinates are pixels, y down.
// The HUD runtime (src/hud/runtime/fx.js) carries its own copy of strokeLoops because it ships to games as
// standalone files; test/base/vector.test.js checks that both give the same loops.

const SS = 16;

/** @typedef {Array<[number, number]>} Loop a closed polygon, points in pixels */
/** @typedef {{x0: number, y0: number, w: number, h: number, a: Float32Array}} Coverage coverage 0..1 per pixel of a box */

/**
 * Circle / ellipse polygon, n sides.
 * @returns {Loop}
 */
export function ellipse(cx, cy, rx, ry, n = 20) {
  /** @type {Loop} */
  const out = [];
  for (let i = 0; i < n; i++) { const t = (i / n) * Math.PI * 2; out.push([cx + Math.cos(t) * rx, cy + Math.sin(t) * ry]); }
  return out;
}

/**
 * Coverage mask of polygon loops inside the pixel box [bx0, by0, bx1, by1), or null when nothing is inside.
 * @param {Loop[]} loops
 * @param {'nonzero'|'evenodd'} rule
 * @param {[number, number, number, number]} bounds
 * @returns {Coverage | null}
 */
export function coverage(loops, rule, bounds) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const l of loops) for (const [x, y] of l) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  if (!(minX <= maxX)) return null;
  const x0 = Math.max(bounds[0], Math.floor(minX)), y0 = Math.max(bounds[1], Math.floor(minY)), x1 = Math.min(bounds[2], Math.ceil(maxX)), y1 = Math.min(bounds[3], Math.ceil(maxY));
  if (x1 <= x0 || y1 <= y0) return null;
  const w = x1 - x0, h = y1 - y0, a = new Float32Array(w * h);
  const edges = [];
  for (const l of loops) for (let i = 0; i < l.length; i++) {
    const p = l[i], q = l[(i + 1) % l.length];
    if (p[1] === q[1]) continue;
    const up = p[1] < q[1], A = up ? p : q, B = up ? q : p;
    if (B[1] <= y0 || A[1] >= y1) continue;
    edges.push({ y0: A[1], y1: B[1], x0: A[0], k: (B[0] - A[0]) / (B[1] - A[1]), d: up ? 1 : -1 });
  }
  edges.sort((p, q) => p.y0 - q.y0);
  const cov = new Float32Array(w + 2), delta = new Float32Array(w + 2), wt = 1 / SS, evenodd = rule === 'evenodd';
  let ei = 0, active = [];
  const xs = [];
  for (let y = 0; y < h; y++) {
    cov.fill(0); delta.fill(0);
    let any = false;
    for (let s = 0; s < SS; s++) {
      const sy = y0 + y + (s + 0.5) * wt;
      while (ei < edges.length && edges[ei].y0 <= sy) active.push(edges[ei++]);
      if (active.length) { let j = 0; for (let i = 0; i < active.length; i++) if (active[i].y1 > sy) active[j++] = active[i]; active.length = j; }
      if (!active.length) continue;
      xs.length = 0;
      for (const e of active) xs.push([e.x0 + (sy - e.y0) * e.k, e.d]);
      xs.sort((p, q) => p[0] - q[0]);
      let wind = 0;
      for (let i = 0; i + 1 < xs.length; i++) {
        wind = evenodd ? (wind ? 0 : 1) : wind + xs[i][1];
        if (!wind) continue;
        const xa = Math.max(xs[i][0] - x0, 0), xb = Math.min(xs[i + 1][0] - x0, w);
        if (xb <= xa) continue;
        any = true;
        const ia = Math.floor(xa), ib = Math.floor(xb);
        if (ia === ib) cov[ia] += (xb - xa) * wt;
        else { cov[ia] += (ia + 1 - xa) * wt; cov[ib] += (xb - ib) * wt; delta[ia + 1] += wt; delta[ib] -= wt; }
      }
    }
    if (!any) continue;
    let run = 0;
    for (let i = 0; i < w; i++) { run += delta[i]; const v = cov[i] + run; a[y * w + i] = v > 1 ? 1 : v < 0 ? 0 : v; }
  }
  return { x0, y0, w, h, a };
}

/**
 * Full-frame W x H mask (Float32Array 0..1) of polygon loops.
 * @param {number} W
 * @param {number} H
 * @param {Loop[]} loops
 * @param {'nonzero'|'evenodd'} [rule]
 */
export function maskOf(W, H, loops, rule = 'evenodd') {
  const m = new Float32Array(W * H);
  if (!loops.length) return m;
  const c = coverage(loops, rule, [0, 0, W, H]);
  if (!c) return m;
  for (let y = 0; y < c.h; y++) m.set(c.a.subarray(y * c.w, (y + 1) * c.w), (c.y0 + y) * W + c.x0);
  return m;
}

/**
 * Polygon loops of a stroked path, every loop positively oriented so a nonzero fill is their union.
 * @param {{pts: Array<[number, number]>, closed?: boolean}} path
 * @param {number} w stroke width, px
 * @param {'miter'|'bevel'|'round'} [join]
 * @param {'butt'|'square'|'round'} [cap]
 * @returns {Loop[]}
 */
export function strokeLoops(path, w, join = 'miter', cap = 'butt') {
  const hw = w / 2, src = [];
  for (const p of path.pts) { const q = src[src.length - 1]; if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6) src.push(p); }
  let closed = path.closed;
  if (closed && src.length > 2 && Math.hypot(src[0][0] - src[src.length - 1][0], src[0][1] - src[src.length - 1][1]) < 1e-6) src.pop();
  if (src.length < 2) return [];
  if (src.length < 3) closed = false;
  const n = src.length, segs = closed ? n : n - 1, loops = [];
  const dir = [];
  for (let i = 0; i < segs; i++) { const a = src[i], b = src[(i + 1) % n], l = Math.hypot(b[0] - a[0], b[1] - a[1]); dir.push([(b[0] - a[0]) / l, (b[1] - a[1]) / l]); }
  for (let i = 0; i < segs; i++) {
    let a = src[i], b = src[(i + 1) % n];
    const [dx, dy] = dir[i], nx = -dy * hw, ny = dx * hw;
    if (!closed && cap === 'square') { if (i === 0) a = [a[0] - dx * hw, a[1] - dy * hw]; if (i === segs - 1) b = [b[0] + dx * hw, b[1] + dy * hw]; }
    loops.push([[a[0] + nx, a[1] + ny], [b[0] + nx, b[1] + ny], [b[0] - nx, b[1] - ny], [a[0] - nx, a[1] - ny]]);
  }
  const joinAt = (v, d0, d1) => {
    const cr = d0[0] * d1[1] - d0[1] * d1[0], dt = d0[0] * d1[0] + d0[1] * d1[1];
    if (Math.abs(cr) < 1e-7 && dt > 0) return;
    if (join === 'round') { loops.push(ellipse(v[0], v[1], hw, hw, hw > 6 ? 24 : 12)); return; }
    const s = cr > 0 ? -1 : 1, n0 = [-d0[1], d0[0]], n1 = [-d1[1], d1[0]];
    const p0 = [v[0] + s * n0[0] * hw, v[1] + s * n0[1] * hw], p1 = [v[0] + s * n1[0] * hw, v[1] + s * n1[1] * hw];
    const nd = n0[0] * n1[0] + n0[1] * n1[1], ratio = Math.sqrt(2 / (1 + nd));
    if (join === 'miter' && ratio <= 4 && 1 + nd > 1e-6) { const k = hw / (1 + nd); loops.push([v, p0, [v[0] + s * (n0[0] + n1[0]) * k, v[1] + s * (n0[1] + n1[1]) * k], p1]); } else loops.push([v, p0, p1]);
  };
  for (let i = 1; i < segs; i++) joinAt(src[i], dir[i - 1], dir[i]);
  if (closed) joinAt(src[0], dir[segs - 1], dir[0]);
  if (!closed && cap === 'round') { loops.push(ellipse(src[0][0], src[0][1], hw, hw, 14)); loops.push(ellipse(src[n - 1][0], src[n - 1][1], hw, hw, 14)); }
  return /** @type {Loop[]} */ (loops.map((l) => { let s = 0; for (let i = 0; i < l.length; i++) { const p = l[i], q = l[(i + 1) % l.length]; s += p[0] * q[1] - q[0] * p[1]; } return s < 0 ? l.slice().reverse() : l; }));
}

/**
 * Stroke mask of a polyline: width px, round joins and caps.
 * @param {number} W
 * @param {number} H
 * @param {Array<[number, number]>} pts
 * @param {number} w
 * @param {boolean} [closed]
 */
export function lineMask(W, H, pts, w, closed = false) {
  if (pts.length < 2 || w <= 0) return new Float32Array(W * H);
  return maskOf(W, H, strokeLoops({ pts, closed }, Math.max(0.3, w), 'round', 'round'), 'nonzero');
}

/**
 * 3x3 homography (row major) mapping the unit square (0,0) (1,0) (1,1) (0,1) to the quad [p0, p1, p2, p3].
 * @param {Array<[number, number]>} q
 */
export function homography(q) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2, sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3;
  const den = dx1 * dy2 - dx2 * dy1 || 1e-9, g = (sx * dy2 - dx2 * sy) / den, h = (dx1 * sy - sx * dy1) / den;
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1];
}
/**
 * Inverse of a 3x3 matrix (row major).
 * @param {number[]} m
 */
export function inv3(m) {
  const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, det = a * A + b * B + c * C || 1e-12;
  return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, -(a * f - c * d) / det, C / det, -(a * h - b * g) / det, (a * e - b * d) / det];
}
