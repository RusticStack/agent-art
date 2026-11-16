// Pieces: a ground built from many thousands of individual stated pieces (needles, needle sprays on
// a twiglet, leaves of several outlines, twigs with nodes and stubs, bark flakes, cones, small
// stones, trefoil leaves, or an outline of your own), thrown in stated layers and composited by
// height. Each piece has its own outline, height profile, colour (fresh to rotted by its age),
// turn and tilt, and rests on what is already under it: a stiff piece as a rod on the highest
// points below it, a soft one draped over them. Wrapped at the edges, seeded. A clustering field
// gathers the pieces into drifts and leaves bare spots; a contact shadow and a gap tint from the
// stacked heights darken what lies deep between pieces.
//
//   { id: "litter", kind: "pieces", cluster: { scale_mm: 500, bare: 0.04 },
//     layers: [ { piece: "needle", density: 30000, size_mm: [10, 22], colours: { fresh: [...], rotted: [...] } },
//               { piece: "spray", density: 900, size_mm: [40, 110] }, { piece: "leaf", outline: "ovate", ... } ] }
import {
  clamp01,
  hash01,
  lattice,
  lnoise,
  ramp,
  rng,
  sampleWrap,
  smooth,
  wrapi,
  type TileField,
  type V2,
} from "./field.ts";
import {
  fmm,
  num,
  range,
  registerKind,
  stops,
  type LayerContext,
  type TileLayer,
} from "./doc.ts";
import { polygonSdf } from "./shapes.ts";

export const PIECES = [
  "needle",
  "spray",
  "leaf",
  "twig",
  "flake",
  "cone",
  "stone",
  "trefoil",
] as const;
export type PieceName = (typeof PIECES)[number];
export const LEAF_OUTLINES = [
  "ovate",
  "lance",
  "round",
  "heart",
  "lobed",
] as const;
export type LeafOutline = (typeof LEAF_OUTLINES)[number];

type RGB = [number, number, number];

/** One layer of pieces: what is thrown, how many, how large, which way and in which colours. */
export interface PieceLayer {
  /** A named piece, or an outline of your own (points in shares of length and width, -0.5..0.5). */
  piece: PieceName | { outline: [number, number][]; profile?: "flat" | "dome" };
  id?: string;
  /** Pieces per square metre (mean over the tile; the cluster field moves it about), or `count`. */
  density?: number;
  count?: number;
  /** Length, mm (a trefoil: its whole span). */
  size_mm?: number | V2;
  /** Width as a share of the length, or `width_mm`. */
  width?: number | V2;
  width_mm?: number | V2;
  thickness_mm?: number | V2;
  /** Turn range, degrees (default all round). */
  turn?: number | V2;
  /** Largest tilt across the piece, degrees (default 6; along it the piece follows what it rests on). */
  tilt?: number;
  /** Lift above what the piece rests on, mm (default 0; trefoils 3 to 9 on their stalks). */
  lift_mm?: number | V2;
  /** How far a piece sinks into what it rests on, mm (default a fifth of its thickness). */
  sink_mm?: number;
  /** "rigid": rests as a rod on the highest points under it; "drape": follows the pile down. */
  rest?: "rigid" | "drape";
  /** Bend of the centre line, a share of the length. */
  bend?: number | V2;
  /** leaf, trefoil, flake: edges lift by this share of the half width; leaf: tip curl. */
  cup?: number | V2;
  curl?: number | V2;
  /** leaf: one outline or a list to draw from. */
  outline?: LeafOutline | LeafOutline[];
  /** spray: needle length, width and spacing along the twiglet, mm. */
  needle_mm?: number | V2;
  needle_width_mm?: number | V2;
  spacing_mm?: number;
  /** spray: the share of its needles fallen off (default 0.15). */
  broken?: number;
  /** twig: nodes and side stubs per twig. */
  nodes?: number | V2;
  stubs?: number | V2;
  /** Colours: one ramp, or fresh and rotted ramps a piece moves between by its age. */
  colours?:
    | string
    | string[]
    | { fresh: string | string[]; rotted?: string | string[] };
  /** Age range, 0 fresh .. 1 rotted (default [0, 1]); deeper pieces are older unless `age_by_depth` is false. */
  age?: number | V2;
  age_by_depth?: boolean;
  /** Tone spread per piece (default 0.12). */
  vary?: number;
  roughness?: number | V2;
  /** How the cluster field moves this layer: 1 all in the drifts, 0 even, -1 in the bare spots (default 0.7). */
  cluster?: number;
  /** Layers with the same stage are thrown mixed in one stream (default: each its own stage, in order). */
  stage?: number;
  /** Within a mixed stage: lean toward the top (1) or the bottom (-1) of the stream (default 0). */
  top?: number;
}

export interface PiecesSpec {
  layers: PieceLayer[];
  /** Drifts and bare spots: a periodic field `scale_mm` across (stretched along `angle`); `bare` is the share of the ground a cluster-1 layer leaves bare. */
  cluster?: {
    scale_mm?: number;
    stretch?: number;
    angle?: number;
    bare?: number;
    seed?: number;
  };
  /** Contact shadow right beside a raised edge (default reach 1.5 mm, strength 0.3); false: none. */
  shadow?: false | { reach_mm?: number; strength?: number };
  /** Gap tint: texels deep below the local top of the stack move toward `colour` (default reach 4 mm, depth 5 mm, strength 0.55); false: none. */
  gap?:
    | false
    | {
        reach_mm?: number;
        depth_mm?: number;
        strength?: number;
        colour?: string;
      };
  /** Height edge softness, mm (default 0.15). */
  soft_mm?: number;
}

// ---------------------------------------------------------------- parts

/** A primitive in a piece's frame (x along the piece, y across, metres). */
interface Part {
  /** 0 strip, 1 leaf blade, 2 polygon, 3 dome (stone), 4 cone. */
  k: number;
  ox: number;
  oy: number;
  a: number;
  L: number;
  W: number;
  T: number;
  z: number;
  bend: number;
  /** strip: 0 round needle, 1 twig, 2 flat needle; leaf: outline index. */
  form: number;
  cup: number;
  curl: number;
  tone: number;
  seed: number;
  nodes: number[] | null;
  pts: [number, number][] | null;
  /** polygon: flat (0) or dome (1) profile; leaf: lobes. */
  extra: number;
  /** Per-part random numbers (from the seed). */
  r1: number;
  r2: number;
  r3: number;
}

