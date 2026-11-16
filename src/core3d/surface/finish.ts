// Material character and wear as stated layers: wood, rust, paint coats over metal, deposits and
// heat (soot, heat tint, grease, dust), polymer and cloth (moulding grain, parting lines, pebble
// stipple, weave, tape wraps, handling polish), and marks (weld beads, stamps). Each layer writes
// base colour, roughness, metalness and height together, from each texel's surface point (metres),
// normal, curvature and occlusion, so it runs on across chart borders. Non-metals (wood, rust,
// paint, polymer, cloth, soot, dust) are metalness 0; a layer that states otherwise is refused.
// Fine detail goes to the height (the stack turns it into the normal map); the outline is the
// mesh's.

import type { Bake } from "./bake.ts";
import type { Bvh } from "./bvh.ts";
import { fbm3, noise3 } from "./effects.ts";
import { clamp01, hash3, smooth, unit, worley } from "./masks.ts";
import type { Selector } from "./select.ts";

type V3 = [number, number, number];
type RGB = number[];
// the mask and colour types of the stack (kept loose here; layers.ts checks them)
type Terms = object | object[];
type Colour = string | [number, number, number];

export const FINISH_KINDS = [
  "wood",
  "rust",
  "coat",
  "deposit",
  "polymer",
  "marks",
] as const;
export type FinishKind = (typeof FINISH_KINDS)[number];

/** One short example per kind, for replies that refuse a layer without its spec. */
export const FINISH_EXAMPLES: Record<FinishKind, string> = {
  wood: '{ species: "oiled_dark", grain: { direction: [0, 1, 0] }, oil: { mask: { box: { min: [-1, 0.02, -1], max: [1, 0.08, 1] } } } }',
  rust: '{ amount: 0.5, seeds: { edges: 0.7, fasteners: { name: "bolts.*" } }, runs: { length_mm: 30 } }',
  coat: '{ coats: [{ colour: "#7c3424" }, { colour: "#4a5a3a" }], chips: { amount: 0.4 }, scratches: { direction: [1, 0, 0] } }',
  deposit:
    "{ soot: [{ at: [0, 0, 0.2], radius_mm: 8, direction: [0, 0, 1], length_mm: 30 }], dust: { amount: 0.4 } }",
  polymer:
    "{ stipple: { size_mm: 0.9 }, parting: { point: [0, 0.02, 0], normal: [0, 1, 0] } }",
  marks:
    "{ welds: [{ path: [[0, 0, 0], [0.05, 0, 0]], width_mm: 5 }], stamps: [{ at: [0, 0.01, 0], size_mm: 4 }] }",
};
// ------------------------------------------------------------------ specs

export const WOOD_SPECIES = {
  pale: {
    early: "#d6b98e",
    late: "#a47b4c",
    bare: "#efdcb6",
    roughness: 0.72,
    raised: 0.5,
  },
  oiled_dark: {
    early: "#7c4e2b",
    late: "#3c2213",
    bare: "#c49568",
    roughness: 0.5,
    raised: 0.4,
  },
  weathered_grey: {
    early: "#a29d93",
    late: "#6a655d",
    bare: "#c9bb9e",
    roughness: 0.88,
    raised: 2.2,
  },
} as const;

export interface WoodSpec {
  /** Colour presets (plain parameters, each overridable): pale, oiled_dark, weathered_grey. */
  species?: keyof typeof WOOD_SPECIES;
  early?: Colour;
  late?: Colour;
  /** Fresh wood under a chip or dent. */
  bare?: Colour;
  roughness?: number;
  /** The grain: along a direction (a pith line through `pith`) or along a polyline that follows the part (the pith itself). */
  grain: {
    direction?: V3;
    path?: V3[];
    /** A point of the pith line (default: well off the part, so the sides show long grain and the broad faces arches). */
    pith?: V3;
    /** Growth ring width, mm (default 2). */
    ring_mm?: number;
    /** How much the rings wander, 0..2 (default 0.6). */
    warp?: number;
  };
  /** Knots at stated points, or a count placed by the seed. */
  knots?: { at: V3; size_mm?: number }[] | { count: number; size_mm?: number };
  /** Open pores along the grain, as height (default on). */
  pores?: { depth_mm?: number; size_mm?: number } | false;
  /** Worn oil where hands hold: darker and glossier inside the mask. */
  oil?: { mask: Terms; darken?: number; roughness?: number };
  /** Chips on exposed edges and dents anywhere, showing pale bare wood. */
  chips?: { amount?: number; size_mm?: number } | false;
  dents?: { amount?: number; size_mm?: number } | false;
  seed?: number;
}

export interface RustSpec {
  /** 0..1 (default 0.5): how much of the seeded area rusts. */
  amount?: number;
  /** Where rust starts, each a weight: exposed edges, concave seams and recesses, named fasteners or seams (faces), points, an exposure direction. */
  seeds?: {
    edges?: number;
    recesses?: number;
    fasteners?: Selector;
    seams?: Selector;
    points?: V3[];
    /** How far a seed's rust reaches round a fastener, seam or point, mm (default 6). */
    reach_mm?: number;
    exposure?: { direction: V3; weight?: number };
  };
  /** Gravity: runs flow this way (default [0, -1, 0]). */
  down?: V3;
  runs?: { length_mm?: number; width_mm?: number; strength?: number } | false;
  pits?: { depth_mm?: number; size_mm?: number } | false;
  /** Patch size, mm (default 6). */
  scale_mm?: number;
  colours?: { fresh?: Colour; old?: Colour; dark?: Colour; stain?: Colour };
  seed?: number;
}

export interface CoatLayer {
  name?: string;
  /** A clear coat has no colour of its own (the coat under it shows) and is glossy. */
  colour?: Colour;
  clear?: boolean;
  roughness?: number;
  thickness_mm?: number;
}

export interface CoatSpec {
  /** Bottom first: primer, colour, clear. */
  coats: CoatLayer[];
  /** What lies under the coats (default steel: #8e9195, roughness 0.35, metallic 1). */
  base?: { colour?: Colour; roughness?: number; metallic?: number };
  chips?:
    | {
        amount?: number;
        size_mm?: number;
        /** Weight of exposed edges (default 1). */
        edges?: number;
        /** Impact points (metres) or a count placed by the seed. */
        impacts?: V3[] | number;
        /** The bright rim of bare metal round a chip, mm (default 0.3). */
        rim_mm?: number;
      }
    | false;
  scratches?: {
    direction: V3;
    length_mm?: number;
    /** 0..1 (default 0.3). */
    density?: number;
    width_mm?: number;
    /** "coat": through the top coat only; "base": to the metal (default). */
    depth?: "coat" | "base";
  };
  /** Sun-bleached where the faces see `toward` (the model's shadow counted). */
  fade?: { toward: V3; amount?: number };
  /** Speckles of the top colour past the layer's mask edge. */
  overspray?: { width_mm?: number; density?: number };
  seed?: number;
}

export interface DepositSpec {
  soot?: {
    at?: V3;
    /** Opening faces (soot round them). */
    near?: Selector;
    radius_mm: number;
    /** Gas leaves this way: the soot fades along it over `length_mm`. */
    direction?: V3;
    length_mm?: number;
    strength?: number;
  }[];
  /** Heat tint bands (straw, bronze, purple, blue, grey) along an axis, from `start_mm` over `length_mm`. */
  heat?: {
    from: V3;
    to: V3;
    start_mm?: number;
    length_mm: number;
    strength?: number;
  };
  grease?: {
    near?: Selector;
    at?: V3;
    within_mm: number;
    strength?: number;
  }[];
  dust?: {
    amount?: number;
    up?: V3;
    /** Weight of cavities (baked occlusion and concave folds), default 1. */
    cavities?: number;
    colour?: Colour;
  };
  seed?: number;
}

export interface PolymerSpec {
  /** Fine moulding grain (default on). */
  grain?: { scale_mm?: number; depth_mm?: number } | false;
  /** A parting line: a thin raised flash where the plane crosses the surface. */
  parting?: {
    point: V3;
    normal: V3;
    width_mm?: number;
    height_mm?: number;
  };
  /** Pebble stipple: round pebbles of mixed size on a cell layout (not a grid). */
  stipple?: {
    mask?: Terms;
    size_mm?: number;
    depth_mm?: number;
    density?: number;
  };
  /** Cloth weave over the layer's area. */
  weave?: {
    pitch_mm?: number;
    direction?: V3;
    depth_mm?: number;
    colour2?: Colour;
  };
  /** A tape wrapped round an axis in overlapping turns, frayed at both ends. */
  tape?: {
    from: V3;
    to: V3;
    width_mm: number;
    pitch_mm: number;
    thickness_mm?: number;
    colour?: Colour;
    fray_mm?: number;
    /** Cloth tape: a fine weave on it (default true). */
    weave?: boolean;
  };
  /** Handling polish: smoother (and a little darker) inside the mask. */
  polish?: { mask: Terms; amount?: number };
  seed?: number;
}

export interface MarksSpec {
  welds?: {
    path: V3[];
    width_mm?: number;
    height_mm?: number;
    ripple_mm?: number;
    /** The heat-tinted zone each side of the bead, mm (default 5). */
    heat_mm?: number;
    colour?: Colour;
    /** 0..1 (default 0.3): spatter balls round the bead. */
    spatter?: number;
  }[];
  stamps?: {
    at: V3;
    shape?: "disc" | "ring" | "square" | "triangle" | "cross";
    size_mm: number;
    depth_mm?: number;
    angle?: number;
  }[];
  seed?: number;
}

// ------------------------------------------------------------------ host and output

export interface FinishHost {
  b: Bake;
  texel: number;
  /** Where the layer may go (its `on`, `mask` and opacity). */
  cover: Float32Array;
  /** The stack under it, composited: RGBA8 colour, roughness (R), metallic (R). */
  under: Uint8ClampedArray;
  rough: Uint8ClampedArray;
  metal: Uint8ClampedArray;
  mask: (t: Terms, what: string) => Float32Array;
  /** Distance (m) to convex and concave edges (and recess rims) up to `reach`. */
  edges: (
    reach: number,
    want: (i: number) => boolean,
  ) => { convex: Float32Array; concave: Float32Array; rim: Float32Array };
  /** Distance (m) to named faces up to `reach`. */
  distance: (sel: Selector, reach: number, what: string) => Float32Array;
  rgbOf: (c: Colour, what: string) => number[];
  bvh: () => Bvh;
  shape: (s: string, x: number, y: number, px: number) => number;
  /** Keep each part's mask (for mask sheets). */
  keep: boolean;
}

