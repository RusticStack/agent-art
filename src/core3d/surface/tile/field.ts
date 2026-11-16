// The tile's grid: a rectangle of stated real size in metres, periodic in both directions. Every
// helper here wraps at the edges (a texel left of column 0 is column w - 1), so what is made from
// them tiles by construction. Float height in metres, colour as sRGB 0..1, roughness 0..1, alpha.

export type V2 = [number, number];

export interface TileGrid {
  /** Real size, metres (x across the picture, y down it). */
  size: V2;
  /** Texels across and down. */
  w: number;
  h: number;
  /** Metres per texel across and down. */
  tx: number;
  ty: number;
}

export interface TileField extends TileGrid {
  /** Height, metres, per texel (row-major, row 0 at the top). */
  height: Float32Array;
  /** Colour, sRGB 0..1, three per texel. */
  colour: Float32Array;
  rough: Float32Array;
  /** Coverage 0..1 (null until a layer states alpha). */
  alpha: Float32Array | null;
}

export function makeGrid(size: V2, resolution: number): TileGrid {
  const w = Math.max(4, Math.round(resolution));
  const h = Math.max(4, Math.round((resolution * size[1]) / size[0]));
  return { size, w, h, tx: size[0] / w, ty: size[1] / h };
}

export function makeField(g: TileGrid): TileField {
  const n = g.w * g.h;
  const colour = new Float32Array(n * 3).fill(0.5);
  return {
    ...g,
    height: new Float32Array(n),
    colour,
    rough: new Float32Array(n).fill(0.8),
    alpha: null,
  };
}

/** Wrap an integer index into 0..n-1. */
export const wrapi = (i: number, n: number) => ((i % n) + n) % n;
/** Wrap a coordinate into 0..p. */
export const wrapf = (x: number, p: number) => x - Math.floor(x / p) * p;
/** The shortest signed offset from a to b on a circle of length p. */
export const wrapd = (d: number, p: number) => d - Math.round(d / p) * p;

export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const smooth = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a || 1e-12));
  return t * t * (3 - 2 * t);
};
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

// ---------------------------------------------------------------- random

/** A 32-bit hash of integers, deterministic. */
export function hash(a: number, b: number, c: number, seed: number): number {
  let n =
    (Math.imul(a | 0, 374761393) +
      Math.imul(b | 0, 668265263) +
      Math.imul(c | 0, 1274126177) +
      Math.imul(seed | 0, 974634271)) |
    0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  n ^= n >>> 16;
  return n >>> 0;
}
/** 0..1 from a hash. */
export const hash01 = (a: number, b: number, c: number, seed: number) =>
  hash(a, b, c, seed) / 4294967296;