const part = (o: Partial<Part> & { k: number; L: number; W: number }): Part => {
  const s = o.seed ?? 1;
  return {
    r1: hash01(s, 1, 0, 11),
    r2: hash01(s, 2, 0, 12),
    r3: hash01(s, 3, 0, 13),
    ox: 0,
    oy: 0,
    a: 0,
    T: 0.0005,
    z: 0,
    bend: 0,
    form: 0,
    cup: 0,
    curl: 0,
    tone: 1,
    seed: 1,
    nodes: null,
    pts: null,
    extra: 0,
    ...o,
  };
};

/** A sample of a part: cover (antialiased), height above its base, tone. Reused. */
const S = { cov: 0, h: 0, tone: 1 };

const aa = (d: number, texel: number) => clamp01(d / texel + 0.5);

/** The half width of a leaf outline at t (0 base, 1 tip), a share of the half width. */
function leafProfile(form: number, t: number, lobes: number): number {
  if (t <= 0 || t >= 1) return 0;
  switch (form) {
    case 1: // lance
      return Math.pow(Math.sin(Math.PI * Math.pow(t, 0.85)), 1.1);
    case 2: // round, a slight point
      return Math.pow(Math.max(0, 1 - (2 * t - 1) * (2 * t - 1)), 0.55);
    case 4: {
      // lobed: an ovate leaf with rounded lobes cut into its sides
      const o = Math.pow(Math.sin(Math.PI * Math.pow(t, 0.72)), 0.85);
      const cut =
        0.3 *
        (0.5 + 0.5 * Math.cos(2 * Math.PI * t * lobes)) *
        smooth(0.1, 0.25, t) *
        (1 - smooth(0.82, 0.95, t));
      return o * (1 - cut);
    }
    default: // ovate
      return Math.pow(Math.sin(Math.PI * Math.pow(t, 0.72)), 0.85);
  }
}

