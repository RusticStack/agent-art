// The tile material as a document: a rectangle of stated real size (metres) and resolution,
// periodic both ways by construction, made of stated layers that each write height (metres),
// colour, roughness and optionally alpha, combined by height, then baked (bake.ts).
//
//   bakeTileDoc({ size: [2, 2], resolution: 1024, seed: 3, layers: [...], bake: { blur_mm: 1 } })
//
// Each layer replies one line (what it did, with numbers); the bake adds the height range, the
// steepest slope, the seam check and the time.
import {
  clamp01,
  distanceWrap,
  hex,
  lattice,
  lnoise,
  makeField,
  makeGrid,
  noiseField,
  ramp,
  removeTileWaves,
  smooth,
  type TileField,
  type V2,
} from "./field.ts";
import { bakeTile, type TileBakeResult, type TileBakeSpec } from "./bake.ts";

export type Colour = string;

/** Masks a layer's cover (and a scatter's density): every term stated must hold (product). */
export interface TileMask {
  /** Patches of periodic noise: features `scale_mm` across; share `from`..`to` of the noise (0..1). */
  noise?: {
    scale_mm: number;
    from?: number;
    to?: number;
    seed?: number;
    /** Long patches: length over width, along `angle` degrees. */
    stretch?: number;
    angle?: number;
  };
  /** Where the height so far is between these, mm. */
  height?: { from_mm: number; to_mm: number };
  /** Where an earlier layer covers (its cover 0..1 between `from` and `to`, default 0.2..0.8). */
  layer?: { id: string; from?: number; to?: number };
  /** Near an earlier layer's features: full within `within_mm`, fading over `soft_mm`. */
  distance?: { to: string; within_mm: number; soft_mm?: number };
  invert?: boolean;
  all?: TileMask[];
  any?: TileMask[];
}

export interface TileLayerBase {
  id: string;
  kind: string;
  /** How it combines: "cover" (higher covers lower, default for things that lie on top),
   * "add" (adds its relief onto what is there, blends colour by cover), "paint" (colour and
   * roughness only). Each kind has its own default. */
  mode?: "cover" | "add" | "paint";
  opacity?: number;
  mask?: TileMask;
  seed?: number;
}

export type TileLayer = TileLayerBase & Record<string, unknown>;

export interface TileDoc {
  /** Real size, metres: one number (square) or [x, y]. */
  size: number | V2;
  /** Texels across x (y follows the size). */
  resolution: number;
  seed?: number;
  layers: TileLayer[];
  /** Large, low-contrast variation over the whole tile (after the layers), periodic on the tile. */
  macro?: TileMacro;
  bake?: TileBakeSpec;
}

/**
 * Macro variation: several scales of soft noise (each a whole number of features across the tile,
 * at least three, so no one blob per tile) summed to a field of unit spread. It shifts the
 * lightness by `tone`, adds `height_mm`, tints toward `colours` and moves the roughness.
 */
export interface TileMacro {
  /** Lightness spread, a share (0.08: about +-8 %). */
  tone?: number;
  /** Height spread, mm. */
  height_mm?: number;
  /** Roughness spread (0..1). */
  roughness?: number;
  /** Two or more colours the variation tints toward (low to high), with `tint` the share. */
  colours?: Colour[];
  tint?: number;
  /** Feature sizes, mm (default a third, a fifth and a ninth of the shorter side). */
  scales_mm?: number[];
  seed?: number;
}

/** What a layer kind hands back: its reply line and its cover (for masks of later layers). */
export interface LayerOut {
  line: string;
  cover: Float32Array;
}

export interface LayerContext {
  seed: number;
  covers: Map<string, Float32Array>;
  /** The mask of this layer, 0..1 per texel, or null for none. */
  mask: Float32Array | null;
  maskAt: (m: TileMask, seed: number) => Float32Array;
}

export type LayerKind = (
  f: TileField,
  layer: TileLayer,
  ctx: LayerContext,
) => LayerOut;