export interface FinishOut {
  rgb: Float32Array;
  rough: Float32Array;
  metal: Float32Array;
  /** Final cover of the layer's values over the stack. */
  alpha: Float32Array;
  /** Relief added, metres per texel; null when none. */
  height: Float32Array | null;
  line: string;
  warnings: string[];
  masks: Record<string, Float32Array>;
  texels: number;
}

class Acc {
  N: number;
  rgb: Float32Array;
  r: Float32Array;
  m: Float32Array;
  a: Float32Array;
  h: Float32Array | null = null;
  parts: { name: string; v: Float32Array | null; n: number; c: number[] }[] =
    [];
  private host: FinishHost;
  private kind: string;
  constructor(host: FinishHost, kind: string) {
    this.host = host;
    this.kind = kind;
    const { b, under, rough, metal } = host;
    const N = (this.N = b.size * b.size);
    this.rgb = new Float32Array(N * 3);
    this.r = new Float32Array(N);
    this.m = new Float32Array(N);
    this.a = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      this.rgb[i * 3] = under[i * 4];
      this.rgb[i * 3 + 1] = under[i * 4 + 1];
      this.rgb[i * 3 + 2] = under[i * 4 + 2];
      this.r[i] = rough[i * 4] / 255;
      this.m[i] = metal[i * 4] / 255;
    }
  }
  touch(i: number) {
    if (this.host.cover[i] > this.a[i]) this.a[i] = this.host.cover[i];
  }
  mix(i: number, c: RGB, t: number) {
    if (!(t > 0)) return;
    t = t > 1 ? 1 : t;
    for (let q = 0; q < 3; q++)
      this.rgb[i * 3 + q] += (c[q] - this.rgb[i * 3 + q]) * t;
  }
  mul(i: number, f: number) {
    for (let q = 0; q < 3; q++)
      this.rgb[i * 3 + q] = Math.min(255, this.rgb[i * 3 + q] * f);
  }
  set(i: number, c: RGB) {
    this.rgb[i * 3] = c[0];
    this.rgb[i * 3 + 1] = c[1];
    this.rgb[i * 3 + 2] = c[2];
  }
  rough(i: number, v: number, t = 1) {
    this.r[i] += (v - this.r[i]) * clamp01(t);
  }
  metal(i: number, v: number, t = 1) {
    this.m[i] += (v - this.m[i]) * clamp01(t);
  }
  lift(i: number, dh: number) {
    (this.h ??= new Float32Array(this.N))[i] += dh;
  }
  /** A part's mask and where it lies: texels over 0.05 and their centre. */
  part(name: string, v: Float32Array) {
    const b = this.host.b;
    let n = 0;
    const c = [0, 0, 0];
    for (let i = 0; i < this.N; i++)
      if (v[i] > 0.05 && b.covered[i]) {
        n++;
        c[0] += b.position[i * 3];
        c[1] += b.position[i * 3 + 1];
        c[2] += b.position[i * 3 + 2];
      }
    this.parts.push({
      name,
      v: this.host.keep ? v : null,
      n,
      c: c.map((x) => (n ? x / n : 0)),
    });
    return n;
  }
  where(name: string): string {
    const p = this.parts.find((x) => x.name === name);
    if (!p || !p.n) return `${name} on 0 texels`;
    return `${name} on ${p.n} texels round [${p.c.map((x) => Math.round(x * 1000) || 0).join(", ")}] mm`;
  }
  done(line: string, warnings: string[]): FinishOut {
    let texels = 0;
    for (let i = 0; i < this.N; i++) if (this.a[i] > 0.004) texels++;
    const masks: Record<string, Float32Array> = {};
    for (const p of this.parts) if (p.v) masks[`${this.kind}.${p.name}`] = p.v;
    return {
      rgb: this.rgb,
      rough: this.r,
      metal: this.m,
      alpha: this.a,
      height: this.h,
      line,
      warnings,
      masks,
      texels,
    };
  }
}

const P = (b: Bake, i: number): V3 => [
  b.position[i * 3],
  b.position[i * 3 + 1],
  b.position[i * 3 + 2],
];
const Nrm = (b: Bake, i: number): V3 => [
  b.normal[i * 3],
  b.normal[i * 3 + 1],
  b.normal[i * 3 + 2],
];
const dot = (a: number[], c: number[]) =>
  a[0] * c[0] + a[1] * c[1] + a[2] * c[2];
const cross = (a: number[], c: number[]): V3 => [
  a[1] * c[2] - a[2] * c[1],
  a[2] * c[0] - a[0] * c[2],
  a[0] * c[1] - a[1] * c[0],
];
const norm = (a: number[]): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const lerp = (a: RGB, c: RGB, t: number): RGB => [
  a[0] + (c[0] - a[0]) * t,
  a[1] + (c[1] - a[1]) * t,
  a[2] + (c[2] - a[2]) * t,
];
const num = (
  v: number | undefined,
  d: number,
  lo: number,
  hi: number,
  what: string,
): number => {
  const x = v ?? d;
  if (!(typeof x === "number" && x >= lo && x <= hi))
    throw new Error(`${what} ${v} must be ${lo} to ${hi}`);
  return x;
};
/** A colour ramp through stops [t, rgb]. */
const ramp = (stops: [number, RGB][], t: number): RGB => {
  if (t <= stops[0][0]) return stops[0][1];
  for (let k = 1; k < stops.length; k++)
    if (t <= stops[k][0]) {
      const [t0, c0] = stops[k - 1],
        [t1, c1] = stops[k];
      return lerp(c0, c1, (t - t0) / (t1 - t0 || 1));
    }
  return stops[stops.length - 1][1];
};
/** A frame in the face: the direction laid onto it and its cross. */
const faceFrame = (n: V3, dir: V3): [V3, V3] | null => {
  const dn = dot(dir, n);
  const u = [dir[0] - n[0] * dn, dir[1] - n[1] * dn, dir[2] - n[2] * dn];
  const l = Math.hypot(u[0], u[1], u[2]);
  if (l < 0.3) return null;
  const uu: V3 = [u[0] / l, u[1] / l, u[2] / l];
  return [uu, cross(n, uu)];
};
const mm = (v: number) => v / 1000;
const fmt = (v: number[]) => `[${v.map((x) => +(+x).toFixed(3)).join(", ")}]`;

/** A count of seeded points on the layer's own texels. */
function seededPoints(host: FinishHost, count: number, seed: number): V3[] {
  const { b, cover } = host;
  const idx: number[] = [];
  for (let i = 0; i < cover.length; i++)
    if (cover[i] > 0.5 && b.covered[i]) idx.push(i);
  const out: V3[] = [];
  for (let k = 0; k < count && idx.length; k++)
    out.push(P(b, idx[Math.floor(hash3(k, 3, 7, seed) * idx.length)]));
  return out;
}

function refuseMetal(kind: string, L: { metallic?: number }, what: string) {
  if (L.metallic !== undefined && L.metallic !== 0)
    throw new Error(
      `${what}: ${kind} is not a metal, so its metalness is 0; leave metallic out (the layer sets every channel itself)`,
    );
}

// ------------------------------------------------------------------ wood

