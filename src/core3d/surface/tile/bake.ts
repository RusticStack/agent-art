// The tile's bake: from the float height (metres) and the colour, roughness and alpha fields to the
// maps a game reads. Everything wraps at the edges: the normal and the occlusion at column 0 read
// column w - 1, so the maps tile. The normal is OpenGL / glTF (green up the picture).
import {
  blurWrap,
  clamp01,
  TILE_WAVES,
  wrapi,
  type TileField,
} from "./field.ts";
import { encodePng } from "./png.ts";

export interface TileBakeSpec {
  /** Soften the height before the bake: a wrapped blur of this radius, mm (default 0). */
  blur_mm?: number;
  /** Occlusion from the height: the reach, mm (default 4 % of the tile), and strength 0..1 (default 0.8); false: none. */
  occlusion?: { radius_mm?: number; strength?: number } | false;
  /** Steepest slope the normal map shows, degrees: steeper walls are eased down toward it (default none). A wall near 90 deg in a normal map reads as a glossy grazing edge in the light. */
  max_slope_deg?: number;
  /** Scale on the normal's slopes (default 1: the slopes of the stated metres). */
  normal_scale?: number;
  /** Even out the lit tile's tile-scale waves (1 and 2 across) in the colour: 0 none, 1 all (default 0). */
  even?: number;
  /** The base colour's mean lightness (sRGB 0..1) must lie in [floor, ceiling]; the reply flags it outside. */
  albedo?: [number, number];
}

/**
 * The base colour's lightness: its mean and its 5 % and 95 % points (sRGB luma 0..1), and whether
 * the mean is under the stated floor or over the ceiling. A ground darker than about 0.16 reads
 * near black at eye height in shade.
 */
export function albedoCheck(
  f: TileField,
  range?: [number, number],
): { mean: number; p5: number; p95: number; ok: boolean; line: string } {
  const n = f.w * f.h;
  const hist = new Float64Array(256);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const l = clamp01(
      0.2126 * f.colour[i * 3] +
        0.7152 * f.colour[i * 3 + 1] +
        0.0722 * f.colour[i * 3 + 2],
    );
    sum += l;
    hist[Math.min(255, Math.floor(l * 256))]++;
  }
  const at = (q: number) => {
    let c = 0;
    for (let k = 0; k < 256; k++) {
      c += hist[k];
      if (c >= q * n) return k / 255;
    }
    return 1;
  };
  const mean = sum / n,
    p5 = at(0.05),
    p95 = at(0.95);
  const r2 = (v: number) => Math.round(v * 100) / 100;
  let ok = true,
    verdict = "";
  if (range) {
    if (mean < range[0]) {
      ok = false;
      verdict = `: TOO DARK, under the floor ${range[0]}; lighten the colours (it reads near black in shade)`;
    } else if (mean > range[1]) {
      ok = false;
      verdict = `: TOO LIGHT, over the ceiling ${range[1]}; darken the colours`;
    } else verdict = `: ok (stated ${range[0]} to ${range[1]})`;
  }
  return {
    mean,
    p5,
    p95,
    ok,
    line: `albedo: mean lightness ${r2(mean)} (sRGB), 5 % to 95 %: ${r2(p5)} to ${r2(p95)}${verdict}`,
  };
}

export interface TileMaps {
  w: number;
  h: number;
  /** sRGB colour with alpha (RGBA8). */
  base: Uint8Array;
  /** Tangent-space normal, OpenGL (RGBA8, A 255). */
  normal: Uint8Array;
  /** R occlusion, G roughness, B metallic (RGBA8, A 255). */
  orm: Uint8Array;
  /** Height over the stated range, 0..65535. */
  height16: Uint16Array;
  /** Coverage (grey, 0..255), or null when no layer stated alpha. */
  alpha: Uint8Array | null;
  /** Occlusion 0..1 per texel (also in orm R). */
  occlusion: Float32Array;
  /** The height range, metres: height16 0 is `min`, 65535 is `max`. */
  min: number;
  max: number;
}

export interface SeamCheck {
  edge: "left-right" | "top-bottom";
  channel: "height" | "colour";
  /** Largest and mean step across the edge (metres for height, 0..1 for colour). */
  largest: number;
  mean: number;
  /** The same over neighbouring texels inside the tile. */
  insideLargest: number;
  insideMean: number;
  ok: boolean;
}