const KINDS = new Map<string, LayerKind>();
const EXAMPLES = new Map<string, string>();

/** Register a layer kind with a one-line example for refusals. */
export function registerKind(name: string, fn: LayerKind, example: string) {
  KINDS.set(name, fn);
  EXAMPLES.set(name, example);
}

/** The registered kinds (for help and refusals). */
export const kindNames = () => [...KINDS.keys()];
export const kindExample = (k: string) => EXAMPLES.get(k);

// ---------------------------------------------------------------- combining

/** A full-tile proposal of one layer. */
export interface Proposal {
  height: Float32Array;
  colour: Float32Array;
  rough: Float32Array;
  cover: Float32Array;
  alpha?: Float32Array;
}

export function newProposal(f: TileField): Proposal {
  const n = f.w * f.h;
  return {
    height: new Float32Array(n),
    colour: new Float32Array(n * 3),
    rough: new Float32Array(n),
    cover: new Float32Array(n),
  };
}

/**
 * Combine a proposal into the field. cover: where the proposal's height is above the field's it
 * covers, with an edge `soft` metres wide; add: its height adds on, colour blends by cover;
 * paint: colour and roughness only. `opacity` and the mask scale the cover. Returns the cover as
 * it landed.
 */
export function combine(
  f: TileField,
  p: Proposal,
  mode: "cover" | "add" | "paint",
  opacity = 1,
  mask: Float32Array | null = null,
  soft = 0,
): Float32Array {
  const n = f.w * f.h;
  const landed = new Float32Array(n);
  const s = Math.max(soft, 1e-6);
  for (let i = 0; i < n; i++) {
    let c = p.cover[i] * opacity * (mask ? mask[i] : 1);
    if (!(c > 0)) continue;
    if (mode === "cover") {
      c *= smooth(-s, s, p.height[i] - f.height[i]);
      if (!(c > 0)) continue;
      f.height[i] += (Math.max(f.height[i], p.height[i]) - f.height[i]) * c;
    } else if (mode === "add") f.height[i] += p.height[i] * c;
    const k = c > 1 ? 1 : c;
    f.colour[i * 3] += (p.colour[i * 3] - f.colour[i * 3]) * k;
    f.colour[i * 3 + 1] += (p.colour[i * 3 + 1] - f.colour[i * 3 + 1]) * k;
    f.colour[i * 3 + 2] += (p.colour[i * 3 + 2] - f.colour[i * 3 + 2]) * k;
    f.rough[i] += (p.rough[i] - f.rough[i]) * k;
    if (p.alpha) {
      if (!f.alpha) f.alpha = new Float32Array(n);
      f.alpha[i] += (p.alpha[i] - f.alpha[i]) * k;
    }
    landed[i] = k;
  }
  return landed;
}

// ---------------------------------------------------------------- masks

