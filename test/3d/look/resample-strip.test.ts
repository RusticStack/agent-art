// The reference crop is scaled in row strips (resampleCropOver): the same bytes as the full-size
// two-pass resample and background blend it replaced, kept here verbatim as the reference, on
// upscales, downscales, fractional crops, crops past the edges, see-through pixels and flips.
import { test } from "node:test";
import assert from "node:assert/strict";
import { resampleCropOver } from "../../../src/core3d/look/overlay.ts";

type V3 = [number, number, number];

// ---- the replaced implementation (src/core3d/look/overlay.ts before the change), verbatim ----
/** Mitchell-Netravali cubic (B = C = 1/3). */
function mitchell(x: number): number {
  const a = Math.abs(x);
  if (a < 1) return (7 * a * a * a - 12 * a * a + 16 / 3) / 6;
  if (a < 2) return ((-7 / 3) * a * a * a + 12 * a * a - 20 * a + 32 / 3) / 6;
  return 0;
}

/** Weights of one axis: for each output pixel, the first source pixel and its weights. */
function axisWeights(
  n: number,
  start: number,
  len: number,
): { first: Int32Array; taps: number; w: Float64Array } {
  const scale = n / len; // output pixels per source pixel
  const stretch = scale < 1 ? 1 / scale : 1; // a downscale widens the filter
  const support = 2 * stretch;
  const taps = Math.ceil(support * 2) + 1;
  const first = new Int32Array(n);
  const w = new Float64Array(n * taps);
  for (let i = 0; i < n; i++) {
    // the output pixel's centre in source pixels, source centres at k + 0.5
    const c = start + ((i + 0.5) * len) / n - 0.5;
    const f = Math.floor(c - support) + 1;
    first[i] = f;
    let sum = 0;
    for (let k = 0; k < taps; k++) {
      const v = mitchell((f + k - c) / stretch);
      w[i * taps + k] = v;
      sum += v;
    }
    for (let k = 0; k < taps; k++) w[i * taps + k] /= sum;
  }
  return { first, taps, w };
}

/**
 * The crop [x, y, w, h] (source pixels, fractions allowed) of RGBA rows scaled to W x H with a
 * separable Mitchell-Netravali cubic (B = C = 1/3; on a downscale widened by the scale, so every
 * source pixel counts), on premultiplied alpha, source pixels clamped at the picture's edges.
 * Plain TypeScript in f64: the same bytes on every machine.
 */
function resampleCrop(
  rgba: Uint8Array,
  sw: number,
  sh: number,
  crop: number[],
  W: number,
  H: number,
): Float64Array {
  const ax = axisWeights(W, crop[0], crop[2]);
  const ay = axisWeights(H, crop[1], crop[3]);
  const clampX = (x: number) => Math.min(sw - 1, Math.max(0, x));
  const clampY = (y: number) => Math.min(sh - 1, Math.max(0, y));
  // rows the vertical pass reads
  const y0 = clampY(ay.first[0]);
  const y1 = clampY(ay.first[H - 1] + ay.taps - 1);
  const rows = y1 - y0 + 1;
  // horizontal pass: premultiplied, 4 channels
  const mid = new Float64Array(rows * W * 4);
  for (let y = 0; y < rows; y++) {
    const ro = (y0 + y) * sw * 4;
    for (let i = 0; i < W; i++) {
      let r = 0,
        g = 0,
        b = 0,
        a = 0;
      const f = ax.first[i];
      for (let k = 0; k < ax.taps; k++) {
        const wt = ax.w[i * ax.taps + k];
        if (!wt) continue;
        const o = ro + clampX(f + k) * 4;
        const al = rgba[o + 3] / 255;
        r += wt * rgba[o] * al;
        g += wt * rgba[o + 1] * al;
        b += wt * rgba[o + 2] * al;
        a += wt * al;
      }
      const m = (y * W + i) * 4;
      mid[m] = r;
      mid[m + 1] = g;
      mid[m + 2] = b;
      mid[m + 3] = a;
    }
  }
  const out = new Float64Array(W * H * 4);
  for (let j = 0; j < H; j++) {
    const f = ay.first[j];
    for (let i = 0; i < W; i++) {
      let r = 0,
        g = 0,
        b = 0,
        a = 0;
      for (let k = 0; k < ay.taps; k++) {
        const wt = ay.w[j * ay.taps + k];
        if (!wt) continue;
        const m = ((clampY(f + k) - y0) * W + i) * 4;
        r += wt * mid[m];
        g += wt * mid[m + 1];
        b += wt * mid[m + 2];
        a += wt * mid[m + 3];
      }
      const o = (j * W + i) * 4;
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
      out[o + 3] = Math.min(1, Math.max(0, a));
    }
  }
  return out;
}

