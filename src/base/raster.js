// Raster fill and stroke on any pixel target. A target is an object with set(x, y, rgba)
// (and get(x, y) -> rgba | null plus w and h for flood fill); masks, symmetry and blending
// belong to the target, so the 2D canvas passes its paint context and 3D passes a texture.
import { int } from './numeric.js';

/** @typedef {[number, number]} Pt */
/** @typedef {{ set(x: number, y: number, c: number[]): void }} Plotter */

/**
 * Bresenham line, both ends included.
 * @returns {Pt[]}
 */
export function linePoints(x0, y0, x1, y1) {
  /** @type {Pt[]} */
  const pts = [];
  let dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    pts.push([x0, y0]);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x0 += sx; }
    if (e2 <= dx) { err += dx; y0 += sy; }
  }
  return pts;
}

/**
 * Pixel path through integer points (open), each joint once; one point gives itself.
 * @param {Pt[]} pts
 * @returns {Pt[]}
 */
export function polylinePath(pts) {
  if (pts.length === 1) return [pts[0]];
  const path = [];
  for (let i = 0; i < pts.length - 1; i++) path.push(...linePoints(...pts[i], ...pts[i + 1]).slice(i ? 1 : 0));
  return path;
}

/**
 * Closed pixel outline through points (rounded to integers), as the polygon outline draws it.
 * @param {Pt[]} pts
 * @returns {Pt[]}
 */
export function closedPath(pts) {
  const ip = pts.map((p) => /** @type {Pt} */ (p.map(Math.round)));
  const path = [];
  for (let i = 0; i < ip.length; i++) path.push(...linePoints(...ip[i], ...ip[(i + 1) % ip.length]).slice(1));
  return path;
}

/**
 * Remove L-shaped corners from a 1px path (classic pixel-perfect line cleanup).
 * @param {Pt[]} path
 * @returns {Pt[]}
 */
export function pixelPerfect(path) {
  if (path.length < 3) return path;
  const out = [path[0]];
  for (let i = 1; i < path.length - 1; i++) {
    const p = out[out.length - 1], c = path[i], n = path[i + 1];
    const corner = (p[0] === c[0] || p[1] === c[1]) && (n[0] === c[0] || n[1] === c[1]) && p[0] !== n[0] && p[1] !== n[1];
    if (!corner) out.push(c);
  }
  out.push(path[path.length - 1]);
  return out;
}

/**
 * Stroke a pixel path, each pixel set once. Options: width (px), brush ('round' default | 'square'), pixel_perfect.
 * @param {Plotter} target
 * @param {Pt[]} path
 * @param {number[]} col RGBA
 * @param {{ width?: number, brush?: string, pixel_perfect?: boolean }} [a]
 */
export function strokePath(target, path, col, a = {}) {
  const width = Math.max(1, int(a.width ?? 1, 'width'));
  if (width === 1 && a.pixel_perfect) path = pixelPerfect(path);
  const round = (a.brush || 'round') === 'round' && width > 2;
  const off = Math.floor((width - 1) / 2);
  const r2 = (width / 2) ** 2;
  const seen = new Set();
  for (const [x, y] of path) {
    for (let dy = 0; dy < width; dy++) for (let dx = 0; dx < width; dx++) {
      if (round && (dx - (width - 1) / 2) ** 2 + (dy - (width - 1) / 2) ** 2 > r2) continue;
      const k = `${x + dx - off},${y + dy - off}`;
      if (seen.has(k)) continue; // avoid double-blending on 'over'
      seen.add(k);
      target.set(x + dx - off, y + dy - off, col);
    }
  }
}

/**
 * Fill a polygon by scanlines: every pixel whose centre is inside (even-odd rule).
 * @param {Plotter} target
 * @param {number[][]} points [[x, y], ...] at least 3
 * @param {number[]} col RGBA
 */
export function fillPolygon(target, points, col) {
  const pts = points.map((p) => [Number(p[0]), Number(p[1])]);
  const ys = pts.map((p) => p[1]);
  const y0 = Math.floor(Math.min(...ys)), y1 = Math.ceil(Math.max(...ys));
  for (let y = y0; y <= y1; y++) {
    const cy = y + 0.5, xs = [];
    for (let i = 0; i < pts.length; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length];
      if ((ay <= cy && by > cy) || (by <= cy && ay > cy)) xs.push(ax + ((cy - ay) / (by - ay)) * (bx - ax));
    }
    xs.sort((m, n) => m - n);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      for (let x = Math.ceil(xs[k] - 0.5); x <= Math.floor(xs[k + 1] - 0.5); x++) target.set(x, y, col);
    }
  }
}

/**
 * Flood region from (sx, sy): the connected pixels for which same(rgba) holds. Does not paint.
 * @param {{ w: number, h: number, get(x: number, y: number): number[] | null }} target
 * @param {number} sx
 * @param {number} sy
 * @param {(c: number[] | null) => boolean} same
 * @param {{ diagonal?: boolean }} [opts] diagonal: 8-connected instead of 4
 * @returns {Pt[]} matched pixels in visiting order
 */
export function floodFill(target, sx, sy, same, { diagonal = false } = {}) {
  const { w, h } = target;
  const visited = new Uint8Array(w * h);
  const stack = [[sx, sy]];
  /** @type {Pt[]} */
  const matches = [];
  while (stack.length) {
    const [x, y] = /** @type {Pt} */ (stack.pop());
    if (x < 0 || y < 0 || x >= w || y >= h) continue;
    const i = y * w + x;
    if (visited[i]) continue;
    visited[i] = 1;
    if (!same(target.get(x, y))) continue;
    matches.push([x, y]);
    stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
    if (diagonal) stack.push([x + 1, y + 1], [x - 1, y - 1], [x + 1, y - 1], [x - 1, y + 1]);
  }
  return matches;
}