function maskField(
  f: TileField,
  m: TileMask,
  covers: Map<string, Float32Array>,
  seed: number,
): Float32Array {
  const n = f.w * f.h;
  const out = new Float32Array(n).fill(1);
  const mul = (g: Float32Array) => {
    for (let i = 0; i < n; i++) out[i] *= g[i];
  };
  const coverOf = (id: string) => {
    const c = covers.get(id);
    if (!c)
      throw new Error(
        `tile mask: layer "${id}" is not an earlier layer (earlier: ${[...covers.keys()].join(", ") || "none"}); a mask reads only layers above it in the list`,
      );
    return c;
  };
  if (m.noise) {
    const z = m.noise;
    if (!(z.scale_mm > 0))
      throw new Error(
        "tile mask: noise needs scale_mm above 0, e.g. { noise: { scale_mm: 300, from: 0.4, to: 0.6 } }",
      );
    const st = z.stretch ?? 1;
    const L = lattice(
      f.size,
      (z.scale_mm / 1000) * Math.sqrt(st),
      z.scale_mm / 1000 / Math.sqrt(st),
      z.angle ?? 0,
    );
    const a = z.from ?? 0.4,
      b = z.to ?? 0.6;
    const g = new Float32Array(n);
    for (let y = 0; y < f.h; y++)
      for (let x = 0; x < f.w; x++) {
        const v = lnoise(
          L,
          (x + 0.5) / f.w,
          (y + 0.5) / f.h,
          (z.seed ?? seed) + 911,
          3,
        );
        g[y * f.w + x] = smooth(a, b, clamp01(0.5 + 0.75 * v));
      }
    mul(g);
  }
  if (m.height) {
    const a = m.height.from_mm / 1000,
      b = m.height.to_mm / 1000;
    const g = new Float32Array(n);
    for (let i = 0; i < n; i++) g[i] = smooth(a, b, f.height[i]);
    mul(g);
  }
  if (m.layer) {
    const c = coverOf(m.layer.id);
    const a = m.layer.from ?? 0.2,
      b = m.layer.to ?? 0.8;
    const g = new Float32Array(n);
    for (let i = 0; i < n; i++) g[i] = smooth(a, b, c[i]);
    mul(g);
  }
  if (m.distance) {
    const c = coverOf(m.distance.to);
    const d = distanceWrap((i) => c[i] > 0.5, f);
    const w = m.distance.within_mm / 1000,
      s = Math.max(
        1e-6,
        (m.distance.soft_mm ?? m.distance.within_mm * 0.5) / 1000,
      );
    const g = new Float32Array(n);
    for (let i = 0; i < n; i++) g[i] = 1 - smooth(w, w + s, d[i]);
    mul(g);
  }
  if (m.all) for (const t of m.all) mul(maskField(f, t, covers, seed));
  if (m.any) {
    const g = new Float32Array(n);
    for (const t of m.any) {
      const h = maskField(f, t, covers, seed);
      for (let i = 0; i < n; i++) g[i] = Math.max(g[i], h[i]);
    }
    mul(g);
  }
  if (m.invert) for (let i = 0; i < n; i++) out[i] = 1 - out[i];
  return out;
}

// ---------------------------------------------------------------- the document

export interface TileDocResult extends TileBakeResult {
  field: TileField;
  covers: Map<string, Float32Array>;
}

/** Build the tile's layers in order, then bake. Reply: one line per layer, then the bake's lines. */
export function bakeTileDoc(doc: TileDoc): TileDocResult {
  const t0 = performance.now();
  const size: V2 =
    typeof doc.size === "number" ? [doc.size, doc.size] : doc.size;
  if (!(size[0] > 0 && size[1] > 0 && size[0] <= 100 && size[1] <= 100))
    throw new Error(
      `tile: size ${JSON.stringify(doc.size)} is not metres between 0 and 100; write e.g. size: [2, 2]`,
    );
  if (!(doc.resolution >= 16 && doc.resolution <= 8192))
    throw new Error(
      `tile: resolution ${doc.resolution} is not texels between 16 and 8192; write e.g. resolution: 1024`,
    );
  if (!Array.isArray(doc.layers) || !doc.layers.length)
    throw new Error(
      `tile: a tile needs layers; e.g. layers: [{ id: "soil", kind: "fill", colour: "#5b4330", roughness: 0.9 }]`,
    );
  const f = makeField(makeGrid(size, doc.resolution));
  const covers = new Map<string, Float32Array>();
  const seed = doc.seed ?? 1;
  const lines: string[] = [];
  doc.layers.forEach((layer, li) => {
    const fn = KINDS.get(layer.kind);
    if (!fn)
      throw new Error(
        `tile: layer ${li} "${layer.id}" has kind "${layer.kind}", which is not a tile layer kind; kinds: ${kindNames().join(", ")}`,
      );
    if (!layer.id || covers.has(layer.id))
      throw new Error(
        `tile: layer ${li} needs its own id (got "${layer.id}"); ids name layers for later masks`,
      );
    const lseed = seed * 1000 + (layer.seed ?? li + 1);
    const mask = layer.mask ? maskField(f, layer.mask, covers, lseed) : null;
    const tl = performance.now();
    let out: LayerOut;
    try {
      out = fn(f, layer, {
        seed: lseed,
        covers,
        mask,
        maskAt: (m, s) => maskField(f, m, covers, s),
      });
    } catch (e) {
      const ex = EXAMPLES.get(layer.kind);
      throw new Error(
        `${(e as Error).message}${ex ? `. A working ${layer.kind} layer: ${ex}` : ""}`,
      );
    }
    covers.set(layer.id, out.cover);
    let share = 0;
    for (let i = 0; i < out.cover.length; i++) share += out.cover[i];
    lines.push(
      `${layer.kind} "${layer.id}": ${out.line}; covers ${Math.round((share / out.cover.length) * 100)} % (${Math.round(performance.now() - tl)} ms)`,
    );
  });
  if (doc.macro) lines.push(applyMacro(f, doc.macro, seed));
  const b = bakeTile(f, doc.bake);
  const total = performance.now() - t0;
  return {
    ...b,
    lines: [
      `tile ${size[0]} x ${size[1]} m, ${f.w} x ${f.h} texels, ${doc.layers.length} layers, ${(total / 1000).toFixed(2)} s in all`,
      ...b.lines,
      ...lines,
    ],
    field: f,
    covers,
  };
}