/** A seeded random stream (mulberry32). */
export function rng(seed: number): () => number {
  let s = (seed * 2654435761) >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- periodic noise

/** 256 unit gradients, evenly round the circle. */
const GRAD = (() => {
  const g = new Float64Array(512);
  for (let k = 0; k < 256; k++) {
    const a = (((k * 97) % 256) / 256) * Math.PI * 2;
    g[k * 2] = Math.cos(a);
    g[k * 2 + 1] = Math.sin(a);
  }
  return g;
})();

/**
 * Gradient noise on a lattice of `px` x `py` cells that repeats after them: (u, v) in cells,
 * about -1..1. Smooth (quintic), no grid look at one octave.
 */
export function pnoise(
  u: number,
  v: number,
  px: number,
  py: number,
  seed: number,
): number {
  const i0 = Math.floor(u),
    j0 = Math.floor(v);
  const fu = u - i0,
    fv = v - j0;
  const q = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  const a = q(fu),
    b = q(fv);
  const g = (i: number, j: number, du: number, dv: number) => {
    const k = (hash(wrapi(i, px), wrapi(j, py), 7, seed) & 255) * 2;
    return GRAD[k] * du + GRAD[k + 1] * dv;
  };
  const n00 = g(i0, j0, fu, fv),
    n10 = g(i0 + 1, j0, fu - 1, fv),
    n01 = g(i0, j0 + 1, fu, fv - 1),
    n11 = g(i0 + 1, j0 + 1, fu - 1, fv - 1);
  return 1.41 * lerp(lerp(n00, n10, a), lerp(n01, n11, a), b);
}

/**
 * A lattice frame for a pattern that must repeat on the tile: features `scale` metres across
 * (per axis after `stretch`), turned by `angle` degrees. The turn is held at the nearest lattice
 * direction (integer steps across the tile) so it repeats; `angleHeld` says the angle kept.
 */
export interface Lattice {
  /** Tile fraction (x / size) to lattice coordinates: u = a*x + b*y, v = c*x + d*y (cells). */
  a: number;
  b: number;
  c: number;
  d: number;
  /** Cells the lattice repeats after, along u and v. */
  pu: number;
  pv: number;
  /** Feature size held, metres, along and across. */
  heldAlong: number;
  heldAcross: number;
  angleHeld: number;
}

/**
 * The lattice for features `along` metres long in direction `angle` (degrees from +x toward +y,
 * i.e. down the picture) and `across` metres wide, on a tile of `size` metres.
 */
export function lattice(
  size: V2,
  along: number,
  across: number,
  angle = 0,
): Lattice {
  const th = (angle * Math.PI) / 180;
  // integer direction (m, n) in tile units: m steps of size x and n of size y
  const dirs: [number, number][] = [];
  for (let m = -6; m <= 6; m++)
    for (let n = -6; n <= 6; n++)
      if ((m || n) && gcd(Math.abs(m), Math.abs(n)) === 1) dirs.push([m, n]);
  let best: [number, number] = [1, 0],
    bestErr = Infinity;
  for (const [m, n] of dirs) {
    const ang = Math.atan2(n * size[1], m * size[0]);
    const err = Math.abs(wrapd(ang - th, Math.PI));
    const len = Math.hypot(m, n);
    const e = err + len * 1e-4 + (Math.cos(ang - th) < 0 ? 1e-3 : 0);
    if (e < bestErr) {
      bestErr = e;
      best = [m, n];
    }
  }
  const [m, n] = best;
  const angleHeld = (Math.atan2(n * size[1], m * size[0]) * 180) / Math.PI;
  // u = pu (n fx - m fy) is constant along the grain (m Sx, n Sy); v = pv (m fx + n fy) runs along
  // it. Both have integer coefficients, so a step of one tile adds whole periods: it repeats.
  const gu = Math.hypot(n / size[0], m / size[1]); // |grad u| per pu, 1/m
  const gv = Math.hypot(m / size[0], n / size[1]);
  const pu = Math.max(1, Math.round(1 / (across * gu)));
  const pv = Math.max(1, Math.round(1 / (along * gv)));
  return {
    a: pu * n,
    b: -pu * m,
    c: pv * m,
    d: pv * n,
    pu,
    pv,
    heldAlong: 1 / (pv * gv),
    heldAcross: 1 / (pu * gu),
    angleHeld,
  };
}

function gcd(a: number, b: number): number {
  while (b) [a, b] = [b, a % b];
  return a;
}

/**
 * Directional fractal noise that repeats on the tile: `oct` octaves, each doubling the cells,
 * about -1..1. (fx, fy) are tile fractions.
 */
export function lnoise(
  L: Lattice,
  fx: number,
  fy: number,
  seed: number,
  oct = 1,
  gain = 0.5,
): number {
  let s = 0,
    amp = 1,
    tot = 0,
    k = 1;
  for (let o = 0; o < oct; o++) {
    const u = (L.a * fx + L.b * fy) * k,
      v = (L.c * fx + L.d * fy) * k;
    s += amp * pnoise(u, v, L.pu * k, L.pv * k, seed + o * 101);
    tot += amp;
    amp *= gain;
    k *= 2;
  }
  return s / tot;
}

/**
 * `lnoise` over the whole tile, per texel. Smooth noise whose finest features span many texels is
 * worked out on a coarser grid (at least `per` samples a feature) and read back bilinearly with
 * wrap: the same pattern, many times faster. Fine noise is worked out per texel.
 */
export function noiseField(
  g: TileGrid,
  L: Lattice,
  seed: number,
  oct = 1,
  gain = 0.5,
  per = 6,
): Float32Array {
  const fine = Math.min(L.heldAlong, L.heldAcross) / 2 ** (oct - 1);
  const step = fine / per;
  const cw = Math.max(4, Math.ceil(g.size[0] / step)),
    ch = Math.max(4, Math.ceil(g.size[1] / step));
  const out = new Float32Array(g.w * g.h);
  if (cw * 1.5 >= g.w || ch * 1.5 >= g.h) {
    for (let y = 0; y < g.h; y++)
      for (let x = 0; x < g.w; x++)
        out[y * g.w + x] = lnoise(
          L,
          (x + 0.5) / g.w,
          (y + 0.5) / g.h,
          seed,
          oct,
          gain,
        );
    return out;
  }
  const c = new Float32Array(cw * ch);
  for (let y = 0; y < ch; y++)
    for (let x = 0; x < cw; x++)
      c[y * cw + x] = lnoise(
        L,
        (x + 0.5) / cw,
        (y + 0.5) / ch,
        seed,
        oct,
        gain,
      );
  for (let y = 0; y < g.h; y++) {
    const sy = ((y + 0.5) / g.h) * ch - 0.5;
    for (let x = 0; x < g.w; x++)
      out[y * g.w + x] = sampleWrap(
        c,
        cw,
        ch,
        ((x + 0.5) / g.w) * cw - 0.5,
        sy,
      );
  }
  return out;
}

/** The tile-scale waves (1 and 2 periods across), which the eye joins into a grid when a tile repeats. */
export const TILE_WAVES: [number, number][] = [
  [1, 0],
  [0, 1],
  [1, 1],
  [1, -1],
  [2, 0],
  [0, 2],
  [2, 1],
  [1, 2],
  [2, -1],
  [1, -2],
  [2, 2],
  [2, -2],
];

/** Take the tile-scale waves out of a field (in place): what is left is periodic with no wave of 1 or 2 across. */
export function removeTileWaves(v: Float32Array, w: number, h: number) {
  const N = 64;
  const acc = new Float64Array(N * N),
    cnt = new Float64Array(N * N);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const g = Math.floor((y * N) / h) * N + Math.floor((x * N) / w);
      acc[g] += v[y * w + x];
      cnt[g]++;
    }
  for (let i = 0; i < N * N; i++) acc[i] /= cnt[i] || 1;
  for (const [kx, ky] of TILE_WAVES) {
    let re = 0,
      im = 0;
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        const a = (2 * Math.PI * (kx * (x + 0.5) + ky * (y + 0.5))) / N;
        re += acc[y * N + x] * Math.cos(a);
        im += acc[y * N + x] * Math.sin(a);
      }
    re *= 2 / (N * N);
    im *= 2 / (N * N);
    // cos(a + b) and sin(a + b) from per-column and per-row parts
    const cxs = new Float64Array(w),
      sxs = new Float64Array(w);
    for (let x = 0; x < w; x++) {
      const a = (2 * Math.PI * kx * (x + 0.5)) / w;
      cxs[x] = Math.cos(a);
      sxs[x] = Math.sin(a);
    }
    for (let y = 0; y < h; y++) {
      const b = (2 * Math.PI * ky * (y + 0.5)) / h;
      const cb = Math.cos(b),
        sb = Math.sin(b);
      for (let x = 0; x < w; x++) {
        const c = cxs[x] * cb - sxs[x] * sb,
          s = sxs[x] * cb + cxs[x] * sb;
        v[y * w + x] -= re * c + im * s;
      }
    }
  }
}

