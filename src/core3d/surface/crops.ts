// Picture crops for reading points: a region of a picture, enlarged, with a grid labelled in the
// picture's own pixels, and optional named points drawn on it. What an agent reads points from
// (outline_px, picture_px, camera pairs) without making its own pixel grid. No overlay is needed.

import { readFileSync } from "node:fs";
import { readImage } from "../../base/image.js";
import { Canvas } from "./sheet.ts";

type V2 = [number, number];

export interface CropOptions {
  /** Grid step in picture pixels (default: a round step giving lines 60 to 150 sheet pixels apart). */
  step_px?: number;
  /** Sheet pixels per picture pixel (default: the crop's long side drawn about 900 pixels). */
  zoom?: number;
  /** Points to mark, picture pixels, each with a short name. */
  points?: { name: string; at: V2 }[];
}

/**
 * A crop of a picture file (PNG, JPEG, WebP) with a grid labelled in picture pixels.
 * `box_px` is [x, y, width, height] in picture pixels; parts outside the picture are dark.
 */
export function pictureCrop(
  file: string | Uint8Array,
  box_px: [number, number, number, number],
  opts: CropOptions = {},
): { png: Uint8Array; zoom: number; step: number; text: string } {
  const img = readImage(
    typeof file === "string" ? new Uint8Array(readFileSync(file)) : file,
  );
  const [x0, y0, w, h] = box_px.map(Math.round);
  if (!(w > 0 && h > 0))
    throw new Error(
      `crop box_px [x, y, width, height] needs a width and height above 0; got [${box_px.join(", ")}]`,
    );
  const zoom = opts.zoom ?? Math.max(1, Math.min(24, 900 / Math.max(w, h)));
  const nice = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000];
  const step =
    opts.step_px ?? nice.find((s) => s * zoom >= 60) ?? nice[nice.length - 1];
  const L = 54,
    T = 30;
  const W = Math.round(w * zoom),
    H = Math.round(h * zoom);
  const c = new Canvas(W + L + 8, H + T + 8, [24, 24, 28]);
  for (let y = 0; y < H; y++) {
    const sy = y0 + Math.floor(y / zoom);
    for (let x = 0; x < W; x++) {
      const sx = x0 + Math.floor(x / zoom);
      const d = ((T + y) * c.w + L + x) * 4;
      if (sx < 0 || sy < 0 || sx >= img.width || sy >= img.height) {
        c.data.set([10, 10, 12, 255], d);
        continue;
      }
      const s = (sy * img.width + sx) * 4;
      c.data[d] = img.data[s];
      c.data[d + 1] = img.data[s + 1];
      c.data[d + 2] = img.data[s + 2];
      c.data[d + 3] = 255;
    }
  }
  // grid: lines at multiples of the step, labelled at the top and left in picture pixels
  const first = (a: number) => Math.ceil(a / step) * step;
  for (let gx = first(x0); gx <= x0 + w; gx += step) {
    const X = L + (gx - x0) * zoom;
    c.line(X, T, X, T + H, [255, 230, 60], 0.55);
    c.text(String(gx), X - 8, 8, 10, [255, 230, 60]);
  }
  for (let gy = first(y0); gy <= y0 + h; gy += step) {
    const Y = T + (gy - y0) * zoom;
    c.line(L, Y, L + W, Y, [255, 230, 60], 0.55);
    c.text(String(gy), 4, Y - 5, 10, [255, 230, 60]);
  }
  for (const p of opts.points ?? []) {
    const X = L + (p.at[0] - x0) * zoom,
      Y = T + (p.at[1] - y0) * zoom;
    for (let a = 0; a < 24; a++) {
      const t = (a / 24) * Math.PI * 2;
      c.blend(X + 5 * Math.cos(t), Y + 5 * Math.sin(t), [255, 60, 200], 1);
    }
    c.line(X - 8, Y, X + 8, Y, [255, 60, 200]);
    c.line(X, Y - 8, X, Y + 8, [255, 60, 200]);
    c.text(p.name, X + 8, Y + 6, 10, [255, 255, 255], true);
  }
  return {
    png: c.png(),
    zoom,
    step,
    text: `crop [${x0}, ${y0}] to [${x0 + w}, ${y0 + h}] px of a ${img.width} x ${img.height} picture at ${zoom.toFixed(2)} sheet px per picture px; grid every ${step} px (labels are picture pixels)`,
  };
}