export interface TileBakeResult {
  maps: TileMaps;
  /** Steepest slope of the height, degrees, and where (metres). */
  steepest: { degrees: number; at: [number, number] };
  seams: SeamCheck[];
  repetition: RepetitionCheck;
  ms: number;
  lines: string[];
}

export interface RepetitionCheck {
  /** The strongest tile-scale wave (1 or 2 waves across the tile) of the lit tile, a share of its mean light. */
  strongest: number;
  /** Its waves across x and down y. */
  waves: [number, number];
  /** Over the limit: the tile will show as a grid at a distance. */
  lattice: boolean;
  line: string;
}

/** A tile-scale wave above this share of the mean light shows as a grid when the tile repeats. */
export const REPETITION_LIMIT = 0.015;

/**
 * How strongly the tile will show its own lattice when repeated: the tile lit as the eye sees it
 * at a distance (colour times a low raking light on the normal), averaged to 64 x 64, and its
 * waves of 1 and 2 periods across the tile measured (a discrete Fourier sum). Detail finer than
 * that averages out at a distance; these waves are what the eye joins into a grid.
 */
export function repetition(f: TileField, normal: Uint8Array): RepetitionCheck {
  const { acc, mean } = litGrid(f, normal);
  let best = 0,
    at: [number, number] = [1, 0];
  for (const wv of tileWaves(acc, mean))
    if (wv.amp > best) {
      best = wv.amp;
      at = [wv.kx, wv.ky];
    }
  const lattice = best > REPETITION_LIMIT;
  const pct = Math.round(best * 1000) / 10;
  return {
    strongest: best,
    waves: at,
    lattice,
    line: `repetition: strongest tile-scale wave ${pct} % of the mean light (${Math.abs(at[0])} across x, ${Math.abs(at[1])} down y; limit ${REPETITION_LIMIT * 100} %): ${lattice ? "LATTICE: it will show as a grid at a distance; spread large features over several per tile, or state bake: { even: 1 } (and macro: { tone: 0.06 })" : "ok"}`,
  };
}

const WAVES = TILE_WAVES;
const GRID = 64;

/** The tile-scale waves of a 64 x 64 grid: each wave's cosine and sine parts and its amplitude over the mean. */
function tileWaves(acc: Float64Array, mean: number) {
  const N = GRID;
  return WAVES.map(([kx, ky]) => {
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
    return { kx, ky, re, im, amp: Math.hypot(re, im) / Math.max(1e-6, mean) };
  });
}

/**
 * Even out the tile-scale waves of the lit lightness: each texel's colour is divided by the waves'
 * sum there (a share `even` of it), so the tile's large-scale light is flat where it repeats.
 */
function evenOut(f: TileField, normal: Uint8Array, even: number) {
  const { w, h } = f;
  const { acc, mean } = litGrid(f, normal);
  const wv = tileWaves(acc, mean);
  const cx = WAVES.map(([kx]) => {
    const c = new Float64Array(w),
      s = new Float64Array(w);
    for (let x = 0; x < w; x++) {
      const a = (2 * Math.PI * kx * (x + 0.5)) / w;
      c[x] = Math.cos(a);
      s[x] = Math.sin(a);
    }
    return { c, s };
  });
  const cy = WAVES.map(([, ky]) => {
    const c = new Float64Array(h),
      s = new Float64Array(h);
    for (let y = 0; y < h; y++) {
      const a = (2 * Math.PI * ky * (y + 0.5)) / h;
      c[y] = Math.cos(a);
      s[y] = Math.sin(a);
    }
    return { c, s };
  });
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let d = 0;
      for (let k = 0; k < wv.length; k++) {
        // cos(a + b) and sin(a + b) from the x and y parts
        const ca = cx[k].c[x],
          sa = cx[k].s[x],
          cb = cy[k].c[y],
          sb = cy[k].s[y];
        d += wv[k].re * (ca * cb - sa * sb) + wv[k].im * (sa * cb + ca * sb);
      }
      const k = 1 / Math.max(0.5, 1 + (even * d) / Math.max(1e-6, mean));
      const i = y * w + x;
      f.colour[i * 3] *= k;
      f.colour[i * 3 + 1] *= k;
      f.colour[i * 3 + 2] *= k;
    }
  return wv.reduce((m, v) => Math.max(m, v.amp), 0);
}