/** Premultiplied pixels (`resampleCrop`) laid over a background colour (0 to 255), mirrored
 *  left to right when asked: opaque RGBA rows. */
function overBackground(
  pm: Float64Array,
  W: number,
  H: number,
  bg: V3,
  flip: boolean,
): Uint8Array {
  const out = new Uint8Array(W * H * 4);
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const s = (j * W + i) * 4;
      const o = (j * W + (flip ? W - 1 - i : i)) * 4;
      const a = pm[s + 3];
      for (let c = 0; c < 3; c++)
        out[o + c] = Math.min(
          255,
          Math.max(0, Math.round(pm[s + c] + bg[c] * (1 - a))),
        );
      out[o + 3] = 255;
    }
  return out;
}
// ---- end of the replaced implementation ----

/** Deterministic RGBA rows with see-through pixels. */
function picture(w: number, h: number, seed: number): Uint8Array {
  const d = new Uint8Array(w * h * 4);
  let s = seed >>> 0;
  for (let i = 0; i < d.length; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    d[i] = s >>> 24;
  }
  for (let i = 3; i < d.length; i += 4)
    if (d[i] < 64) d[i] = d[i] < 32 ? 0 : 255;
  return d;
}

type Case = {
  name: string;
  sw: number;
  sh: number;
  crop: number[];
  W: number;
  H: number;
  flip: boolean;
};
const CASES: Case[] = [
  {
    name: "same size",
    sw: 64,
    sh: 48,
    crop: [0, 0, 64, 48],
    W: 64,
    H: 48,
    flip: false,
  },
  {
    name: "upscale x7.6",
    sw: 20,
    sh: 14,
    crop: [0, 0, 20, 14],
    W: 152,
    H: 106,
    flip: false,
  },
  {
    name: "downscale x0.3",
    sw: 300,
    sh: 210,
    crop: [0, 0, 300, 210],
    W: 90,
    H: 63,
    flip: true,
  },
  {
    name: "fractional crop",
    sw: 120,
    sh: 90,
    crop: [10.4, 7.25, 61.3, 40.9],
    W: 77,
    H: 51,
    flip: false,
  },
  {
    name: "crop past the edges",
    sw: 50,
    sh: 40,
    crop: [-6.5, -3, 70, 52],
    W: 61,
    H: 45,
    flip: true,
  },
  {
    name: "tall downscale",
    sw: 40,
    sh: 400,
    crop: [0, 0, 40, 400],
    W: 13,
    H: 37,
    flip: false,
  },
  {
    name: "one row",
    sw: 30,
    sh: 1,
    crop: [0, 0, 30, 1],
    W: 45,
    H: 3,
    flip: false,
  },
];

test("reference crop: the row-strip resample gives the bytes of the full-size one", () => {
  const bg: V3 = [24, 31.5, 40];
  for (const [i, c] of CASES.entries()) {
    const src = picture(c.sw, c.sh, 7 + i);
    const pm = resampleCrop(src, c.sw, c.sh, c.crop, c.W, c.H);
    const want = overBackground(pm, c.W, c.H, bg, c.flip);
    const got = resampleCropOver(src, c.sw, c.sh, c.crop, c.W, c.H, bg, c.flip);
    assert.equal(got.length, want.length, c.name);
    assert.ok(
      Buffer.from(got).equals(Buffer.from(want)),
      `${c.name}: bytes differ`,
    );
  }
});
