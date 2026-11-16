// H7 proof painter (development time): the first-person frame as the player sees it. Perspective at
// the weapon's field of view, view space (camera at the origin looking +Z, the frame's right -X),
// near plane clipping, the painted skin sampled per pixel (perspective correct), flat facet light,
// a mid grey-green background with a horizon line.
import sharp from "sharp";
import type { V3 } from "../../../../../src/core3d/rig/math.ts";

export interface Img {
  w: number;
  h: number;
  img: Uint8Array;
}

export interface Paint {
  /** Per triangle: a flat colour (0..1), or UVs (6 per triangle) into the texture. */
  colour: (t: number) => V3 | null;
  uv?: (t: number) => number[] | null;
  tex?: { size: number; rgba: Uint8ClampedArray };
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: V3): V3 => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** sRGB byte to linear and back (lighting in linear). */
const toLin = (c: number) => Math.pow(c / 255, 2.2);
const toS = (c: number) => Math.round(255 * Math.pow(Math.max(0, Math.min(1, c)), 1 / 2.2));

export function background(w: number, h: number): Img {
  const img = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      const sky = y < h / 2;
      img[i] = sky ? 128 : 112;
      img[i + 1] = sky ? 138 : 122;
      img[i + 2] = sky ? 126 : 104;
    }
  const yh = Math.round(h / 2);
  for (let x = 0; x < w; x++)
    for (const dy of [-1, 0]) {
      const i = ((yh + dy) * w + x) * 3;
      img[i] = 70;
      img[i + 1] = 78;
      img[i + 2] = 66;
    }
  return { w, h, img };
}

/** Draws triangles (view space) over an image, z-buffered. */
export function draw(
  base: Img,
  P: ArrayLike<number>,
  T: ArrayLike<number>,
  fovDeg: number,
  paint: Paint,
  near = 0.01,
): Img {
  const { w, h } = base;
  const img = Uint8Array.from(base.img);
  const zb = new Float64Array(w * h);
  const focal = h / 2 / Math.tan((fovDeg * Math.PI) / 360);
  // light toward the upper left, from behind the camera (view space: +X is the frame's left)
  const L = norm([0.45, 0.65, -0.62]);
  const vtx = (i: number): V3 => [P[3 * i], P[3 * i + 1], P[3 * i + 2]];
  for (let t = 0; t < T.length / 3; t++) {
    const A = vtx(T[3 * t]),
      B = vtx(T[3 * t + 1]),
      C = vtx(T[3 * t + 2]);
    const n = norm(cross(sub(B, A), sub(C, A)));
    if (dot(n, A) >= 0) continue; // back face (camera at the origin)
    const uvs = paint.uv?.(t) ?? null;
    const flat = paint.colour(t);
    // polygon with attributes [x, y, z, u, v]
    let poly: number[][] = [A, B, C].map((p, k) => [p[0], p[1], p[2], uvs ? uvs[2 * k] : 0, uvs ? uvs[2 * k + 1] : 0]);
    const out: number[][] = [];
    for (let k = 0; k < 3; k++) {
      const a = poly[k],
        b = poly[(k + 1) % 3];
      const ia = a[2] >= near,
        ib = b[2] >= near;
      if (ia) out.push(a);
      if (ia !== ib) {
        const s = (near - a[2]) / (b[2] - a[2]);
        out.push(a.map((x, q) => x + (b[q] - x) * s));
      }
    }
    if (out.length < 3) continue;
    poly = out;
    const lit = 0.3 + 0.85 * Math.max(0, dot(n, L)) + 0.12 * Math.max(0, -n[2]);
    const pr = poly.map((p) => [w / 2 - (p[0] / p[2]) * focal, h / 2 - (p[1] / p[2]) * focal, 1 / p[2], p[3] / p[2], p[4] / p[2]]);
    for (let q = 1; q + 1 < pr.length; q++) {
      const a = pr[0],
        b = pr[q],
        c = pr[q + 1];
      const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (Math.abs(area) < 1e-12) continue;
      const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0])));
      const x1 = Math.min(w - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
      const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1])));
      const y1 = Math.min(h - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const px = x + 0.5,
            py = y + 0.5;
          const w0 = ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) / area;
          const w1 = ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) / area;
          const w2 = 1 - w0 - w1;
          if (w0 < 0 || w1 < 0 || w2 < 0) continue;
          const iz = w0 * a[2] + w1 * b[2] + w2 * c[2];
          const kk = y * w + x;
          if (iz <= zb[kk]) continue;
          zb[kk] = iz;
          let col: V3;
          if (uvs && paint.tex) {
            const u = (w0 * a[3] + w1 * b[3] + w2 * c[3]) / iz;
            const v = (w0 * a[4] + w1 * b[4] + w2 * c[4]) / iz;
            const S = paint.tex.size;
            const tx = Math.max(0, Math.min(S - 1, Math.floor(u * S)));
            const ty = Math.max(0, Math.min(S - 1, Math.floor(v * S)));
            const o = (ty * S + tx) * 4;
            const T4 = paint.tex.rgba;
            col = [toLin(T4[o]), toLin(T4[o + 1]), toLin(T4[o + 2])];
          } else {
            const f = flat ?? [0.5, 0.5, 0.5];
            col = [f[0] ** 2.2, f[1] ** 2.2, f[2] ** 2.2];
          }
          img[kk * 3] = toS(col[0] * lit);
          img[kk * 3 + 1] = toS(col[1] * lit);
          img[kk * 3 + 2] = toS(col[2] * lit);
        }
    }
  }
  return { w, h, img };
}

/** A small cross at the frame's centre. */
export function centreMark(im: Img): void {
  const cx = im.w >> 1,
    cy = im.h >> 1;
  for (let d = -8; d <= 8; d++)
    for (const [x, y] of [
      [cx + d, cy],
      [cx, cy + d],
    ]) {
      const i = (y * im.w + x) * 3;
      im.img[i] = 240;
      im.img[i + 1] = 240;
      im.img[i + 2] = 240;
    }
}

export async function writeSheet(
  file: string,
  tiles: { im: Img; left: number; top: number; label?: string }[],
  W: number,
  H: number,
  title: string,
): Promise<void> {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><text x="8" y="20" font-family="Arial" font-size="17">${esc(title)}</text>`;
  for (const t of tiles)
    if (t.label)
      t.label.split("\n").forEach((line, k) => {
        svg += `<text x="${t.left + 6}" y="${t.top + t.im.h + 17 + 17 * k}" font-family="Arial" font-size="14">${esc(line)}</text>`;
      });
  svg += "</svg>";
  await sharp({ create: { width: W, height: H, channels: 3, background: { r: 255, g: 255, b: 255 } } })
    .composite([
      ...tiles.map((t) => ({ input: Buffer.from(t.im.img), left: t.left, top: t.top, raw: { width: t.im.w, height: t.im.h, channels: 3 as const } })),
      { input: Buffer.from(svg), left: 0, top: 0 },
    ])
    .png()
    .toFile(file);
}

/** Loads a PNG region as an Img, scaled to w x h. */
export async function loadTile(file: string, left: number, top: number, cw: number, ch: number, w: number, h: number): Promise<Img> {
  const buf = await sharp(file).extract({ left, top, width: cw, height: ch }).resize(w, h).removeAlpha().raw().toBuffer();
  return { w, h, img: new Uint8Array(buf) };
}
