// Pixel measurements on decoded sheets.
import type { TileRect } from "../../../src/core3d/backends/renderer.ts";

export type Img = { width: number; height: number; rgba: Uint8Array };

export function hex(c: string): [number, number, number] {
  const n = parseInt(c.replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Pixels of a tile that are not the backdrop, with their bounding box. */
export function modelPixels(img: Img, t: TileRect, backdrop: string, tol = 6) {
  const [br, bg, bb] = hex(backdrop);
  let x0 = Infinity,
    x1 = -Infinity,
    y0 = Infinity,
    y1 = -Infinity,
    count = 0;
  const lum: number[] = [];
  for (let y = t.y; y < t.y + t.h; y++) {
    for (let x = t.x; x < t.x + t.w; x++) {
      const i = (y * img.width + x) * 4;
      const r = img.rgba[i],
        g = img.rgba[i + 1],
        b = img.rgba[i + 2];
      if (Math.abs(r - br) + Math.abs(g - bg) + Math.abs(b - bb) <= tol)
        continue;
      count++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      lum.push(Math.max(r, g, b));
    }
  }
  return { count, w: x1 - x0 + 1, h: y1 - y0 + 1, lum };
}

/** Histogram of distinct grey values (max channel) with at least `min` pixels. */
export function tones(lum: number[], min = 400): Map<number, number> {
  const h = new Map<number, number>();
  for (const v of lum) h.set(v, (h.get(v) ?? 0) + 1);
  return new Map(
    [...h].filter(([, n]) => n >= min).sort((a, b) => a[0] - b[0]),
  );
}

export function diffCount(
  a: Img,
  b: Img,
): { pixels: number; maxDelta: number } {
  let pixels = 0,
    maxDelta = 0;
  for (let i = 0; i < a.rgba.length; i += 4) {
    const d = Math.max(
      Math.abs(a.rgba[i] - b.rgba[i]),
      Math.abs(a.rgba[i + 1] - b.rgba[i + 1]),
      Math.abs(a.rgba[i + 2] - b.rgba[i + 2]),
    );
    if (d) pixels++;
    if (d > maxDelta) maxDelta = d;
  }
  return { pixels, maxDelta };
}