export function wood(
  host: FinishHost,
  w: WoodSpec,
  L: { colour?: Colour; metallic?: number },
  what: string,
): FinishOut {
  refuseMetal("wood", L, what);
  const { b, cover } = host;
  const acc = new Acc(host, "wood");
  const N = acc.N;
  const sp = WOOD_SPECIES[w.species ?? "pale"];
  if (!sp)
    throw new Error(
      `${what}: species "${w.species}" is not one of ${Object.keys(WOOD_SPECIES).join(", ")}`,
    );
  const early = host.rgbOf(w.early ?? L.colour ?? sp.early, what);
  const late = host.rgbOf(w.late ?? sp.late, what);
  const bare = host.rgbOf(w.bare ?? sp.bare, what);
  const rough0 = num(w.roughness, sp.roughness, 0, 1, `${what}: roughness`);
  const g = w.grain;
  if (!g || (!g.direction && !(g.path && g.path.length >= 2)))
    throw new Error(
      `${what}: wood needs grain: { direction: [x, y, z] } or { path: [[x, y, z], ...] } (the grain follows it), e.g. { kind: "wood", wood: { species: "oiled_dark", grain: { direction: [0, 1, 0] } } }`,
    );
  const ring = mm(num(g.ring_mm, 2, 0.3, 20, `${what}: grain.ring_mm`));
  const warp = num(g.warp, 0.6, 0, 2, `${what}: grain.warp`);
  const seed = w.seed ?? 1;
  // the covered area's centre and extent
  const c = [0, 0, 0];
  let n = 0;
  for (let i = 0; i < N; i++)
    if (cover[i] > 0 && b.covered[i]) {
      c[0] += b.position[i * 3];
      c[1] += b.position[i * 3 + 1];
      c[2] += b.position[i * 3 + 2];
      n++;
    }
  if (!n) return acc.done(`wood: nothing under the layer's on and mask`, []);
  const cen: V3 = [c[0] / n, c[1] / n, c[2] / n];
  let ext = 0;
  for (let i = 0; i < N; i++)
    if (cover[i] > 0 && b.covered[i])
      ext = Math.max(ext, Math.hypot(...P(b, i).map((x, k) => x - cen[k])));
  // the pith line: a polyline, or a line along the direction
  let path: V3[];
  let pithText: string;
  if (g.path && g.path.length >= 2) {
    path = g.path;
    pithText = `along the path of ${g.path.length} points`;
  } else {
    const d = unit(g.direction!, `${what}: grain.direction`);
    let pith = g.pith;
    if (!pith) {
      const ax = [0, 1, 2].sort((a, q) => Math.abs(d[a]) - Math.abs(d[q]))[0];
      const e: V3 = [0, 0, 0];
      e[ax] = 1;
      const off = norm(cross(d, e));
      pith = cen.map((x, k) => x + off[k] * ext * 2.5) as V3;
    }
    const far = ext * 4 + 1;
    path = [
      pith.map((x, k) => x - d[k] * far) as V3,
      pith.map((x, k) => x + d[k] * far) as V3,
    ];
    pithText = `round a pith line through ${fmt(pith.map((x) => x * 1000))} mm along ${fmt(d)}`;
  }
  // knots
  const ks = w.knots;
  const knots: { at: V3; r: number }[] = Array.isArray(ks)
    ? ks.map((k) => ({ at: k.at, r: mm((k.size_mm ?? 4) / 2) }))
    : ks
      ? seededPoints(host, ks.count, seed + 101).map((at) => ({
          at,
          r: mm((ks.size_mm ?? 4) / 2),
        }))
      : [];
  const pores =
    w.pores === false
      ? null
      : {
          depth: mm(
            num(w.pores?.depth_mm, 0.03, 0, 1, `${what}: pores.depth_mm`),
          ),
          size: mm(
            num(w.pores?.size_mm, 0.25, 0.05, 5, `${what}: pores.size_mm`),
          ),
        };
  const oil = w.oil ? host.mask(w.oil.mask, `${what} oil`) : null;
  const oilDark = num(w.oil?.darken, 0.35, 0, 1, `${what}: oil.darken`);
  const oilRough = num(w.oil?.roughness, 0.35, 0, 1, `${what}: oil.roughness`);
  const chips =
    w.chips === false
      ? null
      : {
          amount: num(w.chips?.amount, 0.4, 0, 1, `${what}: chips.amount`),
          size: mm(
            num(w.chips?.size_mm, 2.5, 0.2, 50, `${what}: chips.size_mm`),
          ),
        };
  const dents =
    w.dents === false
      ? null
      : {
          amount: num(w.dents?.amount, 0.3, 0, 1, `${what}: dents.amount`),
          size: mm(
            num(w.dents?.size_mm, 1.5, 0.2, 50, `${what}: dents.size_mm`),
          ),
        };
  const ed = chips
    ? host.edges(chips.size * 1.5, (i) => cover[i] > 0).convex
    : null;
  // a soft body has no feature edges: its most convex places (relative to its own curvature) take
  // the knocks instead
  let curvTop = 1;
  if (chips) {
    const cv: number[] = [];
    for (let i = 0; i < N; i += 7)
      if (cover[i] > 0 && b.face[i] >= 0 && b.curvature[i] > 0)
        cv.push(b.curvature[i]);
    cv.sort((x, y) => x - y);
    curvTop = Math.max(0.05, cv.length ? cv[Math.floor(cv.length * 0.97)] : 1);
  }
  const mOil = new Float32Array(N),
    mChip = new Float32Array(N),
    mDent = new Float32Array(N),
    mKnot = new Float32Array(N),
    mEnd = new Float32Array(N);
  const segs = path.length - 1;
  for (let i = 0; i < N; i++) {
    if (!(cover[i] > 0) || b.face[i] < 0) continue;
    acc.touch(i);
    const p = P(b, i),
      nn = Nrm(b, i);
    // nearest point of the pith path: along s, its direction d, the radius
    let best = Infinity,
      s = 0,
      dir: V3 = [0, 1, 0],
      rad: V3 = [0, 0, 0],
      acc0 = 0;
    for (let k = 0; k < segs; k++) {
      const a = path[k],
        e = path[k + 1];
      const v = [e[0] - a[0], e[1] - a[1], e[2] - a[2]];
      const l2 = dot(v, v);
      const l = Math.sqrt(l2);
      let f = l2 > 0 ? dot([p[0] - a[0], p[1] - a[1], p[2] - a[2]], v) / l2 : 0;
      f = f < 0 ? 0 : f > 1 ? 1 : f;
      const q = [a[0] + v[0] * f, a[1] + v[1] * f, a[2] + v[2] * f];
      const d2 = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;
      if (d2 < best) {
        best = d2;
        s = acc0 + f * l;
        dir = [v[0] / (l || 1), v[1] / (l || 1), v[2] / (l || 1)];
        rad = [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
      }
      acc0 += l;
    }
    let r = Math.sqrt(best);
    // the ring field: warped slowly, swirled round knots
    const X = p[0] / mm(14),
      Y = p[1] / mm(14),
      Z = p[2] / mm(14);
    // the rings wander slowly along the grain and a little across it, so the sides show long,
    // nearly straight grain lines and the broad faces long arches
    const ax1 = norm(rad);
    const ax2 = cross(dir, ax1);
    r +=
      warp *
      ring *
      (1.6 * fbm3(s / mm(45), dot(p, ax1) / mm(9), dot(p, ax2) / mm(9), seed) +
        0.3 * noise3(s / mm(12), r / mm(4), 0, seed + 3));
    let core = 0;
    for (const k of knots) {
      const d = Math.hypot(p[0] - k.at[0], p[1] - k.at[1], p[2] - k.at[2]);
      r += 2.4 * k.r * Math.exp(-((d / (k.r * 2.4)) ** 2));
      core = Math.max(
        core,
        1 - smooth(k.r * 0.5, k.r * 0.95, d),
        0.55 * Math.exp(-(((d - k.r * 1.2) / (k.r * 0.2)) ** 2)),
      );
    }
    const f = (((r / ring) % 1) + 1) % 1;
    // early wood fading into late wood, then a sharp boundary
    const lw = f ** 2.3 * (1 - smooth(0.93, 1, f));
    // the across-grain frame for pores
    const e1 = norm(rad);
    const e2 = cross(dir, e1);
    const along = Math.abs(dot(nn, dir));
    const endGrain = smooth(0.62, 0.8, along);
    let pore = 0;
    if (pores) {
      const ps = pores.size;
      // streaks along the grain on the sides, dots on end grain
      const sx = endGrain > 0.5 ? ps : ps * 14;
      pore = smooth(
        0.5,
        0.78,
        noise3(s / sx, dot(p, e1) / ps, dot(p, e2) / ps, seed + 5),
      );
    }
    const tint = 1 + 0.07 * fbm3(X / 2.5, Y / 2.5, Z / 2.5, seed + 7);
    const col = lerp(early, late, Math.min(1, lw * 0.9 + pore * 0.35)).map(
      (v) => v * tint,
    );
    acc.set(i, col);
    acc.rough(i, rough0);
    acc.metal(i, 0);
    let h =
      mm(0.03) * sp.raised * (lw - 0.5) - (pores ? pores.depth * pore : 0);
    if (endGrain > 0) {
      // end grain soaks up more: darker, rings sharper, rougher
      acc.mul(i, 1 - 0.22 * endGrain);
      acc.mix(i, late, lw * 0.4 * endGrain);
      acc.rough(i, Math.min(1, rough0 + 0.12), endGrain);
      mEnd[i] = endGrain;
    }
    if (core > 0.02) {
      acc.mix(
        i,
        late.map((v) => v * 0.55),
        core * 0.9,
      );
      h -= mm(0.05) * core;
      mKnot[i] = core;
    }
    if (oil && oil[i] > 0) {
      const o = oil[i];
      acc.mul(i, 1 - oilDark * o);
      acc.rough(i, oilRough, o);
      mOil[i] = o;
    }
    if (chips && ed) {
      const edge = Math.max(
        ed[i] === Infinity ? 0 : 1 - smooth(0, chips.size * 1.2, ed[i]),
        clamp01(b.curvature[i] * 1.5),
        0.75 * clamp01(b.curvature[i] / curvTop),
      );
      const v =
        edge * 0.85 +
        0.55 *
          fbm3(
            p[0] / chips.size,
            p[1] / chips.size,
            p[2] / chips.size,
            seed + 11,
          ) +
        0.15 *
          noise3(
            p[0] / (chips.size * 0.2),
            p[1] / (chips.size * 0.2),
            p[2] / (chips.size * 0.2),
            seed + 13,
          );
      const t = 1.02 - 0.5 * chips.amount;
      const chip = smooth(t, t + 0.06, v);
      if (chip > 0) {
        acc.mix(i, bare, chip * 0.9);
        acc.rough(i, 0.85, chip);
        h -= mm(0.25) * chip;
        mChip[i] = chip;
      }
    }
    if (dents) {
      const wv = worley(p[0], p[1], p[2], dents.size * 3, seed + 17);
      if (wv.id < dents.amount * 0.35) {
        const rr = dents.size * (0.5 + wv.id);
        const dn = 1 - smooth(rr * 0.3, rr, wv.d1);
        if (dn > 0) {
          acc.mul(i, 1 - 0.18 * dn);
          acc.mix(i, bare, 0.15 * dn);
          h -= mm(0.12) * dn;
          mDent[i] = dn;
        }
      }
    }
    acc.lift(i, h);
  }
  const parts = [
    acc.part("oil", mOil),
    acc.part("chips", mChip),
    acc.part("dents", mDent),
    acc.part("knots", mKnot),
    acc.part("end_grain", mEnd),
  ];
  void parts;
  const line = `wood: species ${w.species ?? "pale"}, rings ${(ring * 1000).toFixed(1)} mm ${pithText}, warp ${warp}; ${knots.length} knot(s); pores ${pores ? `${(pores.depth * 1000).toFixed(2)} mm deep` : "off"}; ${acc.where("end_grain")}; ${acc.where("oil")}; ${acc.where("chips")}; ${acc.where("dents")}; ${acc.where("knots")}; metalness 0 (wood is not a metal)`;
  return acc.done(line, []);
}

// ------------------------------------------------------------------ rust

export function rust(
  host: FinishHost,
  s: RustSpec,
  L: { metallic?: number },
  what: string,
): FinishOut {
  refuseMetal("rust", L, what);
  const { b, cover, texel } = host;
  const acc = new Acc(host, "rust");
  const N = acc.N;
  const seed = s.seed ?? 1;
  const amount = num(s.amount, 0.5, 0, 1, `${what}: amount`);
  const sd = s.seeds ?? {};
  const reach = mm(num(sd.reach_mm, 6, 0.5, 200, `${what}: seeds.reach_mm`));
  const wEdge = num(sd.edges, 1, 0, 3, `${what}: seeds.edges`);
  const wRec = num(sd.recesses, 0.8, 0, 3, `${what}: seeds.recesses`);
  const scale = mm(num(s.scale_mm, 6, 0.5, 200, `${what}: scale_mm`));
  const down = unit(s.down ?? [0, -1, 0], `${what}: down`);
  const col = s.colours ?? {};
  const fresh = host.rgbOf(col.fresh ?? "#b05a22", what);
  const old = host.rgbOf(col.old ?? "#6a3014", what);
  const dark = host.rgbOf(col.dark ?? "#2e170b", what);
  const stain = host.rgbOf(col.stain ?? "#7c3c18", what);
  const allow = (i: number) => cover[i] > 0;
  const ed = host.edges(reach, allow);
  const dFast = sd.fasteners ? host.distance(sd.fasteners, reach, what) : null;
  const dSeam = sd.seams ? host.distance(sd.seams, reach, what) : null;
  let ex: Float32Array | null = null;
  if (sd.exposure) {
    const xd = unit(
      sd.exposure.direction ?? [],
      `${what}: seeds.exposure.direction`,
    );
    ex = host.mask({ exposure: { direction: xd } }, what);
  }
  const wEx = num(
    sd.exposure?.weight,
    0.5,
    0,
    3,
    `${what}: seeds.exposure.weight`,
  );
  const near = (d: number) => (d === Infinity ? 0 : 1 - smooth(0, reach, d));
  const mSeed = new Float32Array(N),
    mRust = new Float32Array(N),
    mRun = new Float32Array(N),
    mPit = new Float32Array(N);
  let notMetal = 0;
  for (let i = 0; i < N; i++) {
    if (!allow(i) || b.face[i] < 0) continue;
    const p = P(b, i);
    let v = wEdge * near(ed.convex[i]) * 0.9;
    v = Math.max(v, wEdge * 0.8 * near(Math.min(ed.concave[i], ed.rim[i])));
    if (b.occlusion.length)
      v = Math.max(v, wRec * smooth(0.85, 0.35, b.occlusion[i]));
    if (dFast) v = Math.max(v, 1.2 * near(dFast[i]));
    if (dSeam) v = Math.max(v, 1.1 * near(dSeam[i]));
    for (const q of sd.points ?? [])
      v = Math.max(
        v,
        1.2 * near(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])),
      );
    if (ex) v = Math.max(v, wEx * ex[i]);
    mSeed[i] = Math.min(1, v);
    const X = p[0] / scale,
      Y = p[1] / scale,
      Z = p[2] / scale;
    const f =
      v * 0.8 +
      0.5 * fbm3(X, Y, Z, seed) +
      0.15 * noise3(X * 4, Y * 4, Z * 4, seed + 1);
    const t = 1.05 - 0.6 * amount;
    const r = smooth(t, t + 0.1, f);
    if (!(r > 0)) continue;
    acc.touch(i);
    mRust[i] = r;
    if (host.metal[i * 4] < 128) notMetal++;
    const deep = smooth(t + 0.1, t + 0.55, f);
    const mott = 0.5 + 0.5 * noise3(X * 6, Y * 6, Z * 6, seed + 2);
    const c = lerp(lerp(fresh, old, deep), dark, deep * mott * 0.7);
    acc.mix(i, c, r);
    // where rust stands it is the surface: rough, not metal
    acc.rough(i, 0.92, Math.min(1, r * 2));
    acc.metal(i, 0, Math.min(1, r * 2));
    // flaking: a rough raised crust over the deeper rust
    acc.lift(
      i,
      mm(0.03) * deep * (0.5 + 0.5 * fbm3(X * 8, Y * 8, Z * 8, seed + 4)),
    );
  }
  // pits in the rust
  if (s.pits !== false) {
    const pd = mm(num(s.pits?.depth_mm, 0.08, 0, 2, `${what}: pits.depth_mm`));
    const ps = mm(num(s.pits?.size_mm, 0.5, 0.05, 10, `${what}: pits.size_mm`));
    for (let i = 0; i < N; i++) {
      if (!(mRust[i] > 0.4)) continue;
      const p = P(b, i);
      const wv = worley(p[0], p[1], p[2], ps * 1.6, seed + 21);
      if (wv.id > 0.55) continue;
      const rr = ps * (0.35 + 0.5 * wv.id);
      const pit =
        (1 - smooth(rr * 0.2, rr, wv.d1)) * smooth(0.4, 0.7, mRust[i]);
      if (pit > 0) {
        acc.mix(
          i,
          dark.map((v) => v * 0.7),
          pit * 0.7,
        );
        acc.lift(i, -pd * pit);
        mPit[i] = pit;
      }
    }
  }
  // runs: down from the rust across faces and chart seams (in space, below each seed)
  let runSeeds = 0;
  if (s.runs !== false) {
    const len = mm(
      num(s.runs?.length_mm, 25, 1, 500, `${what}: runs.length_mm`),
    );
    const wid = mm(
      num(s.runs?.width_mm, 1.6, 0.1, 50, `${what}: runs.width_mm`),
    );
    const str = num(s.runs?.strength, 0.7, 0, 1, `${what}: runs.strength`);
    // horizontal axes across `down`
    const h1 = norm(
      cross(down, Math.abs(down[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1]),
    );
    const h2 = cross(down, h1);
    const cell = Math.max(wid * 3, texel * 4);
    const fine = Math.max(texel, wid * 0.5);
    const grid = new Map<string, number[]>();
    const seen = new Set<string>();
    const seeds: number[] = []; // x y z strength height
    for (let i = 0; i < N; i++) {
      if (!(mRust[i] > 0.5) || !b.covered[i]) continue;
      // sources on faces that are not ceilings (water leaves them only downward)
      const p = P(b, i);
      const k = `${Math.floor(p[0] / fine)},${Math.floor(p[1] / fine)},${Math.floor(p[2] / fine)}`;
      if (seen.has(k)) continue;
      seen.add(k);
      // not every spot weeps: about a third of the sources run (more from thick rust)
      if (
        hash3(
          Math.floor(p[0] / fine),
          Math.floor(p[1] / fine),
          Math.floor(p[2] / fine),
          seed + 29,
        ) >
        0.2 + 0.25 * mRust[i]
      )
        continue;
      const o = seeds.length;
      seeds.push(p[0], p[1], p[2], mRust[i], -dot(p, down));
      const gk = `${Math.floor(dot(p, h1) / cell)},${Math.floor(dot(p, h2) / cell)}`;
      let l = grid.get(gk);
      if (!l) grid.set(gk, (l = []));
      l.push(o);
    }
    runSeeds = seeds.length / 5;
    for (const l of grid.values())
      l.sort((a, c) => seeds[c + 4] - seeds[a + 4]);
    for (let i = 0; i < N; i++) {
      if (!allow(i) || b.face[i] < 0) continue;
      const nn = Nrm(b, i);
      const dn = dot(nn, down);
      if (Math.abs(dn) > 0.9) continue; // a floor or a ceiling: water does not run across it
      const p = P(b, i);
      const across = norm(cross(down, nn));
      const hp = -dot(p, down);
      const a1 = Math.floor(dot(p, h1) / cell),
        a2 = Math.floor(dot(p, h2) / cell);
      let best = 0;
      for (let di = -1; di <= 1; di++)
        for (let dj = -1; dj <= 1; dj++) {
          const l = grid.get(`${a1 + di},${a2 + dj}`);
          if (!l) continue;
          for (const o of l) {
            const dh = seeds[o + 4] - hp; // how far above this texel the seed is
            if (dh > len) continue;
            if (dh < texel) break; // sorted from high to low: the rest are below
            const dq = [
              seeds[o] - p[0],
              seeds[o + 1] - p[1],
              seeds[o + 2] - p[2],
            ];
            // the seed on this face or its rim, not behind a wall
            if (Math.abs(dot(dq, nn)) > Math.max(mm(4), wid * 2)) continue;
            const id = (o / 5) | 0;
            const myLen = len * (0.35 + 0.65 * hash3(id, 1, 2, seed));
            if (dh > myLen) continue;
            const t = dh / myLen;
            const wob = wid * 0.5 * noise3(dh / mm(5), id * 0.37, 0, seed + 31);
            const ac = Math.abs(dot(dq, across) + wob);
            const ww = wid * (0.6 + 0.7 * t);
            if (ac > ww * 2.5) continue;
            const streak = smooth(
              -0.6,
              0.6,
              noise3(ac / mm(0.35), dh / mm(3), id, seed + 33),
            );
            const v =
              Math.exp(-((ac / ww) ** 2)) *
              (1 - t) ** 0.8 *
              streak *
              seeds[o + 3];
            if (v > best) best = v;
          }
        }
      if (best > 0.04) {
        const v = best * str;
        acc.touch(i);
        acc.mix(i, stain, v * 0.75);
        acc.rough(i, 0.85, v * 0.6);
        acc.metal(i, 0, v * 0.6);
        mRun[i] = Math.max(mRun[i], v);
      }
    }
  }
  acc.part("seeds", mSeed);
  acc.part("rust", mRust);
  acc.part("runs", mRun);
  acc.part("pits", mPit);
  const warnings: string[] = [];
  const nr = acc.parts.find((p) => p.name === "rust")!.n;
  if (nr && notMetal > nr * 0.2)
    warnings.push(
      `rust lies on ${notMetal} texels that are not metal (metallic under 0.5): rust grows on iron and steel; assign a metal under it or narrow on`,
    );
  const line = `rust: amount ${amount}, ${acc.where("rust")} (orange to dark brown, roughness 0.92, metalness 0), ${acc.where("pits")}, ${acc.where("runs")} from ${runSeeds} sources flowing ${fmt(down)}; seeded by edges ${wEdge}, recesses ${wRec}${dFast ? ", fasteners" : ""}${dSeam ? ", seams" : ""}${sd.points?.length ? `, ${sd.points.length} point(s)` : ""}${ex ? ", exposure" : ""} within ${(reach * 1000).toFixed(1)} mm`;
  return acc.done(line, warnings);
}