/** Apply the macro variation to the field; returns its reply line. */
export function applyMacro(f: TileField, m: TileMacro, seed: number): string {
  const t0 = performance.now();
  const what = "tile macro";
  const short = Math.min(f.size[0], f.size[1]);
  const scales = (
    m.scales_mm ?? [short / 3, short / 5, short / 9].map((v) => v * 1000)
  ).map((v) => {
    const s = num(v, 100, `${what} scales_mm`, 1, 100000) / 1000;
    if (s > short / 3 + 1e-9)
      throw new Error(
        `${what}: a scale of ${Math.round(s * 1000)} mm leaves fewer than three features across the ${short} m tile (one blob a tile shows as a grid); use at most ${Math.floor((short / 3) * 1000)} mm`,
      );
    return s;
  });
  const tone = num(m.tone, 0.08, `${what} tone`, 0, 1);
  const hgt = num(m.height_mm, 0, `${what} height_mm`, 0, 2000) / 1000;
  const rgh = num(m.roughness, 0, `${what} roughness`, 0, 1);
  const st = m.colours ? stops(m.colours, what) : null;
  const tint = num(m.tint, st ? 0.25 : 0, `${what} tint`, 0, 1);
  const n = f.w * f.h;
  const v = new Float32Array(n);
  const ms = m.seed ?? seed * 7 + 5;
  scales.forEach((s, k) => {
    const L = lattice(f.size, s, s, 0);
    // a dense coarse grid (24 samples a finest feature): its bilinear read creases the height
    // between samples, which a strong macro height showed as square facets in the light
    const g = noiseField(f, L, ms + k * 131, 2, 0.45, 24);
    for (let i = 0; i < n; i++) v[i] += g[i];
  });
  removeTileWaves(v, f.w, f.h);
  let s2 = 0;
  for (let i = 0; i < n; i++) s2 += v[i] * v[i];
  const sd = Math.sqrt(s2 / n) || 1;
  for (let i = 0; i < n; i++) {
    const u = Math.max(-2.5, Math.min(2.5, v[i] / sd));
    const k = 1 + tone * u;
    if (st && tint > 0) {
      const c = ramp(st, clamp01(0.5 + u / 4));
      // the hue of the tint colour, keeping the texel's own lightness and detail
      const lc = Math.max(1e-3, lumOf(c));
      const a = tint * clamp01(Math.abs(u) / 1.5);
      for (let j = 0; j < 3; j++)
        f.colour[i * 3 + j] *= 1 + (c[j] / lc - 1) * a;
    }
    f.colour[i * 3] *= k;
    f.colour[i * 3 + 1] *= k;
    f.colour[i * 3 + 2] *= k;
    f.height[i] += hgt * u;
    f.rough[i] = clamp01(f.rough[i] + rgh * u);
  }
  return `macro: lightness +-${Math.round(tone * 100)} %, height +-${fmm(hgt)}${rgh ? `, roughness +-${rgh}` : ""}${st ? `, tint ${Math.round(tint * 100)} %` : ""} over ${scales.length} scales (${scales.map((s) => Math.round(s * 1000)).join(", ")} mm, ${scales.map((s) => lattice(f.size, s, s, 0).pu).join(", ")} features across) (${Math.round(performance.now() - t0)} ms)`;
}