/** Sample part p at (x, y) in its own frame; writes S. */
function sample(p: Part, x: number, y: number, texel: number) {
  const { L, W } = p;
  S.cov = 0;
  S.h = 0;
  S.tone = 1;
  const { r1, r2, r3 } = p;
  if (p.k === 0) {
    // strip: needle, twig, flat needle
    const t = x / L + 0.5;
    if (t < -0.02 || t > 1.02) return;
    const yc = p.bend * L * (1 - 4 * (t - 0.5) * (t - 0.5)) * 0.5;
    const yy = y - yc;
    let taper =
      p.form === 0
        ? Math.min(1, t / 0.1, (1 - t) / 0.18)
        : p.form === 2
          ? Math.pow(Math.max(0, Math.min(1, t / 0.05, (1 - t) / 0.3)), 0.7)
          : 1 - 0.35 * t;
    let node = 0;
    if (p.nodes)
      for (const n of p.nodes) {
        const g = Math.exp(-Math.pow(((t - n) * L) / (W * 0.9), 2));
        if (g > node) node = g;
      }
    taper *= 1 + 0.4 * node;
    const hw = Math.max((W / 2) * Math.max(0, taper), texel * 0.35);
    const d = Math.min(hw - Math.abs(yy), t * L, (1 - t) * L);
    const cov = aa(d, texel);
    if (cov <= 0) return;
    const q = Math.min(1, Math.abs(yy) / hw);
    const round = Math.sqrt(Math.max(0, 1 - q * q));
    let h: number, tone: number;
    if (p.form === 2) {
      // a flat needle: a low lens with a pale midline
      h = p.T * (0.55 + 0.45 * round);
      tone = (0.86 + 0.14 * round) * (1 + 0.1 * Math.exp(-((q / 0.22) ** 2)));
    } else if (p.form === 1) {
      h = p.T * round * (0.7 + 0.3 * (1 - 0.35 * t)) * (1 + 0.25 * node);
      // bark streaks along the twig, darker at the nodes
      tone =
        (0.72 + 0.28 * round) *
        (0.9 + 0.12 * Math.sin((yy / hw) * Math.PI * 2.5 + r1 * 6.3)) *
        (1 - 0.25 * node) *
        (0.94 + 0.12 * hash01(Math.floor((x / W) * 1.5) + 999, p.seed, 0, 5));
    } else {
      h = p.T * round;
      tone = 0.78 + 0.22 * round;
    }
    S.cov = cov;
    S.h = h;
    S.tone = tone;
    return;
  }
  if (p.k === 1) {
    // leaf blade (and stalk), or a heart-shaped leaflet (form 3)
    const t = x / L + 0.5;
    const yc = p.bend * L * (1 - 4 * (t - 0.5) * (t - 0.5)) * 0.5;
    const yy = y - yc;
    if (p.form !== 3 && t < 0.02 && t > -0.16) {
      const sw = Math.max(W * 0.045, texel * 0.7);
      const d = Math.min(sw - Math.abs(yy), (t + 0.16) * L);
      const cov = aa(d, texel);
      if (cov <= 0) return;
      S.cov = cov;
      S.h = p.T * 2.2;
      S.tone = 0.7;
      return;
    }
    let d: number, hwAt: number;
    if (p.form === 3) {
      // obcordate: two round lobes at the tip, a wedge to the base, the notch between them
      const xc = 0.12 * L,
        rc = 0.27 * W,
        yc2 = 0.25 * W;
      const d1 = rc - Math.hypot(x - xc, yy - yc2);
      const d2 = rc - Math.hypot(x - xc, yy + yc2);
      const tw = (x + 0.5 * L) / (xc + 0.5 * L);
      const hwW = tw > 0 ? 0.5 * W * Math.pow(Math.min(1, tw), 0.85) : 0;
      const dw = Math.min(hwW - Math.abs(yy), x + 0.5 * L, xc + 0.05 * W - x);
      d = Math.max(d1, d2, dw);
      hwAt = Math.max(hwW, 0.5 * W);
    } else {
      if (t <= 0 || t >= 1) return;
      const prof = leafProfile(p.form, t, p.extra || 4) * (0.92 + 0.08 * r1);
      hwAt = (W / 2) * prof;
      d = hwAt - Math.abs(yy);
    }
    const cov = aa(d, texel);
    if (cov <= 0) return;
    const sN = clamp01(Math.abs(yy) / Math.max(1e-9, W / 2));
    const rib = Math.exp(-Math.pow(yy / Math.max(W * 0.03, texel * 0.7), 2));
    const ph = t * (7 + 3 * r2) - sN * 1.1;
    const fr = ph - Math.floor(ph);
    const vein =
      p.form === 3
        ? 0
        : Math.exp(
            -Math.pow(
              (Math.min(fr, 1 - fr) * L) /
                (7 * Math.max(W * 0.012, texel * 0.5)),
              2,
            ),
          ) *
          smooth(0.05, 0.25, sN) *
          (1 - smooth(0.8, 1, sN));
    const rim = 1 - smooth(0, 0.25, d / Math.max(1e-9, W / 2));
    const blot = smooth(
      0.35,
      0.85,
      (0.5 + 0.5 * Math.sin(t * (7 + 4 * r1) + r2 * 6.3)) *
        (0.5 + 0.5 * Math.sin((yy / W) * (6 + 4 * r3) + r1 * 6.3)),
    );
    // a trefoil leaflet: a faint pale chevron across it
    const chev =
      p.form === 3
        ? Math.exp(-Math.pow((t - 0.42 - 0.35 * sN) / 0.06, 2)) * 0.12
        : 0;
    S.cov = cov;
    S.h =
      p.T +
      (p.form === 3 ? 0.3 : 0.8) * p.T * rib +
      p.cup * (W / 2) * sN * sN +
      p.curl * L * Math.pow(Math.max(0, t - 0.55) / 0.45, 2) -
      0.3 * p.T * vein;
    S.tone =
      (1 + 0.08 * rib - 0.07 * vein + chev) *
      (1 - 0.14 * rim * r3) *
      (1 - 0.18 * blot * (r2 - 0.3));
    return;
  }
  if (p.k === 2) {
    // polygon: a bark flake (fibres along it) or an outline of your own
    const pts = p.pts!;
    const d = -polygonSdf(x, y, pts);
    const cov = aa(d, texel);
    if (cov <= 0) return;
    const bevel = Math.max(texel * 1.5, Math.min(L, W) * 0.12);
    const b = smooth(0, bevel, d);
    const q = clamp01(Math.abs(y) / Math.max(1e-9, W / 2));
    // fibres: fine ridges along the flake, each its own tone
    const band =
      (y / Math.max(W * 0.07, texel * 2)) * 1 +
      0.6 * Math.sin(x / (L * 0.2) + r1 * 6);
    const bi = Math.floor(band);
    const bf = band - bi;
    const fib = Math.sin(Math.PI * bf);
    const bt = hash01(bi + 5000, p.seed, 0, 21);
    const prof = p.extra === 1 ? Math.sqrt(Math.max(0, b)) : 0.35 + 0.65 * b;
    S.cov = cov;
    S.h = p.T * prof + p.cup * (W / 2) * q * q + p.T * 0.22 * fib * b;
    S.tone = (0.82 + 0.18 * b) * (0.86 + 0.2 * bt) * (0.94 + 0.08 * fib);
    return;
  }
  if (p.k === 3) {
    // a small stone: a rounded lump, grainy
    const ax = (2 * x) / L,
      ay = (2 * y) / W;
    const rb = Math.hypot(ax, ay);
    const ang = Math.atan2(ay, ax);
    const kk =
      1 +
      0.07 * Math.sin(2 * ang + r1 * 6.28) +
      0.05 * Math.sin(3 * ang + r2 * 6.28) +
      0.03 * Math.sin(5 * ang + r3 * 6.28);
    const rr = rb / kk;
    const d = ((1 - rr) * Math.min(L, W)) / 2;
    const cov = aa(d, texel);
    if (cov <= 0) return;
    const dome = Math.sqrt(Math.max(0, 1 - Math.pow(Math.min(1, rr), 2.4)));
    const g = texel * 2;
    const speck = hash01(
      Math.floor(x / g) + 4096,
      Math.floor(y / g) + 4096,
      3,
      p.seed,
    );
    S.cov = cov;
    S.h = p.T * dome;
    S.tone = (0.84 + 0.16 * dome) * (0.93 + 0.12 * speck);
    return;
  }
  // cone: an ellipse of scales in two crossing spirals, dark gaps between
  const ax = (2 * x) / L,
    ay = (2 * y) / W;
  const rr = Math.hypot(ax, ay);
  const d = ((1 - rr) * Math.min(L, W)) / 2;
  const cov = aa(d, texel);
  if (cov <= 0) return;
  const dome = Math.sqrt(Math.max(0, 1 - Math.pow(Math.min(1, rr), 2.2)));
  const u = ax * 2.6 + ay * 1.6 + r1 * 3,
    v = ax * 2.6 - ay * 1.6 + r2 * 3;
  const fu = u - Math.floor(u),
    fv = v - Math.floor(v);
  const e = Math.min(fu, 1 - fu, fv, 1 - fv);
  const groove = 1 - smooth(0, 0.14, e);
  S.cov = cov;
  S.h = p.T * dome * (1 - 0.22 * groove);
  S.tone =
    (0.7 + 0.3 * dome) * (1 - 0.5 * groove) * (0.92 + 0.14 * Math.min(fu, fv));
}

/** The radius of a part from its centre (for the box it is drawn in), metres. */
function partReach(p: Part): [number, number] {
  if (p.k === 0 || p.k === 1)
    return [
      p.L * (p.k === 1 ? 0.68 : 0.52),
      p.W * 0.55 + Math.abs(p.bend) * p.L * 0.5,
    ];
  return [p.L * 0.55, p.W * 0.55];
}

// ---------------------------------------------------------------- pieces from a layer

interface Piece {
  cx: number;
  cy: number;
  ang: number;
  parts: Part[];
  /** Half length of the axis the piece rests along, metres. */
  axis: number;
  rigid: boolean;
  sink: number;
  lift: number;
  cross: number;
  col: RGB;
  rough: number;
  key: number;
  layer: number;
}

interface LayerPlan {
  name: string;
  spec: PieceLayer;
  n: number;
  sizes: V2;
  stage: number;
  top: number;
  build: (
    r: () => number,
    L: number,
    seed: number,
  ) => {
    parts: Part[];
    axis: number;
  };
  fresh: RGB[];
  rotted: RGB[] | null;
  age: V2;
  byDepth: boolean;
  vary: number;
  rough: V2;
  tilt: number;
  lift: V2;
  sink: number | null;
  rigid: boolean;
  follow: number;
  turn: V2;
}

const pick = (r: () => number, v: V2) => v[0] + (v[1] - v[0]) * r();

const DEF_SIZE: Record<PieceName, V2> = {
  needle: [10, 24],
  spray: [40, 110],
  leaf: [18, 45],
  twig: [40, 220],
  flake: [20, 70],
  cone: [16, 28],
  stone: [5, 30],
  trefoil: [14, 26],
};

