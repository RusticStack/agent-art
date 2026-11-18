// P7.10 proof renderer (development time): flat facets lit by a key and a fill, the painted
// texture read per pixel, optional wire edges. Orthographic. Based on the P7.2 proof painter.
import type { V3, Tile, View } from "../P7.1/render.ts";

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scl = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

export interface Tex {
  size: number;
  rgba: Uint8ClampedArray;
}

export interface RenderOpts {
  wire?: boolean;
  light?: number;
  /** Per-face colour override (clay by zone), 0..1 rgb. */
  faceColour?: (face: number) => V3 | null;
  background?: V3;
  /** key (default): a hard key and a weak fill; soft: the shadow side at least 45 % of the lit side
   * (like the target pictures); raking: one light 75 degrees off the camera, the dent detector. */
  lighting?: "key" | "soft" | "raking";
}

export function renderTex(
  P: ArrayLike<number>,
  T: ArrayLike<number>,
  uv: ArrayLike<number> | null,
  tex: Tex | null,
  view: View,
  w: number,
  h: number,
  centre: V3,
  pxPerM: number,
  opts: RenderOpts = {},
): Tile {
  const f = norm(view.dir);
  const r = norm(cross(view.up, f));
  const u = cross(f, r);
  const lw = norm(add(add(scl(r, -0.5), scl(u, 0.55)), scl(f, 0.7)));
  const fw = norm(add(add(scl(r, 0.6), scl(u, 0.1)), scl(f, -0.7)));
  // raking: 75 degrees off the camera axis, from the viewer's left and a little above
  const rk = norm(add(add(scl(r, -Math.sin((75 * Math.PI) / 180)), scl(u, 0.15)), scl(f, Math.cos((75 * Math.PI) / 180))));
  const img = new Uint8Array(w * h * 3);
  const bg = opts.background ?? [236, 236, 232];
  for (let i = 0; i < img.length; i += 3) ((img[i] = bg[0]), (img[i + 1] = bg[1]), (img[i + 2] = bg[2]));
  const zb = new Float64Array(w * h).fill(-Infinity);
  const fid = new Int32Array(w * h).fill(-1);
  const n = P.length / 3;
  const pr: V3[] = [];
  for (let i = 0; i < n; i++) {
    const q = sub([P[i * 3], P[i * 3 + 1], P[i * 3 + 2]], centre);
    pr.push([w / 2 + dot(q, r) * pxPerM, h / 2 - dot(q, u) * pxPerM, dot(q, f)]);
  }
  const S = tex?.size ?? 1;
  const sample = (uu: number, vv: number): V3 => {
    if (!tex) return [0.84, 0.68, 0.58];
    const x = uu * S - 0.5,
      y = vv * S - 0.5;
    const x0 = Math.max(0, Math.min(S - 1, Math.floor(x))),
      y0 = Math.max(0, Math.min(S - 1, Math.floor(y)));
    const x1 = Math.min(S - 1, x0 + 1),
      y1 = Math.min(S - 1, y0 + 1);
    const fx = Math.max(0, Math.min(1, x - x0)),
      fy = Math.max(0, Math.min(1, y - y0));
    const g = (xx: number, yy: number, c: number) => tex.rgba[(yy * S + xx) * 4 + c] / 255;
    return [0, 1, 2].map(
      (c) => g(x0, y0, c) * (1 - fx) * (1 - fy) + g(x1, y0, c) * fx * (1 - fy) + g(x0, y1, c) * (1 - fx) * fy + g(x1, y1, c) * fx * fy,
    ) as V3;
  };
  const lk = opts.light ?? 1;
  for (let t = 0; t < T.length; t += 3) {
    const ia = T[t],
      ib = T[t + 1],
      ic = T[t + 2];
    const A: V3 = [P[ia * 3], P[ia * 3 + 1], P[ia * 3 + 2]];
    const nn = norm(cross(sub([P[ib * 3], P[ib * 3 + 1], P[ib * 3 + 2]], A), sub([P[ic * 3], P[ic * 3 + 1], P[ic * 3 + 2]], A)));
    if (dot(nn, f) <= 0) continue;
    const k = Math.max(0, dot(nn, lw));
    const fl = Math.max(0, dot(nn, fw));
    const mode = opts.lighting ?? "key";
    const s =
      mode === "soft"
        ? Math.min(1.1, (0.5 + 0.5 * k + 0.12 * fl) * lk)
        : mode === "raking"
          ? Math.min(1.15, (0.12 + 1.0 * Math.max(0, dot(nn, rk))) * lk)
          : Math.min(1.15, (0.32 + 0.75 * k + 0.15 * fl) * lk);
    const a = pr[ia],
      b = pr[ib],
      c = pr[ic];
    const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0])));
    const x1 = Math.min(w - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
    const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1])));
    const y1 = Math.min(h - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(area) < 1e-12) continue;
    const tt = t / 3;
    const fc = opts.faceColour?.(tt) ?? null;
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5,
          py = y + 0.5;
        const w0 = ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) / area;
        const w1 = ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const z = w0 * a[2] + w1 * b[2] + w2 * c[2];
        const kk = y * w + x;
        if (z <= zb[kk]) continue;
        zb[kk] = z;
        fid[kk] = tt;
        let col: V3;
        if (fc) col = fc;
        else if (uv && tex) {
          const uu = w0 * uv[tt * 6] + w1 * uv[tt * 6 + 2] + w2 * uv[tt * 6 + 4];
          const vv = w0 * uv[tt * 6 + 1] + w1 * uv[tt * 6 + 3] + w2 * uv[tt * 6 + 5];
          col = sample(uu, vv);
        } else col = [0.8, 0.78, 0.74];
        for (let ch = 0; ch < 3; ch++) img[kk * 3 + ch] = Math.round(255 * Math.min(1, col[ch] * s));
      }
  }
  if (opts.wire)
    for (let y = 0; y < h - 1; y++)
      for (let x = 0; x < w - 1; x++) {
        const k = y * w + x;
        if (fid[k] < 0) continue;
        if ((fid[k + 1] >= 0 && fid[k + 1] !== fid[k]) || (fid[k + w] >= 0 && fid[k + w] !== fid[k]))
          for (let ch = 0; ch < 3; ch++) img[k * 3 + ch] = Math.round(img[k * 3 + ch] * 0.35);
      }
  return { w, h, img };
}
