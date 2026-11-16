// Masks the wear layers share (and any layer's `mask` can use): distance from named faces, exposure
// to a direction (with the model's own shadow), noise and a noise breakup, a hand-contact zone as
// a box or a sphere, a plane of any direction; and a mask drawn as a picture for a sheet. The
// combining terms (`any`, `all`, `minus`) and the older terms live in `layers.ts` (`termMask`).
// Everything is measured on each texel's surface point in metres, so a mask runs on across chart
// borders and holds its size at any texel density.

import type { Bake } from "./bake.ts";
import type { Bvh } from "./bvh.ts";
import { fbm3, noise3 } from "./effects.ts";

type V3 = [number, number, number];

export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const smooth = (a: number, b: number, v: number) => {
  if (a === b) return v < a ? 0 : 1;
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** A hash of integers to 0..1, deterministic. */
export function hash3(a: number, b: number, c: number, seed: number): number {
  let h =
    (a * 374761393 + b * 668265263 + c * 1274126177 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

export const unit = (v: number[], what: string): V3 => {
  const l = Math.hypot(v[0], v[1], v[2]);
  if (!(v.length === 3 && l > 0))
    throw new Error(`${what}: a direction [x, y, z] that is not all 0`);
  return [v[0] / l, v[1] / l, v[2] / l];
};

/**
 * Distance (m) from each texel's point to the nearest texel point of the chosen faces (0 on them),
 * up to `reach`; Infinity beyond. Measured through space, so it reaches across an edge onto the
 * faces round a bolt head.
 */
export function distanceToTexels(
  b: Bake,
  target: (i: number) => boolean,
  reach: number,
  texel: number,
): Float32Array {
  const N = b.size * b.size;
  const out = new Float32Array(N).fill(Infinity);
  const cell = Math.max(reach, texel * 2);
  // one representative point per small cell keeps the grid light
  const fine = Math.max(texel, reach / 12);
  const seen = new Set<string>();
  const pts: number[] = [];
  for (let i = 0; i < N; i++) {
    if (b.face[i] < 0 || !b.covered[i] || !target(i)) continue;
    out[i] = 0;
    const x = b.position[i * 3],
      y = b.position[i * 3 + 1],
      z = b.position[i * 3 + 2];
    const k = `${Math.floor(x / fine)},${Math.floor(y / fine)},${Math.floor(z / fine)}`;
    if (seen.has(k)) continue;
    seen.add(k);
    pts.push(x, y, z);
  }
  if (!pts.length) return out;
  const grid = new Map<string, number[]>();
  for (let p = 0; p < pts.length; p += 3) {
    const k = `${Math.floor(pts[p] / cell)},${Math.floor(pts[p + 1] / cell)},${Math.floor(pts[p + 2] / cell)}`;
    let l = grid.get(k);
    if (!l) grid.set(k, (l = []));
    l.push(p);
  }
  for (let i = 0; i < N; i++) {
    if (b.face[i] < 0 || out[i] === 0) continue;
    const x = b.position[i * 3],
      y = b.position[i * 3 + 1],
      z = b.position[i * 3 + 2];
    const ci = Math.floor(x / cell),
      cj = Math.floor(y / cell),
      ck = Math.floor(z / cell);
    let best = Infinity;
    for (let di = -1; di <= 1; di++)
      for (let dj = -1; dj <= 1; dj++)
        for (let dk = -1; dk <= 1; dk++) {
          const l = grid.get(`${ci + di},${cj + dj},${ck + dk}`);
          if (!l) continue;
          for (const p of l) {
            const d =
              (pts[p] - x) ** 2 + (pts[p + 1] - y) ** 2 + (pts[p + 2] - z) ** 2;
            if (d < best) best = d;
          }
        }
    best = Math.sqrt(best);
    if (best <= reach) out[i] = best;
  }
  return out;
}

/**
 * Exposure to a direction per texel: the cosine of the face to it (0 when turned away), and 0
 * where the model itself stands in the way (one ray), when `shadow` is on.
 */
export function exposure(
  b: Bake,
  dir: V3,
  allow: (i: number) => boolean,
  bvh: (() => Bvh) | null,
  texel: number,
): Float32Array {
  const N = b.size * b.size;
  const out = new Float32Array(N);
  const tree = bvh ? bvh() : null;
  for (let i = 0; i < N; i++) {
    if (b.face[i] < 0 || !allow(i)) continue;
    const c =
      b.normal[i * 3] * dir[0] +
      b.normal[i * 3 + 1] * dir[1] +
      b.normal[i * 3 + 2] * dir[2];
    if (c <= 0) continue;
    if (tree) {
      const e = texel * 0.75;
      const x = b.position[i * 3] + b.normal[i * 3] * e,
        y = b.position[i * 3 + 1] + b.normal[i * 3 + 1] * e,
        z = b.position[i * 3 + 2] + b.normal[i * 3 + 2] * e;
      if (tree.anyHit(x, y, z, dir[0], dir[1], dir[2], 1e3)) continue;
    }
    out[i] = c;
  }
  return out;
}

export interface NoiseSpec {
  /** Feature size, mm. */
  scale_mm: number;
  seed?: number;
  /** Noise values (about -1..1) mapped to 0 at `from` and 1 at `to` (default -0.2 and 0.4). */
  from?: number;
  to?: number;
}

/** A noise field cut into a mask (3D, so the same on every face it crosses). */
export function noiseMask(
  b: Bake,
  n: NoiseSpec,
  allow: (i: number) => boolean,
  what: string,
): Float32Array {
  if (!(n.scale_mm > 0 && n.scale_mm <= 20000))
    throw new Error(
      `${what}: noise scale_mm ${n.scale_mm} must be 0 to 20000 (20 m, for patches on large nature bodies)`,
    );
  const N = b.size * b.size;
  const out = new Float32Array(N);
  const s = n.scale_mm / 1000;
  const lo = n.from ?? -0.2,
    hi = n.to ?? 0.4;
  for (let i = 0; i < N; i++) {
    if (b.face[i] < 0 || !allow(i)) continue;
    const v = fbm3(
      b.position[i * 3] / s,
      b.position[i * 3 + 1] / s,
      b.position[i * 3 + 2] / s,
      n.seed ?? 1,
    );
    out[i] = smooth(lo, hi, v);
  }
  return out;
}

export interface BreakupSpec {
  scale_mm: number;
  /** 0..1 (default 0.5): how far the noise moves the mask's edge. */
  amount?: number;
  seed?: number;
  /** A crisp broken edge (default true); false keeps it soft. */
  sharp?: boolean;
}

/** Breaks a mask's edge up with noise: patches with a ragged border instead of a smooth fade. */
export function breakup(
  b: Bake,
  m: Float32Array,
  k: BreakupSpec,
  what: string,
): void {
  if (!(k.scale_mm > 0 && k.scale_mm <= 20000))
    throw new Error(
      `${what}: breakup scale_mm ${k.scale_mm} must be 0 to 20000`,
    );
  const a = k.amount ?? 0.5;
  if (!(a >= 0 && a <= 1))
    throw new Error(`${what}: breakup amount ${a} must be 0 to 1`);
  const s = k.scale_mm / 1000;
  const sharp = k.sharp !== false;
  for (let i = 0; i < m.length; i++) {
    if (!(m[i] > 0)) continue;
    const x = b.position[i * 3] / s,
      y = b.position[i * 3 + 1] / s,
      z = b.position[i * 3 + 2] / s;
    const n = fbm3(x, y, z, k.seed ?? 7) + 0.3 * noise3(x * 4, y * 4, z * 4, 9);
    const v = m[i] + a * n;
    m[i] = sharp ? smooth(0.42, 0.58, v) : clamp01(v) * (m[i] > 0 ? 1 : 0);
  }
}

/**
 * The mask as a picture for a sheet: dark blue (0) to yellow (1) over a dark grey where it is 0,
 * with a hatch of the grid every `grid` texels off. RGBA8 at the map size.
 */
export function maskPicture(b: Bake, m: Float32Array): Uint8ClampedArray {
  const N = b.size * b.size;
  const out = new Uint8ClampedArray(N * 4);
  const lo = [24, 34, 70],
    mid = [200, 60, 60],
    hi = [255, 236, 90];
  for (let i = 0; i < N; i++) {
    const v = clamp01(m[i] || 0);
    let c: number[];
    if (b.face[i] < 0) c = [0, 0, 0];
    else if (v <= 0) c = [52, 54, 58];
    else if (v < 0.5) c = lo.map((x, q) => x + (mid[q] - x) * (v / 0.5));
    else c = mid.map((x, q) => x + (hi[q] - x) * ((v - 0.5) / 0.5));
    out[i * 4] = c[0];
    out[i * 4 + 1] = c[1];
    out[i * 4 + 2] = c[2];
    out[i * 4 + 3] = 255;
  }
  return out;
}

/**
 * Worley (cellular) points round a texel: distance to the nearest and second nearest jittered
 * point of a 3D grid of `cell` metres, and the nearest point's hash (0..1).
 */
export function worley(
  x: number,
  y: number,
  z: number,
  cell: number,
  seed: number,
): { d1: number; d2: number; id: number } {
  const xi = Math.floor(x / cell),
    yi = Math.floor(y / cell),
    zi = Math.floor(z / cell);
  let d1 = Infinity,
    d2 = Infinity,
    id = 0;
  for (let a = -1; a <= 1; a++)
    for (let c = -1; c <= 1; c++)
      for (let e = -1; e <= 1; e++) {
        const i = xi + a,
          j = yi + c,
          k = zi + e;
        const px = (i + hash3(i, j, k, seed)) * cell,
          py = (j + hash3(i, j, k, seed + 1)) * cell,
          pz = (k + hash3(i, j, k, seed + 2)) * cell;
        const d = Math.hypot(px - x, py - y, pz - z);
        if (d < d1) {
          d2 = d1;
          d1 = d;
          id = hash3(i, j, k, seed + 3);
        } else if (d < d2) d2 = d;
      }
  return { d1, d2, id };
}