const LEAF_WIDTH: Record<LeafOutline, V2> = {
  ovate: [0.42, 0.6],
  lance: [0.18, 0.3],
  round: [0.75, 0.95],
  heart: [0.9, 1.1],
  lobed: [0.5, 0.7],
};

function planLayer(
  l: PieceLayer,
  li: number,
  what: string,
): Omit<LayerPlan, "n"> & { density: number | null; count: number | null } {
  const isName =
    typeof l.piece === "string" &&
    (PIECES as readonly string[]).includes(l.piece);
  const own =
    !isName &&
    l.piece &&
    typeof l.piece === "object" &&
    Array.isArray((l.piece as { outline?: unknown }).outline)
      ? (l.piece as { outline: [number, number][]; profile?: "flat" | "dome" })
      : null;
  if (!isName && !own)
    throw new Error(
      `${what}: piece must be one of ${PIECES.join(", ")}, or { outline: [[x, y], ...] } (points in shares of length and width, -0.5..0.5); got ${JSON.stringify(l.piece)}`,
    );
  if (
    own &&
    (own.outline.length < 3 ||
      !own.outline.every(
        (p) =>
          Array.isArray(p) &&
          p.length === 2 &&
          p.every((v) => typeof v === "number"),
      ))
  )
    throw new Error(`${what}: an outline needs three or more [x, y] points`);
  const name = (isName ? l.piece : "outline") as PieceName | "outline";
  const sizes = range(
    l.size_mm,
    name === "outline" ? [20, 40] : DEF_SIZE[name],
    `${what} size_mm`,
  ).map((v) => v / 1000) as V2;
  if (!(sizes[0] > 0))
    throw new Error(`${what} size_mm must be above 0, e.g. size_mm: [10, 24]`);
  const widthMm =
    l.width_mm !== undefined
      ? (range(l.width_mm, [1, 1], `${what} width_mm`).map(
          (v) => v / 1000,
        ) as V2)
      : null;
  const thickMm =
    l.thickness_mm !== undefined
      ? (range(l.thickness_mm, [1, 1], `${what} thickness_mm`).map(
          (v) => v / 1000,
        ) as V2)
      : null;
  const bend = range(
    l.bend,
    name === "needle"
      ? [-0.08, 0.08]
      : name === "twig" || name === "spray"
        ? [-0.1, 0.1]
        : name === "leaf"
          ? [-0.06, 0.06]
          : [0, 0],
    `${what} bend`,
  );
  const cup = range(
    l.cup,
    name === "leaf"
      ? [0.12, 0.35]
      : name === "trefoil"
        ? [0.08, 0.2]
        : name === "flake"
          ? [0.04, 0.18]
          : [0, 0],
    `${what} cup`,
  );
  const curl = range(
    l.curl,
    name === "leaf" ? [0.02, 0.16] : [0, 0],
    `${what} curl`,
  );
  const outlines: LeafOutline[] = (
    Array.isArray(l.outline) ? l.outline : [l.outline ?? "ovate"]
  ) as LeafOutline[];
  for (const o of outlines)
    if (!(LEAF_OUTLINES as readonly string[]).includes(o))
      throw new Error(
        `${what}: outline "${o}" is not one of ${LEAF_OUTLINES.join(", ")}`,
      );
  const needleMm = range(l.needle_mm, [7, 16], `${what} needle_mm`).map(
    (v) => v / 1000,
  ) as V2;
  const needleW = range(
    l.needle_width_mm,
    [1.1, 1.7],
    `${what} needle_width_mm`,
  ).map((v) => v / 1000) as V2;
  const spacing = num(l.spacing_mm, 2.6, `${what} spacing_mm`, 0.5, 50) / 1000;
  const broken = num(l.broken, 0.15, `${what} broken`, 0, 0.95);
  const nodes = range(l.nodes, [1, 3], `${what} nodes`);
  const stubs = range(l.stubs, [0, 2], `${what} stubs`);
  const widthShare = range(
    l.width,
    name === "needle"
      ? [0.05, 0.08]
      : name === "twig"
        ? [0.03, 0.06]
        : name === "flake"
          ? [0.32, 0.6]
          : name === "cone"
            ? [0.62, 0.78]
            : name === "stone"
              ? [0.6, 0.95]
              : name === "trefoil"
                ? [0.95, 1.15]
                : [1, 1],
    `${what} width`,
  );
  const W = (r: () => number, L: number) =>
    widthMm ? pick(r, widthMm) : L * pick(r, widthShare);
  const T = (r: () => number, def: number) =>
    thickMm ? pick(r, thickMm) : def * (0.85 + 0.3 * r());
  const build = (r: () => number, L: number, seed: number) => {
    const parts: Part[] = [];
    switch (name) {
      case "needle": {
        const w = W(r, L);
        parts.push(
          part({
            k: 0,
            L,
            W: w,
            T: T(r, w * 0.6),
            form: 0,
            bend: pick(r, bend),
            seed,
          }),
        );
        return { parts, axis: L / 2 };
      }
      case "spray": {
        // a twiglet with flat needles in two ranks, shorter toward the tip, leaning forward
        const ws = Math.max(0.0006, L * 0.012);
        const b = pick(r, bend);
        parts.push(
          part({
            k: 0,
            L,
            W: ws,
            T: ws * 0.6,
            form: 1,
            bend: b,
            seed,
            tone: 0.92,
          }),
        );
        let side = r() < 0.5 ? 1 : -1;
        // each spray its own lean; a share of its needles has fallen off (broken)
        const lean = 45 + 35 * r();
        for (
          let s = 0.06 + r() * 0.03;
          s < 0.97;
          s += (spacing / L) * (0.8 + 0.4 * r())
        ) {
          side = -side;
          if (r() < broken) continue;
          const ln =
            pick(r, needleMm) *
            (1 - 0.45 * Math.pow(s, 1.5)) *
            (0.75 + 0.5 * r());
          const wn = pick(r, needleW);
          const ang = (side * ((lean + 14 * (r() - 0.5)) * Math.PI)) / 180;
          const sx = (s - 0.5) * L,
            sy = b * L * (1 - 4 * (s - 0.5) * (s - 0.5)) * 0.5;
          parts.push(
            part({
              k: 0,
              L: ln,
              W: wn,
              T: thickMm ? pick(r, thickMm) : 0.00045 + 0.0002 * r(),
              form: 2,
              ox: sx + Math.cos(ang) * ln * 0.48,
              oy: sy + Math.sin(ang) * ln * 0.48,
              a: ang,
              bend: (r() - 0.5) * 0.1,
              seed: seed * 31 + parts.length,
              tone: 0.9 + 0.2 * r(),
            }),
          );
        }
        return { parts, axis: L / 2 };
      }
      case "leaf": {
        const o = outlines[Math.floor(r() * outlines.length)];
        // ovate 0, lance 1, round 2, heart 3 (obcordate), lobed 4
        const form = LEAF_OUTLINES.indexOf(o);
        const w = widthMm
          ? pick(r, widthMm)
          : L * pick(r, l.width !== undefined ? widthShare : LEAF_WIDTH[o]);
        parts.push(
          part({
            k: 1,
            L,
            W: w,
            T: thickMm ? pick(r, thickMm) : 0.0004,
            form,
            cup: pick(r, cup),
            curl: pick(r, curl),
            bend: pick(r, bend),
            extra: 3 + Math.floor(r() * 3),
            seed,
          }),
        );
        return { parts, axis: L / 2 };
      }
      case "trefoil": {
        // three heart-shaped leaflets round a centre
        const lf = L * 0.5;
        const a0 = r() * Math.PI * 2;
        for (let k = 0; k < 3; k++) {
          const a = a0 + (k * 2 * Math.PI) / 3 + (r() - 0.5) * 0.4;
          const ll = lf * (0.9 + 0.2 * r());
          parts.push(
            part({
              k: 1,
              L: ll,
              W: ll * pick(r, widthShare),
              T: thickMm ? pick(r, thickMm) : 0.0004,
              form: 3,
              ox: Math.cos(a) * ll * 0.5,
              oy: Math.sin(a) * ll * 0.5,
              a,
              cup: pick(r, cup),
              seed: seed * 7 + k,
              tone: 0.95 + 0.1 * r(),
            }),
          );
        }
        return { parts, axis: lf * 0.6 };
      }
      case "twig": {
        const w = W(r, L);
        const b = pick(r, bend);
        const nn = Math.round(pick(r, nodes));
        const ns: number[] = [];
        for (let k = 0; k < nn; k++) ns.push(0.15 + 0.75 * r());
        parts.push(
          part({
            k: 0,
            L,
            W: w,
            T: T(r, w * 0.55),
            form: 1,
            bend: b,
            nodes: ns,
            seed,
          }),
        );
        const ss = Math.round(pick(r, stubs));
        for (let k = 0; k < ss; k++) {
          const s = 0.2 + 0.6 * r();
          const side = r() < 0.5 ? 1 : -1;
          const ang = (side * ((30 + 30 * r()) * Math.PI)) / 180;
          const ln = L * (0.1 + 0.22 * r());
          const sx = (s - 0.5) * L,
            sy = b * L * (1 - 4 * (s - 0.5) * (s - 0.5)) * 0.5;
          parts.push(
            part({
              k: 0,
              L: ln,
              W: w * 0.6,
              T: w * 0.6 * 0.55,
              form: 1,
              ox: sx + Math.cos(ang) * ln * 0.48,
              oy: sy + Math.sin(ang) * ln * 0.48,
              a: ang,
              seed: seed * 13 + k,
              tone: 0.95,
            }),
          );
        }
        return { parts, axis: L / 2 };
      }
      case "flake": {
        const w = W(r, L);
        const n = 6 + Math.floor(r() * 4);
        const pts: [number, number][] = [];
        for (let k = 0; k < n; k++) {
          const a = ((k + 0.35 * (r() - 0.5)) / n) * Math.PI * 2;
          const rr = 0.68 + 0.32 * r();
          pts.push([(Math.cos(a) * rr * L) / 2, (Math.sin(a) * rr * w) / 2]);
        }
        parts.push(
          part({
            k: 2,
            L,
            W: w,
            T: T(r, 0.0025),
            cup: pick(r, cup),
            pts,
            seed,
          }),
        );
        return { parts, axis: L / 2 };
      }
      case "cone": {
        const w = W(r, L);
        parts.push(part({ k: 4, L, W: w, T: T(r, w * 0.45), seed }));
        return { parts, axis: L / 2 };
      }
      case "stone": {
        const w = W(r, L);
        parts.push(part({ k: 3, L, W: w, T: T(r, w * 0.4), seed }));
        return { parts, axis: L / 3 };
      }
      default: {
        const w = W(r, L);
        const pts = own!.outline.map(
          ([px, py]) => [px * L, py * w] as [number, number],
        );
        parts.push(
          part({
            k: 2,
            L,
            W: w,
            T: T(r, 0.0015),
            cup: pick(r, cup),
            pts,
            seed,
            extra: own!.profile === "dome" ? 1 : 0,
          }),
        );
        return { parts, axis: L / 2 };
      }
    }
  };
  // colours
  const c = l.colours ?? "#7a4428";
  let fresh: RGB[], rotted: RGB[] | null;
  if (typeof c === "object" && !Array.isArray(c)) {
    fresh = stops(c.fresh, `${what} colours.fresh`);
    rotted =
      c.rotted !== undefined ? stops(c.rotted, `${what} colours.rotted`) : null;
  } else {
    fresh = stops(c, `${what} colours`);
    rotted = null;
  }
  const rigid =
    (l.rest ?? (name === "leaf" || name === "trefoil" ? "drape" : "rigid")) ===
    "rigid";
  return {
    name,
    spec: l,
    sizes,
    stage: num(l.stage, li, `${what} stage`, -1e6, 1e6),
    top: num(l.top, 0, `${what} top`, -1, 1),
    build,
    fresh,
    rotted,
    age: range(l.age, [0, 1], `${what} age`),
    byDepth: l.age_by_depth !== false,
    vary: num(l.vary, 0.12, `${what} vary`, 0, 1),
    rough: range(l.roughness, [0.75, 0.9], `${what} roughness`),
    tilt: num(l.tilt, 6, `${what} tilt`, 0, 80),
    lift: range(
      l.lift_mm,
      name === "trefoil" ? [3, 9] : [0, 0],
      `${what} lift_mm`,
    ).map((v) => v / 1000) as V2,
    sink:
      l.sink_mm !== undefined
        ? num(l.sink_mm, 0, `${what} sink_mm`, 0, 100) / 1000
        : null,
    rigid,
    follow: num(l.cluster, 0.7, `${what} cluster`, -1, 1),
    turn: range(l.turn, [0, 360], `${what} turn`),
    density:
      l.density !== undefined
        ? num(l.density, 0, `${what} density`, 0, 1e7)
        : null,
    count:
      l.count !== undefined
        ? Math.round(num(l.count, 0, `${what} count`, 0, 4e6))
        : null,
  };
}

