// HUD runtime: panel effects shared by both renderers. Perspective tilt (a plane turned about its x / y axis and
// projected with a stated field of view), the homography of a projected quad (images and nine-slice panels under a
// tilt), nine-slice source lookup, and stroke outlines (a stroke under a tilt is filled as its projected outline, so
// line weight follows the perspective).
import { ellipse } from './util.js';

/**
 * Projection of a tilted plane. tilt: {x, y, fov} or [x, y] (degrees). y > 0 turns the right edge away from the
 * viewer, x > 0 tips the top edge away. fov (default 45) is the vertical field of view of a camera whose image is
 * the screen (height H px), looking straight at the pivot (cx, cy). Returns p -> [x, y] or null when flat.
 */
export function tiltProjection(tilt, cx, cy, H) {
  const t = Array.isArray(tilt) ? { x: tilt[0], y: tilt[1] } : tilt && typeof tilt === 'object' ? tilt : null;
  if (!t) return null;
  const ax = Math.max(-80, Math.min(80, Number(t.x) || 0)) * Math.PI / 180, ay = Math.max(-80, Math.min(80, Number(t.y) || 0)) * Math.PI / 180;
  if (!ax && !ay) return null;
  const fov = Math.max(5, Math.min(120, Number(t.fov) || 45)), d = H / 2 / Math.tan((fov * Math.PI) / 360);
  const cxr = Math.cos(ax), sxr = Math.sin(ax), cyr = Math.cos(ay), syr = Math.sin(ay);
  return ([px, py]) => {
    const x0 = px - cx, y0 = py - cy;
    const x1 = x0 * cyr, z1 = x0 * syr;
    const y2 = y0 * cxr + z1 * sxr, z2 = -y0 * sxr + z1 * cxr;
    const s = d / Math.max(d * 0.05, d + z2);
    return [cx + x1 * s, cy + y2 * s];
  };
}

/** 3x3 homography (row major, 9 numbers) mapping the unit square (0,0) (1,0) (1,1) (0,1) to quad [p0, p1, p2, p3]. */
export function homography(q) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2, sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3;
  const den = dx1 * dy2 - dx2 * dy1 || 1e-9, g = (sx * dy2 - dx2 * sy) / den, h = (dx1 * sy - sx * dy1) / den;
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1];
}
/** Inverse of a 3x3 matrix (row major). */
export function inv3(m) {
  const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, det = a * A + b * B + c * C || 1e-12;
  return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, -(a * f - c * d) / det, C / det, -(a * h - b * g) / det, (a * e - b * d) / det];
}

/**
 * Nine-slice lookup along one axis: destination px d (0..D) -> source px, for a source of length L with border
 * insets a (start) and b (end) drawn at scale k; the middle stretches, or repeats when tile is true.
 */
export function sliceCoord(d, D, L, a, b, k, tile) {
  let da = a * k, db = b * k;
  if (da + db > D) { const f = D / (da + db); da *= f; db *= f; }
  if (d < da) return da ? (d / da) * a : 0;
  if (d >= D - db) return L - b + (db ? ((d - (D - db)) / db) * b : 0);
  const mid = L - a - b, span = D - da - db;
  if (mid <= 0 || span <= 0) return a;
  if (tile) { const tw = mid * k; return a + ((((d - da) % tw) / tw) * mid); }
  return a + ((d - da) / span) * mid;
}
/** insets as [top, right, bottom, left] source px from a number or a list of 1, 2 or 4. */
export const insets4 = (v) => { const a = Array.isArray(v) ? v.map(Number) : [Number(v) || 0]; return a.length >= 4 ? a.slice(0, 4) : a.length === 2 ? [a[0], a[1], a[0], a[1]] : [a[0], a[0], a[0], a[0]]; };

/** Polygon loops of a stroked path (every loop positively oriented, so a nonzero fill is their union). */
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
  return loops.map((l) => { let s = 0; for (let i = 0; i < l.length; i++) { const p = l[i], q = l[(i + 1) % l.length]; s += p[0] * q[1] - q[0] * p[1]; } return s < 0 ? l.slice().reverse() : l; });
}