/** The tile lit as the eye sees it at a distance, averaged to 64 x 64, and its mean. */
function litGrid(f: TileField, normal: Uint8Array) {
  const { w, h } = f;
  const N = GRID;
  const acc = new Float64Array(N * N),
    cnt = new Float64Array(N * N);
  // light from up the picture and to the left, 35 deg up
  const el = (35 * Math.PI) / 180;
  const lx = -Math.cos(el) * 0.6,
    ly = Math.cos(el) * 0.8,
    lz = Math.sin(el);
  for (let y = 0; y < h; y++) {
    const gy = Math.floor((y * N) / h);
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const nx = normal[i * 4] / 127.5 - 1,
        ny = normal[i * 4 + 1] / 127.5 - 1,
        nz = normal[i * 4 + 2] / 127.5 - 1;
      const lit = Math.max(0, nx * lx + ny * ly + nz * lz) / lz;
      const lum =
        0.2126 * f.colour[i * 3] +
        0.7152 * f.colour[i * 3 + 1] +
        0.0722 * f.colour[i * 3 + 2];
      const g = gy * N + Math.floor((x * N) / w);
      acc[g] += lum * (0.35 + 0.65 * lit);
      cnt[g]++;
    }
  }
  let mean = 0;
  for (let i = 0; i < N * N; i++) {
    acc[i] /= cnt[i] || 1;
    mean += acc[i];
  }
  mean /= N * N;
  return { acc, mean };
}

const f2 = (v: number) => (Math.round(v * 100) / 100).toString();
const mm = (v: number) =>
  `${Math.abs(v) < 0.001 && v !== 0 ? Number((v * 1000).toPrecision(2)) : Math.abs(v) < 0.01 ? f2(v * 1000) : (Math.round(v * 10000) / 10).toString()} mm`;

