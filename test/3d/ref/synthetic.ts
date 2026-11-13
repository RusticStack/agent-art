// Generated test pictures with known edges (no outside pictures).
import type { Raster } from "../../../src/core3d/backends/picture.ts";
import type { Pt } from "../../../src/core3d/ref/contour.ts";

export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Signed distance to a rounded rectangle (negative inside). */
export function sdRoundRect(
  p: Pt,
  c: Pt,
  hx: number,
  hy: number,
  r: number,
): number {
  const qx = Math.abs(p[0] - c[0]) - (hx - r);
  const qy = Math.abs(p[1] - c[1]) - (hy - r);
  return (
    Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) +
    Math.min(Math.max(qx, qy), 0) -
    r
  );
}

/** Signed distance to a convex polygon given clockwise or counter-clockwise (negative inside). */
export function sdPolygon(p: Pt, poly: Pt[]): number {
  let d = Infinity;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j];
    const b = poly[i];
    const ex = b[0] - a[0];
    const ey = b[1] - a[1];
    const t = Math.max(
      0,
      Math.min(
        1,
        ((p[0] - a[0]) * ex + (p[1] - a[1]) * ey) / (ex * ex + ey * ey),
      ),
    );
    d = Math.min(d, Math.hypot(p[0] - a[0] - t * ex, p[1] - a[1] - t * ey));
    if (
      a[1] > p[1] !== b[1] > p[1] &&
      p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]
    )
      inside = !inside;
  }
  return inside ? -d : d;
}

/** Paint a picture: shade(x, y) gives the grey level at a continuous point; 4x4 supersampling per pixel. */
export function paint(
  w: number,
  h: number,
  shade: (x: number, y: number) => number,
  noise = 0,
  seed = 1,
): Raster {
  const rand = rng(seed);
  const data = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let a = 0; a < 4; a++)
        for (let b = 0; b < 4; b++)
          s += shade(x + (a + 0.5) / 4, y + (b + 0.5) / 4);
      const v = Math.max(
        0,
        Math.min(255, Math.round(s / 16 + (rand() - 0.5) * 2 * noise)),
      );
      const i = (y * w + x) * 3;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
    }
  return { width: w, height: h, channels: 3, data };
}

/** Patterned noisy background: a 6 px checker of two greys. */
export function checker(x: number, y: number): number {
  return 55 + 28 * ((Math.floor(x / 6) + Math.floor(y / 6)) % 2);
}

export const RIM = { c: [100, 80] as Pt, hx: 70, hy: 50, r: 14, gap: 4 };

/** A rounded rectangle whose rim is three nested contours 4 px apart, on a patterned background. */
export function rimPicture(): Raster {
  const { c, hx, hy, r, gap } = RIM;
  return paint(
    200,
    160,
    (x, y) => {
      const p: Pt = [x, y];
      if (sdRoundRect(p, c, hx - 2 * gap, hy - 2 * gap, r - 2 * gap) < 0)
        return 210;
      if (sdRoundRect(p, c, hx - gap, hy - gap, r - gap) < 0)
        return 100 + 0.2 * (x - 30);
      if (sdRoundRect(p, c, hx, hy, r) < 0) return 150;
      return checker(x, y);
    },
    10,
    7,
  );
}

/** Distance to rim contour k (0 outer, 1 middle, 2 inner). */
export function rimDistance(k: number, p: Pt): number {
  const { c, hx, hy, r, gap } = RIM;
  return Math.abs(sdRoundRect(p, c, hx - k * gap, hy - k * gap, r - k * gap));
}