// ---------------------------------------------------------------- wrapped filters

/** Gaussian blur that wraps at the edges; sigma in texels (three box passes per axis). */
export function blurWrap(
  src: Float32Array,
  w: number,
  h: number,
  sigmaX: number,
  sigmaY = sigmaX,
  channels = 1,
): Float32Array {
  let a = Float32Array.from(src);
  let b = new Float32Array(src.length);
  const boxes = (s: number) => {
    // three box widths that approximate a gaussian of sigma s
    const wIdeal = Math.sqrt((12 * s * s) / 3 + 1);
    let wl = Math.floor(wIdeal);
    if (wl % 2 === 0) wl--;
    const wu = wl + 2;
    const mIdeal = (12 * s * s - 3 * wl * wl - 12 * wl - 9) / (-4 * wl - 4);
    const m = Math.round(mIdeal);
    return [0, 1, 2].map((i) => ((i < m ? wl : wu) - 1) / 2);
  };
  const pass = (r: number, horiz: boolean) => {
    if (r < 1) return;
    const n = horiz ? w : h,
      lines = horiz ? h : w;
    const inv = 1 / (2 * r + 1);
    for (let c = 0; c < channels; c++)
      for (let l = 0; l < lines; l++) {
        const at = (i: number) =>
          ((horiz ? l * w + wrapi(i, w) : wrapi(i, h) * w + l) * channels + c) |
          0;
        let acc = 0;
        for (let i = -r; i <= r; i++) acc += a[at(i)];
        for (let i = 0; i < n; i++) {
          b[at(i)] = acc * inv;
          acc += a[at(i + r + 1)] - a[at(i - r)];
        }
      }
    [a, b] = [b, a];
  };
  if (sigmaX > 0.3) for (const r of boxes(sigmaX)) pass(Math.round(r), true);
  if (sigmaY > 0.3) for (const r of boxes(sigmaY)) pass(Math.round(r), false);
  return a;
}