const lumOf = (c: [number, number, number]) =>
  0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

// ---------------------------------------------------------------- shared helpers for kinds

/** Read a colour list (one or more "#rrggbb") into stops. */
export function stops(v: unknown, what: string): [number, number, number][] {
  const list = typeof v === "string" ? [v] : Array.isArray(v) ? v : null;
  if (!list || !list.length || list.some((c) => typeof c !== "string"))
    throw new Error(`${what}: colours must be "#rrggbb" or a list of them`);
  return (list as string[]).map(hex);
}

/** A number or a [min, max] pair in the stated unit. */
export function range(v: unknown, def: V2, what: string): V2 {
  if (v === undefined) return def;
  if (typeof v === "number" && Number.isFinite(v)) return [v, v];
  if (
    Array.isArray(v) &&
    v.length === 2 &&
    v.every((x) => typeof x === "number" && Number.isFinite(x)) &&
    v[0] <= v[1]
  )
    return [v[0], v[1]];
  throw new Error(
    `${what} must be a number or [min, max], got ${JSON.stringify(v)}`,
  );
}

export const num = (
  v: unknown,
  def: number,
  what: string,
  lo = -Infinity,
  hi = Infinity,
) => {
  if (v === undefined) return def;
  if (typeof v !== "number" || !Number.isFinite(v) || v < lo || v > hi)
    throw new Error(
      `${what} must be a number from ${lo} to ${hi}, got ${JSON.stringify(v)}`,
    );
  return v;
};

export const fmm = (m: number) => `${Math.round(m * 10000) / 10} mm`;
export const fm = (m: number) => `${Math.round(m * 1000) / 1000} m`;

// ---------------------------------------------------------------- fill

registerKind(
  "fill",
  (f, l, ctx) => {
    const c = stops(l.colour ?? "#808080", `fill "${l.id}"`)[0];
    const r = num(l.roughness, 0.8, `fill "${l.id}" roughness`, 0, 1);
    const hm =
      num(l.height_mm, 0, `fill "${l.id}" height_mm`, -1000, 1000) / 1000;
    const p = newProposal(f);
    for (let i = 0; i < f.w * f.h; i++) {
      p.height[i] = hm;
      p.colour.set(c, i * 3);
      p.rough[i] = r;
      p.cover[i] = 1;
    }
    if (l.alpha !== undefined)
      p.alpha = new Float32Array(f.w * f.h).fill(
        num(l.alpha, 1, "alpha", 0, 1),
      );
    // the first fill sets the ground: paint replaces colour, height is set outright
    const first = ctx.covers.size === 0;
    if (first && !ctx.mask) {
      f.height.fill(hm);
      f.colour.set(p.colour);
      f.rough.fill(r);
      if (p.alpha) f.alpha = p.alpha;
      return { line: `ground at ${fmm(hm)}, roughness ${r}`, cover: p.cover };
    }
    const cover = combine(f, p, l.mode ?? "paint", l.opacity ?? 1, ctx.mask);
    return {
      line: `colour ${l.colour}, roughness ${r}, ${l.mode ?? "paint"}`,
      cover,
    };
  },
  `{ id: "soil", kind: "fill", colour: "#5b4330", roughness: 0.9 }`,
);
