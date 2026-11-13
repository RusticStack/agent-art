// Edge strength of a picture: grey, light blur, gradient.
// Coordinates are continuous picture pixels: pixel i covers [i, i + 1), its centre is i + 0.5.
import type { Raster } from "../backends/picture.ts";

export type Gradient = {
  width: number;
  height: number;
  gx: Float32Array;
  gy: Float32Array;
  /**
   * Picture position of the gradient's first pixel when it covers only a window of the picture
   * (0 when absent). Every function here takes and returns picture coordinates.
   */
  x0?: number;
  y0?: number;
};

/** Grey level per pixel (Rec. 601 luma), as floats. */
export function toGrey(r: Raster): Float32Array {
  const n = r.width * r.height;
  const g = new Float32Array(n);
  const c = r.channels;
  for (let i = 0; i < n; i++) {
    if (c >= 3)
      g[i] =
        0.299 * r.data[i * c] +
        0.587 * r.data[i * c + 1] +
        0.114 * r.data[i * c + 2];
    else g[i] = r.data[i * c];
  }
  return g;
}

function blur(
  src: Float32Array,
  w: number,
  h: number,
  sigma: number,
): Float32Array {
  if (sigma <= 0) return src;
  const rad = Math.max(1, Math.ceil(sigma * 2.5));
  const k: number[] = [];
  let s = 0;
  for (let i = -rad; i <= rad; i++) {
    const v = Math.exp((-i * i) / (2 * sigma * sigma));
    k.push(v);
    s += v;
  }
  for (let i = 0; i < k.length; i++) k[i] /= s;
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let a = 0;
      for (let i = -rad; i <= rad; i++)
        a += k[i + rad] * src[y * w + Math.min(w - 1, Math.max(0, x + i))];
      tmp[y * w + x] = a;
    }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let a = 0;
      for (let i = -rad; i <= rad; i++)
        a += k[i + rad] * tmp[Math.min(h - 1, Math.max(0, y + i)) * w + x];
      out[y * w + x] = a;
    }
  return out;
}

/** Gradient of a window of a picture, placed at the window's picture position. */
export function gradientAt(
  r: Raster,
  x0: number,
  y0: number,
  sigma = 0.8,
): Gradient {
  const G = gradient(r, sigma);
  G.x0 = x0;
  G.y0 = y0;
  return G;
}

/** Gradient (central differences after a Gaussian blur of `sigma` px). */
export function gradient(r: Raster, sigma = 0.8): Gradient {
  const w = r.width;
  const h = r.height;
  const g = blur(toGrey(r), w, h, sigma);
  const gx = new Float32Array(w * h);
  const gy = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const xl = Math.max(0, x - 1);
      const xr = Math.min(w - 1, x + 1);
      const yu = Math.max(0, y - 1);
      const yd = Math.min(h - 1, y + 1);
      gx[y * w + x] = (g[y * w + xr] - g[y * w + xl]) / (xr - xl || 1);
      gy[y * w + x] = (g[yd * w + x] - g[yu * w + x]) / (yd - yu || 1);
    }
  return { width: w, height: h, gx, gy };
}

/** Bilinear gradient at a continuous picture point. */
export function gradAt(G: Gradient, x: number, y: number): [number, number] {
  const u = Math.min(G.width - 1.001, Math.max(0, x - (G.x0 ?? 0) - 0.5));
  const v = Math.min(G.height - 1.001, Math.max(0, y - (G.y0 ?? 0) - 0.5));
  const i = Math.floor(u);
  const j = Math.floor(v);
  const fu = u - i;
  const fv = v - j;
  const a = j * G.width + i;
  const b = a + G.width;
  const lerp = (f: Float32Array) =>
    (f[a] * (1 - fu) + f[a + 1] * fu) * (1 - fv) +
    (f[b] * (1 - fu) + f[b + 1] * fu) * fv;
  return [lerp(G.gx), lerp(G.gy)];
}