// ------------------------------------------------------------------ coat (paint over metal)

export function coat(
  host: FinishHost,
  s: CoatSpec,
  L: { metallic?: number },
  what: string,
): FinishOut {
  refuseMetal("paint", L, what);
  const { b, cover, texel } = host;
  const acc = new Acc(host, "coat");
  const N = acc.N;
  const seed = s.seed ?? 1;
  if (!s.coats?.length)
    throw new Error(
      `${what}: coat needs coats: [{ colour }] from the bottom up, e.g. { coats: [{ name: "primer", colour: "#8a3b24" }, { colour: "#3d5a3a" }] }`,
    );
  // the coats as seen from above: each shows its own colour, a clear coat the one under it
  const coats = s.coats.map((c, k) => {
    if (!c.clear && c.colour === undefined)
      throw new Error(`${what}: coat ${k + 1} needs a colour (or clear: true)`);
    return {
      name: c.name ?? (c.clear ? "clear" : `coat ${k + 1}`),
      colour: c.clear ? null : host.rgbOf(c.colour!, what),
      rough: num(
        c.roughness,
        c.clear ? 0.12 : 0.55,
        0,
        1,
        `${what}: coat ${k + 1} roughness`,
      ),
      thick: mm(
        num(c.thickness_mm, 0.05, 0, 2, `${what}: coat ${k + 1} thickness_mm`),
      ),
    };
  });
  if (coats[0].colour === null)
    throw new Error(`${what}: the bottom coat cannot be clear`);
  const shown = coats.map((_c, k) => {
    let j = k;
    while (coats[j].colour === null) j--;
    return coats[j].colour!;
  });
  const base = {
    colour: host.rgbOf(s.base?.colour ?? "#8e9195", what),
    rough: num(s.base?.roughness, 0.35, 0, 1, `${what}: base.roughness`),
    metal: num(s.base?.metallic, 1, 0, 1, `${what}: base.metallic`),
  };
  const warnings: string[] = [];
  if (base.metal > 0.05 && base.metal < 0.95)
    warnings.push(
      `base metallic ${base.metal}: a surface is a metal (1) or not (0); in between reads as neither`,
    );
  const nC = coats.length;
  const top = nC - 1;
  // depth of removal per texel: 0 intact, k coats removed, nC+ bare
  const depth = new Float32Array(N);
  const mChip = new Float32Array(N),
    mScr = new Float32Array(N),
    mFade = new Float32Array(N),
    mOver = new Float32Array(N);
  const ch = s.chips === false ? null : (s.chips ?? {});
  let impacts: V3[] = [];
  let rim = 0;
  if (ch) {
    const amount = num(ch.amount, 0.4, 0, 1, `${what}: chips.amount`);
    const size = mm(num(ch.size_mm, 3, 0.2, 100, `${what}: chips.size_mm`));
    const wE = num(ch.edges, 1, 0, 3, `${what}: chips.edges`);
    rim = mm(num(ch.rim_mm, 0.3, 0, 5, `${what}: chips.rim_mm`));
    impacts = Array.isArray(ch.impacts)
      ? ch.impacts
      : typeof ch.impacts === "number"
        ? seededPoints(host, ch.impacts, seed + 41)
        : [];
    const ed = host.edges(size * 1.4, (i) => cover[i] > 0).convex;
    const t = 1.0 - 0.6 * amount;
    for (let i = 0; i < N; i++) {
      if (!(cover[i] > 0) || b.face[i] < 0) continue;
      const p = P(b, i);
      const edge = Math.max(
        ed[i] === Infinity ? 0 : 1 - smooth(0, size * 1.3, ed[i]),
        clamp01(b.curvature[i] * 1.5),
      );
      let imp = 0;
      for (const q of impacts)
        imp = Math.max(
          imp,
          1 -
            smooth(
              0,
              size * 1.6,
              Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]),
            ),
        );
      const X = p[0] / size,
        Y = p[1] / size,
        Z = p[2] / size;
      const v =
        wE * edge * 0.8 +
        imp * 0.9 +
        0.5 * fbm3(X, Y, Z, seed) +
        0.18 * noise3(X * 5, Y * 5, Z * 5, seed + 1);
      // each coat a step of the field: the top coat goes first, the metal last
      const e = (v - t) / 0.07;
      if (e > 0) {
        depth[i] = e;
        mChip[i] = Math.min(1, e / (nC + 1));
      }
    }
  }
  const sc = s.scratches;
  if (sc) {
    const dir = unit(sc.direction ?? [], `${what}: scratches.direction`);
    const len = mm(
      num(sc.length_mm, 10, 0.5, 500, `${what}: scratches.length_mm`),
    );
    const dens = num(sc.density, 0.3, 0, 1, `${what}: scratches.density`);
    const wd = mm(
      num(sc.width_mm, 0.12, 0.02, 5, `${what}: scratches.width_mm`),
    );
    const toBase = (sc.depth ?? "base") === "base";
    if (sc.depth && sc.depth !== "base" && sc.depth !== "coat")
      throw new Error(
        `${what}: scratches.depth "${sc.depth}" is not coat or base`,
      );
    const row = Math.max(wd * 4, mm(0.5));
    for (let i = 0; i < N; i++) {
      if (!(cover[i] > 0) || b.face[i] < 0) continue;
      const p = P(b, i);
      const fr = faceFrame(Nrm(b, i), dir);
      if (!fr) continue;
      const u = dot(p, fr[0]),
        v = dot(p, fr[1]);
      const cv = Math.floor(v / row);
      let val = 0;
      for (let dv = -1; dv <= 1; dv++) {
        const r = cv + dv;
        const ph = hash3(r, 0, 5, seed) * len * 3;
        const cu = Math.floor((u + ph) / (len * 1.5));
        for (let du = -1; du <= 0; du++) {
          const c = cu + du;
          if (hash3(r, c, 7, seed) > dens * 0.45) continue;
          const u0 = c * len * 1.5 - ph + hash3(r, c, 11, seed) * len * 0.5;
          const l = len * (0.2 + 0.8 * hash3(r, c, 13, seed) ** 2);
          if (u < u0 || u > u0 + l) continue;
          const slope = (hash3(r, c, 17, seed) - 0.5) * 0.3;
          const line = (r + hash3(r, c, 19, seed)) * row + slope * (u - u0);
          const d = Math.abs(v - line);
          const taper = Math.sin((Math.PI * (u - u0)) / l) ** 0.5;
          const w = wd * 0.5 * (0.4 + 0.6 * taper);
          val = Math.max(val, (1 - smooth(w, w + texel * 0.6, d)) * taper);
        }
      }
      // scratches come in patches (where things rub), not evenly
      val *= smooth(
        -0.15,
        0.35,
        fbm3(p[0] / mm(25), p[1] / mm(25), p[2] / mm(25), seed + 23),
      );
      if (val > 0.02) {
        mScr[i] = val;
        const e = toBase ? nC + 0.5 : 1;
        depth[i] = Math.max(depth[i], e * smooth(0, 0.6, val));
      }
    }
  }
  const fadeDir = s.fade
    ? unit(s.fade.toward ?? [], `${what}: fade.toward`)
    : null;
  const fadeAmt = num(s.fade?.amount, 0.4, 0, 1, `${what}: fade.amount`);
  const fade = fadeDir
    ? host.mask({ exposure: { direction: fadeDir } }, what)
    : null;
  let bareCount = 0;
  // the bright rim: bare texels within rim_mm of paint
  const rimDist =
    rim > 0
      ? distanceFromCover(
          b,
          (i) => cover[i] > 0 && depth[i] < nC,
          rim + texel,
          texel,
        )
      : new Float32Array(N).fill(Infinity);
  for (let i = 0; i < N; i++) {
    if (!(cover[i] > 0) || b.face[i] < 0) continue;
    acc.touch(i);
    const e = depth[i];
    // the coat showing: top minus how many are gone
    const gone = Math.floor(e);
    const fracE = e - gone;
    const p = P(b, i);
    let h = 0;
    for (let k = 0; k < Math.min(gone, nC); k++) h -= coats[top - k].thick;
    if (gone >= nC) {
      // bare metal; brighter near the chip's border (fresh, abraded)
      bareCount++;
      const nearRim =
        rimDist[i] < Infinity ? 1 - smooth(0, rim, rimDist[i]) : 0;
      acc.set(
        i,
        base.colour.map((v) => Math.min(255, v * (1 + 0.35 * nearRim))),
      );
      acc.rough(i, base.rough * (1 - 0.4 * nearRim));
      acc.metal(i, base.metal);
    } else {
      const k = top - gone;
      let c = shown[k];
      let rgh = coats[k].rough;
      // a soft step to the coat under it at the border of each level
      if (gone < nC - 1 || fracE > 0) {
        const next = gone + 1 >= nC ? base.colour : shown[k - 1];
        const t = smooth(0.82, 1, fracE);
        c = lerp(c, next, t);
        rgh += ((gone + 1 >= nC ? base.rough : coats[k - 1].rough) - rgh) * t;
      }
      // sun fading of the top coat
      if (fade && gone === 0 && fade[i] > 0) {
        const lum = 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
        const f =
          fadeAmt *
          fade[i] *
          (0.9 +
            0.1 * fbm3(p[0] / mm(30), p[1] / mm(30), p[2] / mm(30), seed + 61));
        c = lerp(
          c,
          [lum, lum, lum].map((v) => Math.min(255, v * 1.25 + 30)),
          f * 0.7,
        );
        rgh = Math.min(1, rgh + 0.2 * f);
        mFade[i] = f;
      }
      acc.set(i, c);
      acc.rough(i, rgh);
      acc.metal(i, 0);
    }
    acc.lift(i, h);
  }
  // overspray past the mask's edge
  if (s.overspray) {
    const wd = mm(
      num(s.overspray.width_mm, 4, 0.2, 100, `${what}: overspray.width_mm`),
    );
    const dens = num(
      s.overspray.density,
      0.4,
      0,
      1,
      `${what}: overspray.density`,
    );
    const inside = (i: number) => cover[i] > 0.5;
    const dist = distanceFromCover(b, inside, wd, texel);
    const col = shown[top];
    for (let i = 0; i < N; i++) {
      if (b.face[i] < 0 || inside(i) || dist[i] === Infinity) continue;
      const p = P(b, i);
      const fall = (1 - dist[i] / wd) ** 1.5;
      const cell = mm(0.12);
      const g = hash3(
        Math.floor(p[0] / cell),
        Math.floor(p[1] / cell),
        Math.floor(p[2] / cell),
        seed + 71,
      );
      const haze = fall * 0.35 * dens;
      const speck = g < dens * fall * 0.6 ? 1 : 0;
      const v = Math.max(haze, speck);
      if (v > 0.01) {
        acc.mix(i, col, v);
        acc.rough(i, coats[top].rough, v);
        acc.metal(i, 0, v);
        acc.a[i] = Math.max(acc.a[i], 1);
        mOver[i] = v;
      }
    }
  }
  acc.part("chips", mChip);
  acc.part("scratches", mScr);
  acc.part("fade", mFade);
  acc.part("overspray", mOver);
  const line = `coat: ${coats
    .map((c) => c.name)
    .join(" under ")
    .split(" under ")
    .reverse()
    .join(
      " over ",
    )} over ${base.metal >= 0.5 ? "metal" : "a non-metal base"}; ${acc.where("chips")} (${bareCount} texels down to the base${rim > 0 ? `, a bright rim ${(rim * 1000).toFixed(2)} mm` : ""}${impacts.length ? `, ${impacts.length} impact(s)` : ""}); ${acc.where("scratches")}${sc ? ` along ${fmt(unit(sc.direction, what))}` : ""}; ${acc.where("fade")}; ${acc.where("overspray")}; paint metalness 0, base ${base.metal}`;
  return acc.done(line, warnings);
}