/** Bake the field to maps. Reply lines lead with the height range, the slope and the seams. */
export function bakeTile(
  f: TileField,
  spec: TileBakeSpec = {},
): TileBakeResult {
  const t0 = performance.now();
  const { w, h, tx, ty } = f;
  const n = w * h;
  let H = f.height;
  if (spec.blur_mm && spec.blur_mm > 0)
    H = blurWrap(H, w, h, spec.blur_mm / 1000 / tx, spec.blur_mm / 1000 / ty);
  let min = Infinity,
    max = -Infinity;
  for (let i = 0; i < n; i++) {
    if (H[i] < min) min = H[i];
    if (H[i] > max) max = H[i];
  }
  if (!(max > min)) max = min + 1e-6;
  // normal from central differences, wrapped; steepest slope
  const ns = spec.normal_scale ?? 1;
  const sMax =
    spec.max_slope_deg && spec.max_slope_deg > 0
      ? Math.tan((Math.min(89, spec.max_slope_deg) * Math.PI) / 180)
      : 0;
  const normal = new Uint8Array(n * 4);
  let steep = 0,
    steepAt = 0;
  for (let y = 0; y < h; y++) {
    const yu = wrapi(y - 1, h) * w,
      yd = wrapi(y + 1, h) * w;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const dx =
        (H[y * w + wrapi(x + 1, w)] - H[y * w + wrapi(x - 1, w)]) / (2 * tx);
      const dyDown = (H[yd + x] - H[yu + x]) / (2 * ty);
      const g = Math.hypot(dx, dyDown);
      if (g > steep) {
        steep = g;
        steepAt = i;
      }
      // tangent space: X along +x of the picture, Y up the picture (green up), Z out
      // steep walls eased toward the stated limit (tanh: gentle slopes keep their value)
      const k = sMax > 0 && g > 0 ? (sMax * Math.tanh(g / sMax)) / g : 1;
      const nx = -dx * ns * k,
        ny = dyDown * ns * k;
      const L = Math.hypot(nx, ny, 1);
      normal[i * 4] = Math.round((nx / L) * 127.5 + 127.5);
      normal[i * 4 + 1] = Math.round((ny / L) * 127.5 + 127.5);
      normal[i * 4 + 2] = Math.round((1 / L) * 127.5 + 127.5);
      normal[i * 4 + 3] = 255;
    }
  }
  const occ = occlusionWrap(f, H, spec.occlusion);
  const even = Math.max(0, Math.min(1, spec.even ?? 0));
  const evenLine =
    even > 0
      ? `evened: tile-scale waves of the light up to ${Math.round(evenOut(f, normal, even) * 1000) / 10} % taken out of the colour (${Math.round(even * 100)} %)`
      : null;
  // colour, orm, height, alpha
  const base = new Uint8Array(n * 4);
  const orm = new Uint8Array(n * 4);
  const height16 = new Uint16Array(n);
  const alpha = f.alpha ? new Uint8Array(n) : null;
  const span = max - min;
  for (let i = 0; i < n; i++) {
    base[i * 4] = Math.round(clamp01(f.colour[i * 3]) * 255);
    base[i * 4 + 1] = Math.round(clamp01(f.colour[i * 3 + 1]) * 255);
    base[i * 4 + 2] = Math.round(clamp01(f.colour[i * 3 + 2]) * 255);
    const a = f.alpha ? clamp01(f.alpha[i]) : 1;
    base[i * 4 + 3] = Math.round(a * 255);
    if (alpha) alpha[i] = base[i * 4 + 3];
    orm[i * 4] = Math.round(clamp01(occ[i]) * 255);
    orm[i * 4 + 1] = Math.round(clamp01(f.rough[i]) * 255);
    orm[i * 4 + 2] = 0;
    orm[i * 4 + 3] = 255;
    height16[i] = Math.round(((H[i] - min) / span) * 65535);
  }
  const seams = seamChecks(f, H);
  const rep = repetition(f, normal);
  const ms = performance.now() - t0;
  const sx = (steepAt % w) * tx,
    sy = Math.floor(steepAt / w) * ty;
  const deg = (Math.atan(steep) * 180) / Math.PI;
  const lines = [
    `baked ${w} x ${h} texels over ${f2(f.size[0])} x ${f2(f.size[1])} m (${mm(tx)} a texel) in ${Math.round(ms)} ms`,
    `height ${mm(min)} to ${mm(max)} (range ${mm(span)}, 16-bit: ${mm(span / 65535)} a step); steepest slope ${f2(deg)} deg at [${f2(sx)}, ${f2(sy)}] m${sMax ? ` (the normal map eases slopes toward ${spec.max_slope_deg} deg)` : ""}`,
    ...seams.map(
      (s) =>
        `seam ${s.edge} ${s.channel}: largest step ${s.channel === "height" ? mm(s.largest) : f2(s.largest)}, mean ${s.channel === "height" ? mm(s.mean) : f2(s.mean)}; inside: largest ${s.channel === "height" ? mm(s.insideLargest) : f2(s.insideLargest)}, worst line mean ${s.channel === "height" ? mm(s.insideMean) : f2(s.insideMean)}: ${s.ok ? "ok" : "SEAM: the edge steps more than neighbouring texels"}`,
    ),
    rep.line,
    ...(evenLine ? [evenLine] : []),
    albedoCheck(f, spec.albedo).line,
  ];
  return {
    repetition: rep,
    maps: {
      w,
      h,
      base,
      normal,
      orm,
      height16,
      alpha,
      occlusion: occ,
      min,
      max,
    },
    steepest: { degrees: deg, at: [sx, sy] },
    seams,
    ms,
    lines,
  };
}

/**
 * Occlusion from the height: in 8 directions the highest horizon within the reach; the open sky
 * left is the occlusion (1 open, 0 closed). Wrapped.
 */