// ---------------------------------------------------------------- filters

/** The largest value within r texels along rows then columns (a square), wrapped: van Herk / Gil-Werman, O(1) a texel. */
export function maxSquareWrap(
  src: Float32Array,
  w: number,
  h: number,
  r: number,
): Float32Array {
  const out = new Float32Array(w * h);
  const tmp = new Float32Array(w * h);
  const line = (
    get: (i: number) => number,
    n: number,
    put: (i: number, v: number) => void,
  ) => {
    const k = 2 * r + 1;
    const m = n + 2 * r;
    const ext = new Float32Array(m);
    for (let i = 0; i < m; i++) ext[i] = get(wrapi(i - r, n));
    const g = new Float32Array(m),
      hh = new Float32Array(m);
    for (let i = 0; i < m; i++)
      g[i] = i % k === 0 ? ext[i] : Math.max(g[i - 1], ext[i]);
    for (let i = m - 1; i >= 0; i--)
      hh[i] =
        i === m - 1 || (i + 1) % k === 0 ? ext[i] : Math.max(hh[i + 1], ext[i]);
    for (let i = 0; i < n; i++) put(i, Math.max(hh[i], g[i + k - 1]));
  };
  if (r < 1) return Float32Array.from(src);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    line(
      (i) => src[row + i],
      w,
      (i, v) => (tmp[row + i] = v),
    );
  }
  for (let x = 0; x < w; x++)
    line(
      (i) => tmp[i * w + x],
      h,
      (i, v) => (out[i * w + x] = v),
    );
  return out;
}