/** Distance (m) from texels outside a cover to the nearest texel inside it, up to `reach`. */
function distanceFromCover(
  b: Bake,
  inside: (i: number) => boolean,
  reach: number,
  texel: number,
): Float32Array {
  const N = b.size * b.size;
  const cell = Math.max(reach, texel * 2);
  const fine = Math.max(texel, reach / 16);
  const grid = new Map<string, number[]>();
  const seen = new Set<string>();
  const pts: number[] = [];
  for (let i = 0; i < N; i++) {
    if (b.face[i] < 0 || !b.covered[i] || !inside(i)) continue;
    const p = P(b, i);
    const k = `${Math.floor(p[0] / fine)},${Math.floor(p[1] / fine)},${Math.floor(p[2] / fine)}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const o = pts.length;
    pts.push(p[0], p[1], p[2]);
    const gk = `${Math.floor(p[0] / cell)},${Math.floor(p[1] / cell)},${Math.floor(p[2] / cell)}`;
    let l = grid.get(gk);
    if (!l) grid.set(gk, (l = []));
    l.push(o);
  }
  const out = new Float32Array(N).fill(Infinity);
  for (let i = 0; i < N; i++) {
    if (b.face[i] < 0 || inside(i)) continue;
    const p = P(b, i);
    const ci = Math.floor(p[0] / cell),
      cj = Math.floor(p[1] / cell),
      ck = Math.floor(p[2] / cell);
    let best = Infinity;
    for (let a = -1; a <= 1; a++)
      for (let c = -1; c <= 1; c++)
        for (let e = -1; e <= 1; e++) {
          const l = grid.get(`${ci + a},${cj + c},${ck + e}`);
          if (!l) continue;
          for (const o of l) {
            const d =
              (pts[o] - p[0]) ** 2 +
              (pts[o + 1] - p[1]) ** 2 +
              (pts[o + 2] - p[2]) ** 2;
            if (d < best) best = d;
          }
        }
    best = Math.sqrt(best);
    if (best <= reach) out[i] = best;
  }
  return out;
}

// ------------------------------------------------------------------ deposits and heat

const HEAT: [number, RGB][] = [
  [0, [214, 186, 112]],
  [0.18, [196, 150, 74]],
  [0.36, [150, 92, 52]],
  [0.52, [110, 62, 112]],
  [0.68, [62, 78, 150]],
  [0.84, [96, 134, 170]],
  [1, [138, 144, 150]],
];

export function deposit(
  host: FinishHost,
  s: DepositSpec,
  L: { metallic?: number },
  what: string,
): FinishOut {
  void L;
  const { b, cover, texel } = host;
  const acc = new Acc(host, "deposit");
  const N = acc.N;
  const seed = s.seed ?? 1;
  if (!s.soot?.length && !s.heat && !s.grease?.length && !s.dust)
    throw new Error(
      `${what}: deposit says nothing to do; give soot, heat, grease or dust, e.g. { soot: [{ at: [0, 0, 0.2], radius_mm: 8, direction: [0, 0, 1], length_mm: 30 }] }`,
    );
  const warnings: string[] = [];
  const allow = (i: number) => cover[i] > 0 && b.face[i] >= 0;
  const mSoot = new Float32Array(N),
    mHeat = new Float32Array(N),
    mGrease = new Float32Array(N),
    mDust = new Float32Array(N);
  // heat first (it is in the metal), then grease, dust and soot over it
  if (s.heat) {
    const h = s.heat;
    const ax = [h.to[0] - h.from[0], h.to[1] - h.from[1], h.to[2] - h.from[2]];
    const d = unit(ax, `${what}: heat from and to`);
    const start = mm(h.start_mm ?? 0);
    const len = mm(num(h.length_mm, 30, 0.5, 2000, `${what}: heat.length_mm`));
    const st = num(h.strength, 0.8, 0, 1, `${what}: heat.strength`);
    let cold = 0;
    for (let i = 0; i < N; i++) {
      if (!allow(i)) continue;
      const p = P(b, i);
      const t =
        (dot([p[0] - h.from[0], p[1] - h.from[1], p[2] - h.from[2]], d) -
          start) /
        len;
      const u =
        t + 0.05 * fbm3(p[0] / mm(6), p[1] / mm(6), p[2] / mm(6), seed + 81);
      if (u < -0.05 || u > 1.1) continue;
      const a = smooth(-0.05, 0.08, u) * (1 - smooth(0.95, 1.1, u)) * st;
      if (!(a > 0)) continue;
      acc.touch(i);
      if (host.metal[i * 4] < 128) cold++;
      // hottest at `from`: grey-blue, blue, purple, bronze, then straw where it cools
      const tint = ramp(HEAT, 0.88 * (1 - clamp01(u)));
      // an oxide film: the metal's own light coloured by it
      const c = acc.rgb.subarray(i * 3, i * 3 + 3);
      const lum = (0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]) / 255;
      acc.mix(
        i,
        tint.map((v) => v * (0.55 + 0.6 * lum)),
        a,
      );
      acc.rough(i, Math.min(1, acc.r[i] + 0.05), a);
      mHeat[i] = a;
    }
    if (cold)
      warnings.push(
        `heat tint on ${cold} texels that are not metal: it is an oxide film on bare steel; assign a metal under it or narrow on`,
      );
  }
  for (const [k, g] of (s.grease ?? []).entries()) {
    const within = mm(
      num(g.within_mm, 6, 0.2, 200, `${what}: grease ${k + 1} within_mm`),
    );
    const st = num(g.strength, 0.7, 0, 1, `${what}: grease ${k + 1} strength`);
    if (!g.near && !g.at)
      throw new Error(
        `${what}: grease ${k + 1} needs near (a selector) or at [x, y, z]`,
      );
    const dist = g.near ? host.distance(g.near, within, what) : null;
    for (let i = 0; i < N; i++) {
      if (!allow(i)) continue;
      const p = P(b, i);
      const d = dist
        ? dist[i]
        : Math.hypot(p[0] - g.at![0], p[1] - g.at![1], p[2] - g.at![2]);
      if (d === Infinity || d > within) continue;
      const occ = b.occlusion.length ? b.occlusion[i] : 1;
      const v =
        (1 - smooth(0, within, d)) *
        (0.8 + 0.2 * (1 - occ)) *
        st *
        smooth(
          -0.6,
          0.05,
          fbm3(p[0] / mm(3), p[1] / mm(3), p[2] / mm(3), seed + 91 + k),
        );
      if (!(v > 0.01)) continue;
      acc.touch(i);
      acc.mix(
        i,
        acc.rgb
          .subarray(i * 3, i * 3 + 3)
          .map((x) => x * 0.42) as unknown as RGB,
        v,
      );
      acc.mix(i, [46, 36, 18], v * 0.25);
      acc.rough(i, 0.2, v);
      mGrease[i] = Math.max(mGrease[i], v);
    }
  }
  if (s.dust) {
    const du = s.dust;
    const amount = num(du.amount, 0.5, 0, 1, `${what}: dust.amount`);
    const up = unit(du.up ?? [0, 1, 0], `${what}: dust.up`);
    const cav = num(du.cavities, 1, 0, 3, `${what}: dust.cavities`);
    const col = host.rgbOf(du.colour ?? "#958a77", what);
    for (let i = 0; i < N; i++) {
      if (!allow(i)) continue;
      const p = P(b, i);
      const occ = b.occlusion.length ? b.occlusion[i] : 1;
      const facing = dot(Nrm(b, i), up);
      // dust settles: on faces up and in cavities, never on a face looking down (a ceiling)
      const f =
        smooth(0.35, 0.95, facing) * 0.8 +
        cav *
          smooth(-0.6, 0.1, facing) *
          (smooth(0.85, 0.3, occ) + 0.6 * clamp01(-b.curvature[i] * 2));
      const v =
        smooth(
          0.25,
          0.85,
          f * amount * 1.4 +
            0.3 * fbm3(p[0] / mm(4), p[1] / mm(4), p[2] / mm(4), seed + 95),
        ) *
        (0.75 +
          0.25 *
            noise3(p[0] / mm(0.4), p[1] / mm(0.4), p[2] / mm(0.4), seed + 96));
      if (!(v > 0.01)) continue;
      acc.touch(i);
      acc.mix(i, col, v * 0.85);
      acc.rough(i, 0.95, v);
      acc.metal(i, 0, v);
      acc.lift(i, mm(0.015) * v);
      mDust[i] = v;
    }
  }
  for (const [k, so] of (s.soot ?? []).entries()) {
    const R = mm(
      num(so.radius_mm, 8, 0.2, 500, `${what}: soot ${k + 1} radius_mm`),
    );
    const st = num(so.strength, 0.85, 0, 1, `${what}: soot ${k + 1} strength`);
    const dir = so.direction
      ? unit(so.direction, `${what}: soot ${k + 1} direction`)
      : null;
    const len = mm(
      num(
        so.length_mm,
        R * 1000 * 3,
        0.5,
        2000,
        `${what}: soot ${k + 1} length_mm`,
      ),
    );
    if (!so.at && !so.near)
      throw new Error(
        `${what}: soot ${k + 1} needs at [x, y, z] or near (the opening's faces)`,
      );
    const dist = so.near ? host.distance(so.near, R * 3 + len, what) : null;
    // the opening's centre, for the direction of the fade
    let c: V3 | null = so.at ?? null;
    if (!c && dist) {
      const acc3 = [0, 0, 0];
      let n = 0;
      for (let i = 0; i < N; i++)
        if (dist[i] === 0) {
          acc3[0] += b.position[i * 3];
          acc3[1] += b.position[i * 3 + 1];
          acc3[2] += b.position[i * 3 + 2];
          n++;
        }
      c = n ? (acc3.map((x) => x / n) as V3) : null;
    }
    for (let i = 0; i < N; i++) {
      if (!allow(i)) continue;
      const p = P(b, i);
      const q = c ? [p[0] - c[0], p[1] - c[1], p[2] - c[2]] : [0, 0, 0];
      const along = dir ? dot(q, dir) : 0;
      let d: number;
      if (dist) d = dist[i];
      else {
        const perp = dir
          ? Math.hypot(
              q[0] - along * dir[0],
              q[1] - along * dir[1],
              q[2] - along * dir[2],
            )
          : Math.hypot(q[0], q[1], q[2]);
        d = perp;
      }
      if (d === Infinity) continue;
      // forward of the opening the soot reaches `length`, behind it a third of the radius
      const ax = dir ? (along > 0 ? along / len : -along / (R * 0.35)) : 0;
      const v0 = Math.exp(-2 * ((d / R) ** 2 + ax * ax));
      const v =
        v0 *
        st *
        (0.7 +
          0.3 * fbm3(p[0] / mm(2), p[1] / mm(2), p[2] / mm(2), seed + 101 + k));
      if (!(v > 0.02)) continue;
      acc.touch(i);
      acc.mix(i, [58, 52, 60], Math.min(1, v * 1.5) * 0.3);
      acc.mix(i, [20, 18, 16], Math.min(1, v * 1.2));
      acc.rough(i, 0.9, v);
      acc.metal(i, 0, Math.min(1, v * 1.7));
      mSoot[i] = Math.max(mSoot[i], v);
    }
  }
  acc.part("heat", mHeat);
  acc.part("grease", mGrease);
  acc.part("dust", mDust);
  acc.part("soot", mSoot);
  const line = `deposit: ${[
    s.heat
      ? `${acc.where("heat")} (straw, bronze, purple, blue along ${fmt(norm([s.heat.to[0] - s.heat.from[0], s.heat.to[1] - s.heat.from[1], s.heat.to[2] - s.heat.from[2]]))}, metalness kept)`
      : "",
    s.grease?.length
      ? `${acc.where("grease")} (darker, roughness down to 0.2)`
      : "",
    s.dust
      ? `${acc.where("dust")} (on faces up and in cavities, roughness 0.95, metalness 0)`
      : "",
    s.soot?.length
      ? `${acc.where("soot")} from ${s.soot.length} opening(s) (roughness 0.9, metalness 0)`
      : "",
  ]
    .filter(Boolean)
    .join("; ")}`;
  void texel;
  return acc.done(line, warnings);
}

