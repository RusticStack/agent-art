// A mask from outside (a PNG, or a polygon in picture pixels) as one more source of contours.
// The mask's border becomes an edge of known strength; contours on it are found and followed with
// the same code as the picture's own edges. No model runs here.
import { readFileSync } from "node:fs";
import { readImage } from "../../base/image.js";
import { maskOf } from "../../base/vector.js";
import { gradientAt, type Gradient } from "./edges.ts";
import type { Pt } from "./contour.ts";
import type { Rect } from "../backends/picture.ts";

/** Mask coverage 0..1 over the whole picture, row major. */
export type Mask = { width: number; height: number; a: Float32Array };

/** Read a mask PNG of the picture's size: coverage is the alpha when the PNG has transparency, else the grey level. */
export function maskFromPng(file: string, width: number, height: number): Mask {
  const img = readImage(new Uint8Array(readFileSync(file)));
  if (img.width !== width || img.height !== height)
    throw new Error(
      `mask is ${img.width} x ${img.height} px, the picture is ${width} x ${height} px; give a mask of the picture's size`,
    );
  const n = width * height;
  let hasAlpha = false;
  for (let i = 0; i < n && !hasAlpha; i++)
    if (img.data[i * 4 + 3] < 255) hasAlpha = true;
  const a = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const v = hasAlpha
      ? img.data[i * 4 + 3]
      : 0.299 * img.data[i * 4] +
        0.587 * img.data[i * 4 + 1] +
        0.114 * img.data[i * 4 + 2];
    a[i] = v / 255;
  }
  return { width, height, a };
}

/** A polygon in picture pixels as a mask (anti-aliased coverage). */
export function maskFromPolygon(
  poly: Pt[],
  width: number,
  height: number,
): Mask {
  if (poly.length < 3)
    throw new Error("a mask polygon needs at least 3 points [x,y]");
  return { width, height, a: maskOf(width, height, [poly], "evenodd") };
}

/** Gradient of the mask over a window, as if the mask were a picture (inside 255, outside 0). */
export function maskGradient(m: Mask, win: Rect): Gradient {
  const data = new Uint8Array(win.w * win.h);
  for (let y = 0; y < win.h; y++)
    for (let x = 0; x < win.w; x++)
      data[y * win.w + x] = Math.round(
        255 * m.a[(win.y + y) * m.width + win.x + x],
      );
  return gradientAt(
    { width: win.w, height: win.h, channels: 1, data },
    win.x,
    win.y,
    1.0,
  );
}