// ---------------------------------------------------------------- the kind

export interface PiecesOut {
  placed: number;
  parts: number;
  cover: Float32Array;
  line: string;
  ms: number;
  perLayer: { name: string; placed: number; perM2: number }[];
}

/** Throw the stated layers of pieces onto the field; returns the reply line and the cover. */
export function throwPieces(
  f: TileField,
  spec: PiecesSpec,
  seed: number,
  mask: Float32Array | null,
  what = "pieces",
): PiecesOut {
  const t0 = performance.now();
  if (!Array.isArray(spec.layers) || !spec.layers.length)
    throw new Error(
      `${what}: needs layers: [{ piece: "needle", density: 20000, size_mm: [10, 22], colours: ["#a04a28", "#5a2a1a"] }, ...]`,
    );
  const area = f.size[0] * f.size[1];
  const minTile = Math.min(f.size[0], f.size[1]);
  // cluster field: periodic noise, its quantiles for the bare share
  const cl = spec.cluster ?? {};
  const cScale =
    num(
      cl.scale_mm,
      Math.min(600, (minTile * 1000) / 3),
      `${what} cluster.scale_mm`,
      5,
      1e5,
    ) / 1000;
  if (cScale > minTile / 3 + 1e-9)
    throw new Error(
      `${what}: cluster scale_mm ${Math.round(cScale * 1000)} leaves fewer than three drifts across the ${minTile} m tile (they would show as a grid); use at most ${Math.floor((minTile / 3) * 1000)}`,
    );
  const stretch = num(cl.stretch, 1, `${what} cluster.stretch`, 1, 20);
  const bare = num(cl.bare, 0, `${what} cluster.bare`, 0, 0.9);
  const cSeed = (cl.seed ?? seed) + 4441;
  const CL = lattice(
    f.size,
    cScale * Math.sqrt(stretch),
    cScale / Math.sqrt(stretch),
    num(cl.angle, 0, `${what} cluster.angle`, -360, 360),
  );
  const fieldAt = (x: number, y: number) =>
    clamp01(
      0.5 + 0.8 * lnoise(CL, x / f.size[0], y / f.size[1], cSeed, 3, 0.5),
    );
  const G = 96;
  const grid = new Float32Array(G * G);
  for (let j = 0; j < G; j++)
    for (let i = 0; i < G; i++)
      grid[j * G + i] = fieldAt(
        ((i + 0.5) / G) * f.size[0],
        ((j + 0.5) / G) * f.size[1],
      );
  const sorted = Float32Array.from(grid).sort();
  const q = (p: number) =>
    sorted[
      Math.min(sorted.length - 1, Math.max(0, Math.floor(p * sorted.length)))
    ];
  const lo = q(bare),
    hi = q(Math.min(0.98, bare + 0.4));
  const accept = (v: number, follow: number) => {
    const s =
      follow >= 0
        ? smooth(lo, hi, v)
        : 1 - smooth(q(Math.max(0, 1 - bare - 0.4)), q(1 - bare), v);
    return 1 - Math.abs(follow) + Math.abs(follow) * s;
  };
  // plans and counts
  const plans: LayerPlan[] = spec.layers.map((l, li) => {
    const p = planLayer(
      l,
      li,
      `${what} layer ${li}${l.id ? ` "${l.id}"` : ""}`,
    );
    if (p.sizes[1] > minTile / 2)
      throw new Error(
        `${what} layer ${li}: size_mm ${Math.round(p.sizes[1] * 1000)} is over half the tile (${Math.round(minTile * 500)} mm); make the tile larger or the pieces smaller`,
      );
    let meanAcc = 0;
    for (let i = 0; i < grid.length; i++) meanAcc += accept(grid[i], p.follow);
    meanAcc /= grid.length;
    const want = p.count ?? Math.round((p.density ?? 1000) * area);
    const n =
      mask || p.follow ? Math.round(want / Math.max(0.05, meanAcc)) : want;
    return { ...p, n };
  });
  const total = plans.reduce((s, p) => s + p.n, 0);
  if (total > 4000000)
    throw new Error(
      `${what}: ${total} pieces to try is over 4 000 000; state fewer (density) or a smaller tile`,
    );
  const r = rng(seed);
  // pieces, by stage
  const stages = [...new Set(plans.map((p) => p.stage))].sort((a, b) => a - b);
  const soft = num(spec.soft_mm, 0.15, `${what} soft_mm`, 0, 50) / 1000;
  const cover = new Float32Array(f.w * f.h);
  const placedBy = new Array(plans.length).fill(0);
  let placed = 0,
    partsDrawn = 0;
  const texel = Math.min(f.tx, f.ty);
  const { w, h, tx, ty } = f;
  const H = f.height,
    C = f.colour,
    R = f.rough;
  for (const st of stages) {
    const list: Piece[] = [];
    plans.forEach((p, li) => {
      if (p.stage !== st) return;
      for (let k = 0; k < p.n; k++) {
        const cx = r() * f.size[0],
          cy = r() * f.size[1];
        const a = p.follow ? accept(fieldAt(cx, cy), p.follow) : 1;
        const m = mask
          ? sampleWrap(mask, w, h, cx / tx - 0.5, cy / ty - 0.5)
          : 1;
        const rr = r();
        if (rr > a * m) continue;
        const L = pick(r, p.sizes);
        const ps = (seed * 7919 + li * 1000003 + k) | 0;
        const built = p.build(r, L, ps);
        const ang =
          ((p.turn[0] + (p.turn[1] - p.turn[0]) * r()) * Math.PI) / 180;
        const thick = built.parts[0].T;
        list.push({
          cx,
          cy,
          ang,
          parts: built.parts,
          axis: built.axis,
          rigid: p.rigid,
          sink: p.sink ?? thick * 0.2,
          lift: pick(r, p.lift),
          cross: Math.tan((p.tilt * (r() * 2 - 1) * Math.PI) / 180),
          col: [0, 0, 0],
          rough: pick(r, p.rough),
          key: r() + p.top,
          layer: li,
        });
      }
    });
    // the stream: mixed layers lean by `top`; position in the stream sets the age (deeper, older)
    list.sort((a, b) => a.key - b.key);
    const n = list.length;
    list.forEach((pc, i) => {
      const p = plans[pc.layer];
      const depth = n > 1 ? i / (n - 1) : 1; // 0 first thrown (deepest), 1 last (top)
      let age = p.byDepth
        ? p.age[1] +
          (p.age[0] - p.age[1]) * depth +
          (r() - 0.5) * 0.35 * (p.age[1] - p.age[0])
        : pick(r, p.age);
      age = clamp01(age);
      const at = (stopsList: RGB[]) =>
        stopsList.length > 1
          ? ramp(
              stopsList,
              (Math.floor(r() * stopsList.length) + (r() - 0.5) * 0.6) /
                (stopsList.length - 1),
            )
          : stopsList[0];
      const cf = at(p.fresh);
      const c: RGB = p.rotted
        ? (() => {
            const cr = at(p.rotted!);
            return [
              cf[0] + (cr[0] - cf[0]) * age,
              cf[1] + (cr[1] - cf[1]) * age,
              cf[2] + (cr[2] - cf[2]) * age,
            ];
          })()
        : cf;
      const tone = 1 + p.vary * (r() * 2 - 1);
      pc.col = [
        clamp01(c[0] * tone),
        clamp01(c[1] * tone),
        clamp01(c[2] * tone),
      ];
      partsDrawn += drawPiece(pc);
      placed++;
      placedBy[pc.layer]++;
    });
  }

  function drawPiece(pc: Piece): number {
    // rest: the current heights under points along the axis (about two texels apart, 5 to 41); the
    // upper hull's segment over the centre is the line a stiff piece lies on (a soft one also
    // follows the pile down)
    const ca = Math.cos(pc.ang),
      sa = Math.sin(pc.ang);
    const half = Math.max(
      2,
      Math.min(20, Math.round((pc.axis * 0.92) / (2 * texel))),
    );
    const ns = 2 * half + 1;
    const ss: number[] = [];
    for (let q = -half; q <= half; q++) ss.push((q / half) * pc.axis * 0.92);
    const zs = ss.map((s) =>
      sampleWrap(
        H,
        w,
        h,
        (pc.cx + ca * s) / tx - 0.5,
        (pc.cy + sa * s) / ty - 0.5,
      ),
    );
    const hull: number[] = [];
    for (let i = 0; i < ns; i++) {
      while (hull.length >= 2) {
        const a = hull[hull.length - 2],
          b = hull[hull.length - 1];
        const cross =
          (ss[b] - ss[a]) * (zs[i] - zs[a]) - (zs[b] - zs[a]) * (ss[i] - ss[a]);
        if (cross >= 0) hull.pop();
        else break;
      }
      hull.push(i);
    }
    let A = zs[half],
      B = 0;
    for (let k = 0; k + 1 < hull.length; k++) {
      const a = hull[k],
        b = hull[k + 1];
      if (ss[a] <= 0 && ss[b] >= 0) {
        B = (zs[b] - zs[a]) / (ss[b] - ss[a] || 1e-9);
        A = zs[a] - B * ss[a];
        break;
      }
    }
    B = Math.max(-1.2, Math.min(1.2, B));
    const base0 = A - pc.sink + pc.lift;
    let drawn = 0;
    for (const p of pc.parts) {
      const pa = pc.ang + p.a;
      const c = Math.cos(pa),
        s = Math.sin(pa);
      const pcx = pc.cx + ca * p.ox - sa * p.oy,
        pcy = pc.cy + sa * p.ox + ca * p.oy;
      const [hl0, hw0] = partReach(p);
      const hl = hl0 + texel,
        hw = hw0 + texel;
      const ey = Math.abs(s) * hl + Math.abs(c) * hw;
      const y0 = Math.floor((pcy - ey) / ty - 0.5),
        y1 = Math.ceil((pcy + ey) / ty - 0.5);
      for (let iy = y0; iy <= y1; iy++) {
        const dy = (iy + 0.5) * ty - pcy;
        // the row's x interval inside the part's turned box
        let xa = -Infinity,
          xb = Infinity;
        if (Math.abs(c) > 1e-9) {
          const u0 = (-hl - dy * s) / c,
            u1 = (hl - dy * s) / c;
          xa = Math.max(xa, Math.min(u0, u1));
          xb = Math.min(xb, Math.max(u0, u1));
        } else if (Math.abs(dy * s) > hl) continue;
        if (Math.abs(s) > 1e-9) {
          const v0 = (dy * c - hw) / s,
            v1 = (dy * c + hw) / s;
          xa = Math.max(xa, Math.min(v0, v1));
          xb = Math.min(xb, Math.max(v0, v1));
        } else if (Math.abs(dy * c) > hw) continue;
        if (!(xb >= xa)) continue;
        const ix0 = Math.ceil((pcx + xa) / tx - 0.5),
          ix1 = Math.floor((pcx + xb) / tx - 0.5);
        const wy = wrapi(iy, h) * w;
        const wyRel = (iy + 0.5) * ty - pc.cy;
        for (let ix = ix0; ix <= ix1; ix++) {
          const dx = (ix + 0.5) * tx - pcx;
          sample(p, dx * c + dy * s, -dx * s + dy * c, texel);
          if (S.cov <= 0) continue;
          const i = wy + wrapi(ix, w);
          const wxRel = (ix + 0.5) * tx - pc.cx;
          const along = wxRel * ca + wyRel * sa,
            across = -wxRel * sa + wyRel * ca;
          let base = base0 + B * along + pc.cross * across;
          const cur = H[i];
          if (!pc.rigid) base = Math.min(base, cur - pc.sink + pc.lift);
          const hs = base + p.z + S.h;
          const k = S.cov * smooth(-soft, soft, hs - cur);
          if (k <= 0) continue;
          H[i] = cur + (Math.max(cur, hs) - cur) * k;
          const tn = S.tone * p.tone;
          C[i * 3] += (pc.col[0] * tn - C[i * 3]) * k;
          C[i * 3 + 1] += (pc.col[1] * tn - C[i * 3 + 1]) * k;
          C[i * 3 + 2] += (pc.col[2] * tn - C[i * 3 + 2]) * k;
          R[i] += (pc.rough - R[i]) * k;
          if (k > cover[i]) cover[i] = k;
        }
      }
      drawn++;
    }
    return drawn;
  }

  // contact shadow and gap tint from the stacked heights
  const notes: string[] = [];
  const n = w * h;
  const sh = spec.shadow === false ? null : (spec.shadow ?? {});
  if (sh) {
    const reach =
      num(sh.reach_mm, 1.5, `${what} shadow.reach_mm`, 0.1, 100) / 1000;
    const strength = num(sh.strength, 0.3, `${what} shadow.strength`, 0, 1);
    const rp = Math.max(1, Math.round(reach / texel));
    const D = maxSquareWrap(H, w, h, rp);
    const depth = Math.max(0.0008, reach * 0.8);
    for (let i = 0; i < n; i++) {
      const d = D[i] - H[i];
      if (!(d > 0)) continue;
      const k = 1 - strength * smooth(0, depth, d);
      C[i * 3] *= k;
      C[i * 3 + 1] *= k;
      C[i * 3 + 2] *= k;
    }
    notes.push(
      `contact shadow ${fmm(rp * texel)} out at ${Math.round(strength * 100)} %`,
    );
  }
  const gp = spec.gap === false ? null : (spec.gap ?? {});
  if (gp) {
    const reach = num(gp.reach_mm, 4, `${what} gap.reach_mm`, 0.1, 200) / 1000;
    const depth = num(gp.depth_mm, 5, `${what} gap.depth_mm`, 0.1, 500) / 1000;
    const strength = num(gp.strength, 0.55, `${what} gap.strength`, 0, 1);
    let gc: RGB;
    if (gp.colour) gc = stops(gp.colour, `${what} gap.colour`)[0];
    else {
      // the darkest rotted (or fresh) colour stated, halved
      let best: RGB = [0.2, 0.1, 0.06],
        bl = Infinity;
      for (const p of plans)
        for (const c of p.rotted ?? p.fresh) {
          const l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
          if (l < bl) {
            bl = l;
            best = c;
          }
        }
      gc = [best[0] * 0.5, best[1] * 0.5, best[2] * 0.5];
    }
    const rp = Math.max(1, Math.round(reach / texel));
    const D = maxSquareWrap(H, w, h, rp);
    for (let i = 0; i < n; i++) {
      const d = D[i] - H[i];
      if (!(d > 0)) continue;
      const k = strength * smooth(0, depth, d);
      C[i * 3] += (gc[0] - C[i * 3]) * k;
      C[i * 3 + 1] += (gc[1] - C[i * 3 + 1]) * k;
      C[i * 3 + 2] += (gc[2] - C[i * 3 + 2]) * k;
    }
    notes.push(
      `gap tint ${fmm(rp * texel)} round, full at ${fmm(depth)} deep, ${Math.round(strength * 100)} %`,
    );
  }
  let mean = 0,
    hmin = Infinity,
    hmax = -Infinity;
  for (let i = 0; i < n; i++) {
    mean += H[i];
    if (H[i] < hmin) hmin = H[i];
    if (H[i] > hmax) hmax = H[i];
  }
  mean /= n;
  const ms = performance.now() - t0;
  const perLayer = plans.map((p, i) => ({
    name: p.spec.id ?? p.name,
    placed: placedBy[i],
    perM2: placedBy[i] / area,
  }));
  const fmtN = (v: number) =>
    v >= 10000 ? `${Math.round(v / 1000)} 000` : `${Math.round(v)}`;
  const line = `${placed} pieces (${partsDrawn} parts) in ${plans.length} layers: ${perLayer
    .map(
      (p, i) =>
        `${p.name} ${placedBy[i]} (${fmtN(p.perM2)} a m2, ${fmm(plans[i].sizes[0])} to ${fmm(plans[i].sizes[1])})`,
    )
    .join(
      ", ",
    )}; pile ${fmm(hmin)} to ${fmm(hmax)}, mean ${fmm(mean)}; drifts ${Math.round(cScale * 1000)} mm${stretch > 1 ? ` x ${stretch} long` : ""}, ${Math.round(bare * 100)} % bare; ${notes.join("; ")}; ${Math.round(placed / Math.max(0.001, ms / 1000))} pieces a second; wrapped, seed ${seed}`;
  return { placed, parts: partsDrawn, cover, line, ms, perLayer };
}

registerKind(
  "pieces",
  (f: TileField, l: TileLayer, ctx: LayerContext) => {
    const out = throwPieces(
      f,
      l as unknown as PiecesSpec,
      ctx.seed,
      ctx.mask,
      `pieces "${l.id}"`,
    );
    return { line: out.line, cover: out.cover };
  },
  `{ id: "litter", kind: "pieces", cluster: { scale_mm: 500, bare: 0.04 }, layers: [{ piece: "needle", density: 20000, size_mm: [10, 22], colours: { fresh: ["#b4582e", "#c46c3a"], rotted: ["#5a2a1a", "#3e1c12"] } }, { piece: "spray", density: 600, size_mm: [40, 100], colours: ["#a04a28", "#c0683a"] }, { piece: "leaf", outline: ["ovate", "round"], density: 200, size_mm: [20, 45], colours: ["#a0582e", "#7a4026"] }] }`,
);
