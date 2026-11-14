// Texel coverage of a UV layout: which triangle each texel centre lies in (with its barycentric
// weights), the overlap count, and padding of maps past the chart borders (each padded texel
// copies the nearest covered one, found ring by ring).

import type { UVLayout } from "./unwrap.ts";

export interface Coverage {
  size: number;
  /** Per texel: triangle, -1 where no triangle covers its centre. */
  tri: Int32Array;
  /** Per texel: barycentric weights of corners 1 and 2 (corner 0 is 1 - b1 - b2). */
  b1: Float32Array;
  b2: Float32Array;
  /** Texels covered. */
  covered: number;
  /** Texel centres inside two or more triangles (0 for a valid layout). */
  overlaps: number;
  /** Triangles too thin to hold a texel centre: given the nearest free texel to their centre. */
  thin: number;
}

/**
 * Which triangle holds each texel centre. A texel inside two triangles counts as an overlap
 * (shared edges are not: a centre exactly on an edge goes to the first triangle).
 */
export function cover(layout: UVLayout): Coverage {
  const S = layout.size;
  const uv = layout.uv;
  const T = uv.length / 6;
  const tri = new Int32Array(S * S).fill(-1);
  const b1 = new Float32Array(S * S);
  const b2 = new Float32Array(S * S);
  let covered = 0,
    overlaps = 0,
    thin = 0;
  const eps = 1e-7;
  for (let t = 0; t < T; t++) {
    const x0 = uv[t * 6] * S,
      y0 = uv[t * 6 + 1] * S;
    const x1 = uv[t * 6 + 2] * S,
      y1 = uv[t * 6 + 3] * S;
    const x2 = uv[t * 6 + 4] * S,
      y2 = uv[t * 6 + 5] * S;
    const det = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    let hit = 0;
    if (Math.abs(det) > 1e-12) {
      const ix0 = Math.max(0, Math.floor(Math.min(x0, x1, x2) - 0.5));
      const ix1 = Math.min(S - 1, Math.ceil(Math.max(x0, x1, x2) - 0.5));
      const iy0 = Math.max(0, Math.floor(Math.min(y0, y1, y2) - 0.5));
      const iy1 = Math.min(S - 1, Math.ceil(Math.max(y0, y1, y2) - 0.5));
      for (let iy = iy0; iy <= iy1; iy++) {
        const py = iy + 0.5;
        for (let ix = ix0; ix <= ix1; ix++) {
          const px = ix + 0.5;
          const l1 = ((px - x0) * (y2 - y0) - (x2 - x0) * (py - y0)) / det;
          const l2 = ((x1 - x0) * (py - y0) - (px - x0) * (y1 - y0)) / det;
          const l0 = 1 - l1 - l2;
          if (l0 < -eps || l1 < -eps || l2 < -eps) continue;
          const i = iy * S + ix;
          hit++;
          if (tri[i] >= 0) {
            // strictly inside both: an overlap; on a shared edge: keep the first
            if (
              l0 > 1e-4 &&
              l1 > 1e-4 &&
              l2 > 1e-4 &&
              strictlyIn(uv, tri[i], px / S, py / S, S)
            )
              overlaps++;
            continue;
          }
          tri[i] = t;
          b1[i] = l1;
          b2[i] = l2;
          covered++;
        }
      }
    }
    if (!hit) {
      // a sliver: the texel at its centre, if free, so its region still shows
      const cx = (x0 + x1 + x2) / 3,
        cy = (y0 + y1 + y2) / 3;
      const ix = Math.min(S - 1, Math.max(0, Math.floor(cx)));
      const iy = Math.min(S - 1, Math.max(0, Math.floor(cy)));
      const i = iy * S + ix;
      if (tri[i] < 0) {
        tri[i] = t;
        b1[i] = 1 / 3;
        b2[i] = 1 / 3;
        covered++;
        thin++;
      }
    }
  }
  return { size: S, tri, b1, b2, covered, overlaps, thin };
}

function strictlyIn(
  uv: Float32Array,
  t: number,
  u: number,
  v: number,
  S: number,
): boolean {
  const x0 = uv[t * 6] * S,
    y0 = uv[t * 6 + 1] * S;
  const x1 = uv[t * 6 + 2] * S,
    y1 = uv[t * 6 + 3] * S;
  const x2 = uv[t * 6 + 4] * S,
    y2 = uv[t * 6 + 5] * S;
  const px = u * S,
    py = v * S;
  const det = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
  if (Math.abs(det) <= 1e-12) return false;
  const l1 = ((px - x0) * (y2 - y0) - (x2 - x0) * (py - y0)) / det;
  const l2 = ((x1 - x0) * (py - y0) - (px - x0) * (y1 - y0)) / det;
  return l1 > 1e-4 && l2 > 1e-4 && 1 - l1 - l2 > 1e-4;
}

/**
 * Padding sources: for each free texel within `rings` texels (8 around) of a filled one, the
 * filled texel it copies (the first reached, ring by ring); -1 elsewhere, itself where filled.
 * One pass over the frontier per ring, so its cost is the padded area, not rings x atlas.
 */
export function padSources(
  filled: Uint8Array,
  size: number,
  rings: number,
): Int32Array {
  const N = size * size;
  const src = new Int32Array(N).fill(-1);
  let front: number[] = [];
  for (let i = 0; i < N; i++)
    if (filled[i]) {
      src[i] = i;
      // only texels with a free neighbour start the frontier
      const x = i % size,
        y = (i / size) | 0;
      if (
        (x > 0 && !filled[i - 1]) ||
        (x < size - 1 && !filled[i + 1]) ||
        (y > 0 && !filled[i - size]) ||
        (y < size - 1 && !filled[i + size]) ||
        (x > 0 && y > 0 && !filled[i - size - 1]) ||
        (x < size - 1 && y > 0 && !filled[i - size + 1]) ||
        (x > 0 && y < size - 1 && !filled[i + size - 1]) ||
        (x < size - 1 && y < size - 1 && !filled[i + size + 1])
      )
        front.push(i);
    }
  for (let r = 0; r < rings && front.length; r++) {
    const next: number[] = [];
    for (const i of front) {
      const x = i % size,
        y = (i / size) | 0;
      const s = src[i];
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= size) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= size) continue;
          const j = yy * size + xx;
          if (src[j] >= 0) continue;
          src[j] = s;
          next.push(j);
        }
      }
    }
    front = next;
  }
  return src;
}

/** Copies each padded texel's values from its source (`padSources`). Returns the filled mask. */
export function padFrom(
  data: Float32Array | Int32Array,
  channels: number,
  src: Int32Array,
): Uint8Array {
  const N = src.length;
  const have = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const s = src[i];
    if (s < 0) continue;
    have[i] = 1;
    if (s === i) continue;
    for (let c = 0; c < channels; c++)
      data[i * channels + c] = data[s * channels + c];
  }
  return have;
}