function occlusionWrap(
  f: TileField,
  H: Float32Array,
  o: TileBakeSpec["occlusion"],
): Float32Array {
  const { w, h, tx, ty } = f;
  const out = new Float32Array(w * h).fill(1);
  if (o === false) return out;
  const R = Math.min(
    (o?.radius_mm ?? Math.min(f.size[0], f.size[1]) * 40) / 1000,
    Math.min(f.size[0], f.size[1]) / 2,
  );
  const strength = o?.strength ?? 0.8;
  const STEPS = 8,
    DIRS = 8;
  type Off = { dx: number; dy: number; d: number };
  const rays: Off[][] = [];
  for (let k = 0; k < DIRS; k++) {
    const a = (k / DIRS) * Math.PI * 2 + 0.2;
    const ray: Off[] = [];
    let last = "";
    for (let s = 1; s <= STEPS; s++) {
      const r = R * Math.pow(s / STEPS, 1.6);
      const dx = Math.round((Math.cos(a) * r) / tx),
        dy = Math.round((Math.sin(a) * r) / ty);
      const key = `${dx},${dy}`;
      if ((!dx && !dy) || key === last) continue;
      last = key;
      ray.push({ dx, dy, d: Math.hypot(dx * tx, dy * ty) });
    }
    rays.push(ray);
  }
  // one pass per ray step over the whole tile (cache friendly): the highest slope so far per ray
  const best = new Float32Array(w * h);
  const sum = new Float32Array(w * h);
  const cols = new Int32Array(w * 3);
  for (let k = 0; k < w * 3; k++) cols[k] = wrapi(k - w, w);
  for (const ray of rays) {
    best.fill(0);
    for (const r of ray) {
      const inv = 1 / r.d;
      for (let y = 0; y < h; y++) {
        const row = y * w,
          src = wrapi(y + r.dy, h) * w;
        const c0 = w + r.dx;
        for (let x = 0; x < w; x++) {
          const t = (H[src + cols[c0 + x]] - H[row + x]) * inv;
          if (t > best[row + x]) best[row + x] = t;
        }
      }
    }
    for (let i = 0; i < w * h; i++) {
      const b = best[i];
      sum[i] += b / Math.sqrt(1 + b * b); // sin of the horizon angle
    }
  }
  for (let i = 0; i < w * h; i++) out[i] = 1 - strength * (sum[i] / DIRS);
  return out;
}

/**
 * Steps across the two wrap edges against the steps between every pair of neighbouring columns
 * (rows) inside: the edge is a seam when its largest step or its mean step is over 1.25 times the
 * largest inside or the worst inside column's mean.
 */
function seamChecks(f: TileField, H: Float32Array): SeamCheck[] {
  const { w, h } = f;
  const out: SeamCheck[] = [];
  const lum = (i: number) =>
    0.3 * f.colour[i * 3] +
    0.59 * f.colour[i * 3 + 1] +
    0.11 * f.colour[i * 3 + 2];
  for (const channel of ["height", "colour"] as const) {
    const val = channel === "height" ? (i: number) => H[i] : lum;
    for (const edge of ["left-right", "top-bottom"] as const) {
      const lr = edge === "left-right";
      const n = lr ? w : h,
        m = lr ? h : w;
      const at = (k: number, l: number) => (lr ? l * w + k : k * w + l);
      let el = 0,
        es = 0,
        il = 0,
        im = 0;
      for (let l = 0; l < m; l++) {
        const d = Math.abs(val(at(n - 1, l)) - val(at(0, l)));
        el = Math.max(el, d);
        es += d;
      }
      es /= m;
      // every neighbouring line pair inside: the largest step, and the worst line's mean step
      for (let k = 0; k < n - 1; k++) {
        let s = 0;
        for (let l = 0; l < m; l++) {
          const di = Math.abs(val(at(k + 1, l)) - val(at(k, l)));
          if (di > il) il = di;
          s += di;
        }
        if (s / m > im) im = s / m;
      }
      out.push({
        edge,
        channel,
        largest: el,
        mean: es,
        insideLargest: il,
        insideMean: im,
        ok: el <= il * 1.25 + 1e-9 && es <= im * 1.25 + 1e-9,
      });
    }
  }
  return out;
}

/** The maps as PNG files: base (RGBA, sRGB), normal (RGB), orm (RGB), height (16-bit grey), alpha (grey). */
export function tilePngs(m: TileMaps): Record<string, Buffer> {
  const rgb = (rgba: Uint8Array) => {
    const o = new Uint8Array((rgba.length / 4) * 3);
    for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
      o[j] = rgba[i];
      o[j + 1] = rgba[i + 1];
      o[j + 2] = rgba[i + 2];
    }
    return o;
  };
  const out: Record<string, Buffer> = {
    base: m.alpha
      ? encodePng(m.w, m.h, 4, m.base)
      : encodePng(m.w, m.h, 3, rgb(m.base)),
    normal: encodePng(m.w, m.h, 3, rgb(m.normal)),
    orm: encodePng(m.w, m.h, 3, rgb(m.orm)),
    height: encodePng(m.w, m.h, 1, m.height16),
  };
  if (m.alpha) out.alpha = encodePng(m.w, m.h, 1, m.alpha);
  return out;
}