/**
 * The largest value within `r` texels (a square), wrapped: separable, two passes. Where `keep` is
 * given, only texels with keep > 0 count (others read as -Infinity).
 */
export function maxWrap(
  src: Float32Array,
  w: number,
  h: number,
  r: number,
  keep: Float32Array | null = null,
): Float32Array {
  const a = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) a[i] = !keep || keep[i] > 0 ? src[i] : -1e9;
  const b = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let m = -1e9;
      for (let k = -r; k <= r; k++) {
        const v = a[y * w + wrapi(x + k, w)];
        if (v > m) m = v;
      }
      b[y * w + x] = m;
    }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let m = -1e9;
      for (let k = -r; k <= r; k++) {
        const v = b[wrapi(y + k, h) * w + x];
        if (v > m) m = v;
      }
      a[y * w + x] = m;
    }
  return a;
}

/** Bilinear sample with wrap; (x, y) in texels. */
export function sampleWrap(
  f: Float32Array,
  w: number,
  h: number,
  x: number,
  y: number,
): number {
  const x0 = Math.floor(x),
    y0 = Math.floor(y);
  const fx = x - x0,
    fy = y - y0;
  const i0 = wrapi(x0, w),
    i1 = wrapi(x0 + 1, w),
    j0 = wrapi(y0, h) * w,
    j1 = wrapi(y0 + 1, h) * w;
  return lerp(
    lerp(f[j0 + i0], f[j0 + i1], fx),
    lerp(f[j1 + i0], f[j1 + i1], fx),
    fy,
  );
}

/**
 * Distance in metres from each texel to the nearest texel where `inside` holds, wrapping
 * (two-pass chamfer on a torus, run twice so it reaches round the edges). 0 inside.
 */
export function distanceWrap(
  inside: (i: number) => boolean,
  g: TileGrid,
): Float32Array {
  const { w, h, tx, ty } = g;
  const d = new Float32Array(w * h).fill(1e9);
  for (let i = 0; i < w * h; i++) if (inside(i)) d[i] = 0;
  const dd = Math.hypot(tx, ty);
  for (let rep = 0; rep < 2; rep++) {
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        let v = d[i];
        const ym = wrapi(y - 1, h) * w;
        v = Math.min(
          v,
          d[y * w + wrapi(x - 1, w)] + tx,
          d[ym + x] + ty,
          d[ym + wrapi(x - 1, w)] + dd,
          d[ym + wrapi(x + 1, w)] + dd,
        );
        d[i] = v;
      }
    for (let y = h - 1; y >= 0; y--)
      for (let x = w - 1; x >= 0; x--) {
        const i = y * w + x;
        let v = d[i];
        const yp = wrapi(y + 1, h) * w;
        v = Math.min(
          v,
          d[y * w + wrapi(x + 1, w)] + tx,
          d[yp + x] + ty,
          d[yp + wrapi(x + 1, w)] + dd,
          d[yp + wrapi(x - 1, w)] + dd,
        );
        d[i] = v;
      }
  }
  return d;
}

// ---------------------------------------------------------------- colour

/** "#rrggbb" to sRGB 0..1. */
export function hex(c: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(c.trim());
  if (!m)
    throw new Error(
      `tile: colour "${c}" is not "#rrggbb"; write it as e.g. "#6b4a2f"`,
    );
  const n = parseInt(m[1], 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** A colour from a ramp of stops at t in 0..1 (stops spread evenly). */
export function ramp(
  stops: [number, number, number][],
  t: number,
): [number, number, number] {
  if (stops.length === 1) return stops[0];
  const x = clamp01(t) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  const f = x - i;
  return [
    lerp(stops[i][0], stops[i + 1][0], f),
    lerp(stops[i][1], stops[i + 1][1], f),
    lerp(stops[i][2], stops[i + 1][2], f),
  ];
}