// ------------------------------------------------------------------ polymer, rubber, cloth

export function polymer(
  host: FinishHost,
  s: PolymerSpec,
  L: { colour?: Colour; roughness?: number; metallic?: number },
  what: string,
): FinishOut {
  refuseMetal("polymer", L, what);
  const { b, cover, texel } = host;
  const acc = new Acc(host, "polymer");
  const N = acc.N;
  const seed = s.seed ?? 1;
  const main = L.colour !== undefined ? host.rgbOf(L.colour, what) : null;
  const r0 = num(L.roughness, 0.7, 0, 1, `${what}: roughness`);
  const grain =
    s.grain === false
      ? null
      : {
          scale: mm(
            num(s.grain?.scale_mm, 0.25, 0.02, 20, `${what}: grain.scale_mm`),
          ),
          depth: mm(
            num(s.grain?.depth_mm, 0.012, 0, 1, `${what}: grain.depth_mm`),
          ),
        };
  const st = s.stipple
    ? {
        m: s.stipple.mask ? host.mask(s.stipple.mask, `${what} stipple`) : null,
        size: mm(
          num(s.stipple.size_mm, 0.9, 0.1, 20, `${what}: stipple.size_mm`),
        ),
        depth: mm(
          num(s.stipple.depth_mm, 0.15, 0, 3, `${what}: stipple.depth_mm`),
        ),
        dens: num(s.stipple.density, 0.85, 0, 1, `${what}: stipple.density`),
      }
    : null;
  const pt = s.parting
    ? {
        p: s.parting.point,
        n: unit(s.parting.normal ?? [], `${what}: parting.normal`),
        w: mm(
          num(s.parting.width_mm, 0.25, 0.02, 5, `${what}: parting.width_mm`),
        ),
        h: mm(
          num(s.parting.height_mm, 0.04, 0, 1, `${what}: parting.height_mm`),
        ),
      }
    : null;
  const wv = s.weave
    ? {
        pitch: mm(
          num(s.weave.pitch_mm, 0.8, 0.05, 20, `${what}: weave.pitch_mm`),
        ),
        dir: unit(s.weave.direction ?? [1, 0, 0], `${what}: weave.direction`),
        depth: mm(num(s.weave.depth_mm, 0.12, 0, 2, `${what}: weave.depth_mm`)),
        c2:
          s.weave.colour2 !== undefined
            ? host.rgbOf(s.weave.colour2, what)
            : null,
      }
    : null;
  const pol = s.polish ? host.mask(s.polish.mask, `${what} polish`) : null;
  const polA = num(s.polish?.amount, 0.5, 0, 1, `${what}: polish.amount`);
  const mSt = new Float32Array(N),
    mPart = new Float32Array(N),
    mTape = new Float32Array(N),
    mPol = new Float32Array(N),
    mFray = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    if (!(cover[i] > 0) || b.face[i] < 0) continue;
    acc.touch(i);
    const p = P(b, i);
    if (main) acc.set(i, main);
    acc.rough(i, r0);
    acc.metal(i, 0);
    let h = 0;
    if (grain) {
      const g = fbm3(
        p[0] / grain.scale,
        p[1] / grain.scale,
        p[2] / grain.scale,
        seed,
      );
      h += grain.depth * g;
      acc.mul(i, 1 + 0.03 * g);
      acc.rough(i, Math.min(1, acc.r[i] + 0.04 * g));
    }
    if (st && (!st.m || st.m[i] > 0)) {
      const m = st.m ? st.m[i] : 1;
      // pebbles: round domes of mixed size on jittered cells, the gaps between them low
      const w0 = worley(p[0], p[1], p[2], st.size, seed + 11);
      const w1 = worley(
        p[0] + st.size * 0.5,
        p[1] + st.size * 0.5,
        p[2] + st.size * 0.5,
        st.size * 0.71,
        seed + 12,
      );
      let dome = 0;
      for (const w of [w0, w1]) {
        if (w.id > st.dens) continue;
        const rr = st.size * (0.38 + 0.22 * w.id);
        const x = w.d1 / rr;
        if (x < 1) dome = Math.max(dome, Math.sqrt(1 - x * x));
      }
      const v = dome * m;
      h += st.depth * (v - 0.5 * m);
      acc.mul(i, 1 - 0.16 * m * (1 - dome));
      acc.rough(i, Math.min(1, r0 + 0.1 * m * (1 - dome) - 0.08 * m * dome));
      mSt[i] = m * (0.3 + 0.7 * dome);
    }
    if (pt) {
      const d = Math.abs(
        dot([p[0] - pt.p[0], p[1] - pt.p[1], p[2] - pt.p[2]], pt.n),
      );
      const ridge = 1 - smooth(pt.w * 0.5, pt.w * 0.5 + texel * 0.7, d);
      if (ridge > 0) {
        h += pt.h * ridge;
        acc.mul(i, 1 + 0.1 * ridge);
        acc.rough(i, Math.max(0, acc.r[i] - 0.12 * ridge));
        mPart[i] = ridge;
      }
    }
    if (wv) {
      const fr = faceFrame(Nrm(b, i), wv.dir);
      if (fr) {
        const u = dot(p, fr[0]) / wv.pitch,
          v = dot(p, fr[1]) / wv.pitch;
        const cu = Math.floor(u),
          cv = Math.floor(v);
        const over = (cu + cv) % 2 === 0;
        const t = over ? v - cv : u - cu;
        const thread = Math.sin(Math.PI * t);
        const fib =
          0.85 +
          0.15 *
            noise3((over ? u : v) * 6, (over ? cv : cu) * 1.7, 0, seed + 21);
        h += wv.depth * (0.15 + 0.85 * thread) * fib - wv.depth * 0.5;
        const c = acc.rgb.subarray(i * 3, i * 3 + 3);
        const two = wv.c2 ?? [c[0] * 0.6, c[1] * 0.6, c[2] * 0.6];
        acc.mix(i, two, (1 - thread) * 0.8);
        acc.mul(i, 0.94 + 0.12 * hash3(over ? cv : cu, over ? 1 : 2, 3, seed));
        acc.rough(i, 0.9);
      }
    }
    if (pol && pol[i] > 0) {
      acc.rough(i, acc.r[i] * (1 - 0.55 * polA), pol[i]);
      acc.mul(i, 1 - 0.07 * polA * pol[i]);
      mPol[i] = pol[i] * polA;
    }
    acc.lift(i, h);
  }
  let turns = 0;
  if (s.tape) {
    const t = s.tape;
    const ax = [t.to[0] - t.from[0], t.to[1] - t.from[1], t.to[2] - t.from[2]];
    const d = unit(ax, `${what}: tape from and to`);
    const span = Math.hypot(ax[0], ax[1], ax[2]);
    const W = mm(num(t.width_mm, 12, 1, 200, `${what}: tape.width_mm`));
    const pitch = mm(num(t.pitch_mm, 9, 0.5, 200, `${what}: tape.pitch_mm`));
    if (pitch >= W)
      throw new Error(
        `${what}: tape pitch_mm ${t.pitch_mm} must be under width_mm ${t.width_mm} so the turns overlap`,
      );
    const th = mm(
      num(t.thickness_mm, 0.25, 0, 3, `${what}: tape.thickness_mm`),
    );
    const fray = mm(num(t.fray_mm, 1.5, 0, 20, `${what}: tape.fray_mm`));
    const col = host.rgbOf(t.colour ?? L.colour ?? "#3c3a34", what);
    const e1 = norm(cross(d, Math.abs(d[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
    const e2 = cross(d, e1);
    const woven = t.weave !== false;
    turns = Math.ceil((span - W) / pitch) + 1;
    for (let i = 0; i < N; i++) {
      if (!(cover[i] > 0) || b.face[i] < 0) continue;
      const p = P(b, i);
      const q = [p[0] - t.from[0], p[1] - t.from[1], p[2] - t.from[2]];
      const s0 = dot(q, d);
      if (s0 < -fray || s0 > span + fray) continue;
      // a tape lies round the axis: not on a face looking along it
      if (Math.abs(dot(Nrm(b, i), d)) > 0.6) continue;
      const th0 = Math.atan2(dot(q, e2), dot(q, e1));
      const r = Math.hypot(dot(q, e1), dot(q, e2));
      // helix: each turn starts pitch further along
      const sh = s0 - (pitch * (th0 + Math.PI)) / (2 * Math.PI);
      const k0 = Math.floor(sh / pitch);
      // layers over this point: the turns k0, k0-1, ... whose strip reaches it
      let layers = 0,
        topK = -1,
        u = 0;
      for (let k = k0; k > k0 - Math.ceil(W / pitch) - 1; k--) {
        if (k < 0 || k >= turns) continue;
        const uk = sh - k * pitch;
        if (uk >= 0 && uk < W) {
          layers++;
          if (topK < 0) {
            topK = k;
            u = uk;
          }
        }
      }
      if (!layers) continue;
      // the wrap's two outer edges are cut and frayed
      const ends = Math.min(s0, span - s0);
      const thr = noise3((th0 * r) / mm(0.35), s0 / mm(2.5), 0, seed + 41);
      const keep =
        fray > 0
          ? smooth(
              0,
              fray * 0.25,
              ends + fray * 0.9 * (thr * 0.5 + 0.5) - fray * 0.6,
            )
          : ends >= 0
            ? 1
            : 0;
      if (!(keep > 0.02)) continue;
      acc.touch(i);
      const tint = 0.93 + 0.1 * hash3(topK, 5, 9, seed);
      let c = col.map((v) => v * tint);
      let hh = th * layers;
      if (woven) {
        const a = u / mm(0.45),
          bb = (th0 * r) / mm(0.45);
        const tw = Math.sin(
          Math.PI * (((Math.floor(a) + Math.floor(bb)) % 2 === 0 ? bb : a) % 1),
        );
        c = c.map((v) => v * (0.9 + 0.12 * tw));
        hh += th * 0.25 * tw;
      }
      // the step where the top turn ends: a thin shadow line on the turn below
      const edge = 1 - smooth(0, mm(0.4), u);
      c = c.map((v) => v * (1 - 0.25 * edge * (layers > 1 ? 1 : 0)));
      const fr = 1 - keep;
      if (fray > 0 && ends < fray) {
        // loose threads: lighter, thinner
        c = lerp(
          c,
          col.map((v) => Math.min(255, v * 1.35 + 20)),
          smooth(0.2, 0.8, fr) * 0.6,
        );
        mFray[i] = 1 - smooth(0, fray, ends);
      }
      acc.set(i, c);
      acc.rough(i, 0.85);
      acc.metal(i, 0);
      acc.a[i] = Math.max(acc.a[i], keep * cover[i]);
      if (keep < 1) acc.a[i] = keep * cover[i];
      acc.lift(i, hh * keep);
      mTape[i] = keep * (0.4 + 0.2 * layers);
      void r;
    }
  }
  acc.part("stipple", mSt);
  acc.part("parting", mPart);
  acc.part("polish", mPol);
  acc.part("tape", mTape);
  acc.part("fray", mFray);
  const line = `polymer: ${[
    grain
      ? `moulding grain ${(grain.scale * 1000).toFixed(2)} mm, ${(grain.depth * 1000).toFixed(3)} mm deep`
      : "",
    st
      ? `${acc.where("stipple")} (pebbles about ${(st.size * 1000).toFixed(2)} mm on a cell layout, ${(st.depth * 1000).toFixed(2)} mm)`
      : "",
    pt ? `${acc.where("parting")} (raised ${(pt.h * 1000).toFixed(3)} mm)` : "",
    wv ? `weave pitch ${(wv.pitch * 1000).toFixed(2)} mm` : "",
    s.tape
      ? `${acc.where("tape")} (${turns} turns overlapping, ${acc.where("fray")})`
      : "",
    pol
      ? `${acc.where("polish")} (roughness down ${Math.round(55 * polA)} %)`
      : "",
  ]
    .filter(Boolean)
    .join("; ")}; metalness 0`;
  return acc.done(line, []);
}

// ------------------------------------------------------------------ marks: welds and stamps

export function marks(
  host: FinishHost,
  s: MarksSpec,
  L: { metallic?: number },
  what: string,
): FinishOut {
  void L;
  const { b, cover, texel } = host;
  const acc = new Acc(host, "marks");
  const N = acc.N;
  const seed = s.seed ?? 1;
  if (!s.welds?.length && !s.stamps?.length)
    throw new Error(
      `${what}: marks says nothing to do; give welds: [{ path: [[x, y, z], ...], width_mm }] or stamps: [{ at, size_mm }]`,
    );
  const mWeld = new Float32Array(N),
    mHeat = new Float32Array(N),
    mStamp = new Float32Array(N);
  for (const [k, w] of (s.welds ?? []).entries()) {
    if (!(w.path?.length >= 2))
      throw new Error(
        `${what}: weld ${k + 1} needs path: two or more [x, y, z] points (metres)`,
      );
    const W =
      mm(num(w.width_mm, 5, 0.5, 100, `${what}: weld ${k + 1} width_mm`)) / 2;
    const H = mm(
      num(w.height_mm, 1.2, 0, 10, `${what}: weld ${k + 1} height_mm`),
    );
    const rip = mm(
      num(w.ripple_mm, 1.2, 0.1, 20, `${what}: weld ${k + 1} ripple_mm`),
    );
    const heat = mm(
      num(w.heat_mm, 5, 0, 100, `${what}: weld ${k + 1} heat_mm`),
    );
    const spat = num(w.spatter, 0.3, 0, 1, `${what}: weld ${k + 1} spatter`);
    const col = host.rgbOf(w.colour ?? "#77736c", what);
    const reach = W + Math.max(heat, W * 2);
    let total = 0;
    const lens = w.path.slice(1).map((q, j) => {
      const a = w.path[j];
      const l = Math.hypot(q[0] - a[0], q[1] - a[1], q[2] - a[2]);
      total += l;
      return l;
    });
    for (let i = 0; i < N; i++) {
      if (!(cover[i] > 0) || b.face[i] < 0) continue;
      const p = P(b, i);
      let best = Infinity,
        s0 = 0,
        acc0 = 0;
      for (let j = 0; j < lens.length; j++) {
        const a = w.path[j],
          e = w.path[j + 1];
        const v = [e[0] - a[0], e[1] - a[1], e[2] - a[2]];
        const l2 = lens[j] * lens[j];
        let f =
          l2 > 0 ? dot([p[0] - a[0], p[1] - a[1], p[2] - a[2]], v) / l2 : 0;
        f = f < 0 ? 0 : f > 1 ? 1 : f;
        const d = Math.hypot(
          p[0] - a[0] - v[0] * f,
          p[1] - a[1] - v[1] * f,
          p[2] - a[2] - v[2] * f,
        );
        if (d < best) {
          best = d;
          s0 = acc0 + f * lens[j];
        }
        acc0 += lens[j];
      }
      if (best > reach) continue;
      acc.touch(i);
      const x = best / W;
      if (x < 1) {
        // the bead: a rounded crown with crescent ripples, steel, a little rough
        const crown = Math.sqrt(1 - x * x);
        const ph = (s0 + 0.55 * W * x * x) / rip;
        const ripple = 0.5 + 0.5 * Math.cos(2 * Math.PI * ph);
        const ends = smooth(0, W, Math.min(s0, total - s0));
        const hb = H * crown * (0.86 + 0.14 * ripple) * (0.4 + 0.6 * ends);
        acc.lift(i, hb);
        const temper = ramp(
          HEAT,
          clamp01(0.45 + 0.35 * noise3(s0 / mm(3), x * 2, k, seed + 51)),
        );
        let c = lerp(col, temper, 0.25 * crown);
        c = c.map((v) => v * (0.85 + 0.25 * ripple));
        const slag = smooth(
          0.55,
          0.7,
          noise3(p[0] / mm(0.8), p[1] / mm(0.8), p[2] / mm(0.8), seed + 53),
        );
        c = lerp(c, [34, 30, 28], slag * 0.8);
        const t = smooth(0.85, 1, x);
        acc.mix(i, c, 1 - t * 0.5);
        acc.rough(i, 0.45 + 0.3 * slag, 1 - t * 0.5);
        acc.metal(i, 1 - slag * 0.8, 1 - t * 0.5);
        mWeld[i] = 1 - t * 0.5;
      } else if (heat > 0 && best < W + heat) {
        // the heat-affected zone: blue next to the bead, purple, straw outside
        const u = (best - W) / heat;
        const tint = ramp(
          HEAT,
          0.7 - 0.7 * u + 0.05 * noise3(s0 / mm(4), u * 3, k, seed + 57),
        );
        const a = 0.7 * (1 - smooth(0.6, 1, u));
        acc.mix(i, tint, a);
        mHeat[i] = a;
      }
      if (spat > 0 && x >= 0.9 && best < W * 3) {
        const wv = worley(p[0], p[1], p[2], mm(1.2), seed + 59 + k);
        if (wv.id < spat * 0.35 * (1 - (best - W) / (W * 2))) {
          const rr = mm(0.15 + 0.25 * wv.id);
          const ball = 1 - smooth(rr * 0.5, rr, wv.d1);
          if (ball > 0) {
            acc.lift(i, mm(0.15) * ball);
            acc.mix(
              i,
              col.map((v) => v * 0.7),
              ball,
            );
            acc.metal(i, 1, ball);
            acc.rough(i, 0.4, ball);
          }
        }
      }
    }
  }
  for (const [k, st] of (s.stamps ?? []).entries()) {
    const size = mm(
      num(st.size_mm, 4, 0.3, 200, `${what}: stamp ${k + 1} size_mm`),
    );
    const dep = mm(
      num(st.depth_mm, 0.2, 0, 5, `${what}: stamp ${k + 1} depth_mm`),
    );
    const shape = st.shape ?? "disc";
    if (!["disc", "ring", "square", "triangle", "cross"].includes(shape))
      throw new Error(
        `${what}: stamp ${k + 1} shape "${shape}" is not disc, ring, square, triangle or cross (for text use a decal with effect: "engraved", depth_mm)`,
      );
    // the face at the point: the nearest texel's normal
    let best = Infinity,
      bi = -1;
    for (let i = 0; i < N; i++) {
      if (!(cover[i] > 0) || !b.covered[i]) continue;
      const d =
        (b.position[i * 3] - st.at[0]) ** 2 +
        (b.position[i * 3 + 1] - st.at[1]) ** 2 +
        (b.position[i * 3 + 2] - st.at[2]) ** 2;
      if (d < best) {
        best = d;
        bi = i;
      }
    }
    if (bi < 0 || Math.sqrt(best) > size)
      throw new Error(
        `${what}: stamp ${k + 1} at ${fmt(st.at)} m is ${(Math.sqrt(best) * 1000).toFixed(1)} mm from the layer's surface; place it on a face`,
      );
    const n = Nrm(b, bi);
    const ref: V3 = Math.abs(n[1]) > 0.9 ? [0, 0, -Math.sign(n[1])] : [0, 1, 0];
    const up = norm(ref.map((v, q) => v - dot(ref, n) * n[q]));
    const right = cross(up, n);
    const ang = ((st.angle ?? 0) * Math.PI) / 180;
    const ca = Math.cos(ang),
      sa = Math.sin(ang);
    const px = texel / (size / 2);
    for (let i = 0; i < N; i++) {
      if (!(cover[i] > 0) || b.face[i] < 0) continue;
      const q = [
        b.position[i * 3] - st.at[0],
        b.position[i * 3 + 1] - st.at[1],
        b.position[i * 3 + 2] - st.at[2],
      ];
      if (Math.abs(dot(q, n)) > size * 0.5 || dot(Nrm(b, i), n) < 0.5) continue;
      const a0 = dot(q, right),
        b0 = dot(q, up);
      const x = (a0 * ca + b0 * sa) / (size / 2),
        y = (-a0 * sa + b0 * ca) / (size / 2);
      if (Math.abs(x) > 1.3 || Math.abs(y) > 1.3) continue;
      const w = host.shape(shape, x, y, px);
      const grown = host.shape(shape, x / 1.18, y / 1.18, px);
      const burr = Math.max(0, grown - w);
      if (!(w > 0) && !(burr > 0)) continue;
      acc.touch(i);
      acc.lift(i, -dep * w + dep * 0.3 * burr);
      acc.mul(i, 1 - 0.4 * w);
      acc.rough(i, 0.8, w);
      acc.mul(i, 1 + 0.15 * burr);
      mStamp[i] = Math.max(w, burr * 0.5);
    }
  }
  acc.part("welds", mWeld);
  acc.part("heat", mHeat);
  acc.part("stamps", mStamp);
  const line = `marks: ${[
    s.welds?.length
      ? `${s.welds.length} weld bead(s), ${acc.where("welds")} (rippled, raised as height, steel), ${acc.where("heat")}`
      : "",
    s.stamps?.length
      ? `${s.stamps.length} stamp(s), ${acc.where("stamps")} (sunk as height, darker and rougher, a raised burr)`
      : "",
  ]
    .filter(Boolean)
    .join("; ")}`;
  return acc.done(line, []);
}
