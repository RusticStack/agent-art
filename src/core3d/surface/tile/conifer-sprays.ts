// Conifer spray atlas: square cells of one size in metres, each a foliage spray drawn with the tile
// shapes (twigs, needles, small leaves), root at the bottom middle, tip at the top. Green kinds
// (flat fans, two-ranked fronds, plumes, hanging sprays, lit tips, layered fans), dead kinds (rust
// needles, bare grey twigs), far kinds (a whole branch shelf, a ragged mass: one card stands for
// many sprays) and two leafy kinds for shrubs. Colour with alpha, normal and roughness.
//
// Alpha for a cut-out read through mips: each needle's edge is antialiased over a texel (alpha to
// coverage reads it as partial cover), and the gaps between needles inside a spray's outline carry
// an alpha just under the cut-off, invisible at full size; when the mips average needles and gaps
// together, the mean stays over the cut-off, so a spray keeps its cover at a distance instead of
// thinning to nothing. The reply states the cover kept at each mip (box filter, as GPUs make them).
// The colour of the empty texels is the nearest needle's (no dark halo in the mips).
import {
  clamp01,
  hex,
  makeField,
  makeGrid,
  ramp,
  rng,
  type TileField,
  type V2,
} from "./field.ts";
import { encodePng } from "./png.ts";
import { stamp, type ShapeInstance, type ShapeName } from "./shapes.ts";

export const SPRAY_KINDS = [
  "fan",
  "frond",
  "plume",
  "hanging",
  "tip",
  "layered",
  "dead",
  "dead_bare",
  "far_shelf",
  "far_mass",
  "leaves",
  "leaves_small",
] as const;
export type SprayKind = (typeof SPRAY_KINDS)[number];

/** What each kind is for, said in the reply and the help. */
export const SPRAY_ROLE: Record<SprayKind, "green" | "dead" | "far" | "leafy"> =
  {
    fan: "green",
    frond: "green",
    plume: "green",
    hanging: "green",
    tip: "green",
    layered: "green",
    dead: "dead",
    dead_bare: "dead",
    far_shelf: "far",
    far_mass: "far",
    leaves: "leafy",
    leaves_small: "leafy",
  };

export interface SprayAtlasDoc {
  /** Atlas side, texels (default 4096). */
  resolution?: number;
  /** Side of one cell, metres (default 0.7): the size of a spray card at scale 1. */
  cell_m?: number;
  /** Kinds in cell order (default every kind once, in SPRAY_KINDS order). */
  kinds?: SprayKind[];
  /** Needle colours, dark to light (default deep to yellow-green). */
  colours?: string[];
  /** Lit new growth at the tips. */
  tips?: string;
  /** Dead needles. */
  dead?: string[];
  /** Twig bark. */
  twig?: string;
  /** Alpha cut-off the material will use (default 0.5). */
  cutoff?: number;
  seed?: number;
}

export interface SprayCell {
  kind: SprayKind;
  /** Rectangle in UV, v down the picture as the PNG: u0, v0, u1, v1. */
  uv: [number, number, number, number];
  /** Share of the cell's texels covered at full size. */
  cover: number;
}

export interface SprayAtlasResult {
  w: number;
  cols: number;
  rows: number;
  cell_m: number;
  texelsPerMetre: number;
  cutoff: number;
  cells: SprayCell[];
  /** Cover over the cut-off at each mip as a share of the cover at full size (box filter), worst cell. */
  mipCover: number[];
  png: { base: Buffer; normal: Buffer };
  rgba: Uint8Array;
  ms: number;
  lines: string[];
}

/** Cells in rows of `cols`: the cell layout for a list of kinds (the card tool reads the same). */
export function sprayLayout(n: number): { cols: number; rows: number } {
  const cols = Math.ceil(Math.sqrt(n));
  return { cols, rows: Math.ceil(n / cols) };
}

/** UV rectangle of cell i (v down the picture). */
export function sprayCellUv(
  i: number,
  n: number,
): [number, number, number, number] {
  const { cols } = sprayLayout(n);
  const side = cols; // a square atlas of cols x cols cells (rows may leave a band empty)
  const cx = i % cols,
    cy = Math.floor(i / cols);
  return [cx / side, cy / side, (cx + 1) / side, (cy + 1) / side];
}

type C3 = [number, number, number];

/** Draw one spray into its own field (y down, root at the bottom middle). */
function drawSpray(
  kind: SprayKind,
  f: TileField,
  seed: number,
  pal: { green: C3[]; tip: C3; dead: C3[]; twig: C3 },
): void {
  const S = f.size[0];
  const r = rng(seed);
  const texel = Math.min(f.tx, f.ty);
  const target = {
    field: f,
    wrap: false,
    cover: new Float32Array(f.w * f.h),
    alpha: true,
  };
  let k = 0;
  const put = (
    shape: ShapeName,
    root: V2,
    angle: number,
    L: number,
    W: number,
    colour: C3,
    level: number,
    extra: Partial<ShapeInstance> = {},
  ) => {
    const s: ShapeInstance = {
      shape,
      L,
      W: Math.max(W, texel * 1.1),
      thick: shape === "leaf" ? 0.0008 : Math.max(W, texel) * 0.5,
      cup: 0,
      curl: 0,
      bend: 0,
      slopeX: 0,
      slopeY: 0,
      seed: (seed * 7919 + k++) | 0,
      rag: 0,
      ...extra,
    };
    stamp(
      target,
      s,
      root[0] + (Math.cos(angle) * L) / 2,
      root[1] + (Math.sin(angle) * L) / 2,
      angle,
      level,
      colour,
      shape === "leaf" ? 0.55 : 0.75,
      0.0002,
    );
  };
  const shade = (c: C3, t: number): C3 => [
    clamp01(c[0] * t),
    clamp01(c[1] * t),
    clamp01(c[2] * t),
  ];
  const mix = (a: C3, b: C3, t: number): C3 => [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
  const up = -Math.PI / 2;
  /** A bowed line from p at angle a, n steps: its points. */
  const line = (p: V2, a: number, len: number, bow: number, n: number) => {
    const pts: V2[] = [p];
    let q = p,
      an = a;
    for (let i = 0; i < n; i++) {
      an += bow / n;
      q = [q[0] + (Math.cos(an) * len) / n, q[1] + (Math.sin(an) * len) / n];
      pts.push(q);
    }
    return pts;
  };
  const at = (pts: V2[], t: number): { p: V2; a: number } => {
    const n = pts.length - 1;
    const i = Math.min(n - 1, Math.max(0, Math.floor(t * n)));
    const u = t * n - i;
    const [a, b] = [pts[i], pts[i + 1]];
    return {
      p: [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u],
      a: Math.atan2(b[1] - a[1], b[0] - a[0]),
    };
  };
  const stem = (pts: V2[], w0: number, w1: number, col: C3, level = 0) => {
    for (let i = 0; i + 1 < pts.length; i++) {
      const [a, b] = [pts[i], pts[i + 1]];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const w = w0 + ((w1 - w0) * i) / Math.max(1, pts.length - 2);
      put(
        "twig",
        a,
        Math.atan2(b[1] - a[1], b[0] - a[0]),
        L * 1.2,
        w,
        col,
        level,
      );
    }
  };
  const dead = SPRAY_ROLE[kind] === "dead";
  const needleCol = (u: number, inner: number): C3 => {
    if (dead) {
      const c = ramp(pal.dead, r());
      return shade(c, 0.85 + 0.3 * r());
    }
    const c = ramp(pal.green, clamp01(0.15 + 0.6 * r() - 0.3 * inner));
    // new growth: the outer ends of each twiglet go lighter and yellower
    const lit = clamp01((u - 0.62) / 0.38) * (0.55 + 0.45 * r());
    return shade(mix(c, pal.tip, lit * 0.75), 0.88 + 0.24 * r());
  };
  /** Needles along a twiglet, both sides, two-ranked, shorter toward its tip. */
  const clothe = (
    pts: V2[],
    len: number,
    nl: number,
    angle: number,
    inner: number,
    level: number,
    o: { scale?: boolean; sparse?: number; droop?: number } = {},
  ) => {
    const step = o.scale ? nl * 0.22 : nl * 0.2;
    const n = Math.max(2, Math.round(len / step));
    for (let j = 0; j < n; j++) {
      const u = (j + 0.4) / n;
      if (o.sparse && r() < o.sparse) continue;
      const { p, a } = at(pts, u);
      for (const side of [-1, 1]) {
        const L = nl * (1 - 0.45 * u) * (0.8 + 0.4 * r());
        const ang = a + side * (angle + (r() - 0.5) * 0.35) + (o.droop ?? 0);
        put(
          "needle",
          p,
          ang,
          o.scale ? L * 0.7 : L,
          o.scale ? L * 0.34 : Math.max(L * 0.11, texel * 1.4),
          needleCol(u, inner),
          level + 0.00002 * j,
          { bend: (r() - 0.5) * 0.15 },
        );
      }
      // the twiglet's own tip
      if (j === n - 1)
        put("needle", p, a, nl * 0.5, nl * 0.1, needleCol(1, inner), level);
    }
  };
  const base: V2 = [S / 2, S - texel * 3];
  const tw = pal.twig;
  if (kind === "leaves" || kind === "leaves_small") {
    // a thin woody stem with side stems, each carrying separate small leaves
    const small = kind === "leaves_small";
    const main = line(base, up + (r() - 0.5) * 0.2, S * 0.9, (r() - 0.5) * 0.4, 14);
    stem(main, S * 0.012, S * 0.005, tw);
    const sides = small ? 9 : 6;
    for (let i = 0; i < sides; i++) {
      const t = 0.15 + (0.8 * i) / sides;
      const { p, a } = at(main, t);
      const side = i % 2 ? 1 : -1;
      const sl = S * (0.34 - 0.2 * t) * (0.8 + 0.4 * r());
      const sp = line(p, a + side * (0.7 + 0.3 * r()), sl, side * 0.3, 6);
      stem(sp, S * 0.006, S * 0.003, tw, 0.0001);
      const nlv = small ? 7 : 5;
      for (let j = 0; j < nlv; j++) {
        const u = 0.2 + (0.8 * j) / nlv;
        const q = at(sp, u);
        const s2 = j % 2 ? 1 : -1;
        const L = S * (small ? 0.06 : 0.1) * (0.8 + 0.4 * r());
        put(
          "leaf",
          q.p,
          q.a + s2 * (0.6 + 0.5 * r()),
          L,
          L * (0.5 + 0.1 * r()),
          needleCol(u * 0.8, 0.2),
          0.001 + 0.0002 * j,
          { cup: 0.12, bend: (r() - 0.5) * 0.15 },
        );
      }
      const e = at(sp, 1);
      put("leaf", e.p, e.a, S * 0.08, S * 0.045, needleCol(0.9, 0), 0.0012, {
        cup: 0.1,
      });
    }
    return;
  }
  if (kind === "far_shelf" || kind === "far_mass") {
    // one card for a whole branch section: many small sprays overlapping along drooping arcs
    const shelf = kind === "far_shelf";
    const arcs = shelf ? 5 : 9;
    for (let i = 0; i < arcs; i++) {
      const x0 = shelf
        ? S * (0.5 + (r() - 0.5) * 0.15)
        : S * (0.5 + (r() - 0.5) * 0.3);
      const y0 = shelf ? S * (0.95 - 0.05 * i) : S * (0.9 - 0.06 * i);
      const a0 = up + (r() - 0.5) * (shelf ? 1.6 : 2.4);
      const main = line([x0, y0], a0, S * (shelf ? 0.55 : 0.4), (r() - 0.5) * 0.8, 10);
      stem(main, S * 0.008, S * 0.004, tw);
      const n = shelf ? 12 : 9;
      for (let j = 0; j < n; j++) {
        const t = 0.1 + (0.88 * j) / n;
        const { p, a } = at(main, t);
        for (const side of [-1, 1]) {
          const sl = S * 0.15 * (1 - 0.5 * t) * (0.8 + 0.4 * r());
          const sp = line(p, a + side * 0.9, sl, side * 0.5 + 0.3, 4);
          clothe(sp, sl, S * 0.045, 0.9, 0.3 + 0.4 * r(), 0.0005 + 0.0001 * i);
        }
      }
    }
    return;
  }
  // a needle spray: a main axis, side twiglets (and their own twiglets), needles all along
  const shape: Record<
    string,
    {
      len: number;
      bow: number;
      sides: number;
      sideLen: number;
      sideAng: number;
      tert: number;
      nl: number;
      scale?: boolean;
      sparse?: number;
      hang?: number;
    }
  > = {
    fan: { len: 0.8, bow: 0.3, sides: 11, sideLen: 0.52, sideAng: 0.85, tert: 4, nl: 0.03, scale: true },
    frond: { len: 0.9, bow: 0.2, sides: 16, sideLen: 0.38, sideAng: 1.0, tert: 1, nl: 0.04 },
    plume: { len: 0.92, bow: 0.45, sides: 16, sideLen: 0.34, sideAng: 0.75, tert: 3, nl: 0.032 },
    hanging: { len: 0.9, bow: 0.1, sides: 13, sideLen: 0.42, sideAng: 0.6, tert: 3, nl: 0.034, hang: 0.6 },
    tip: { len: 0.7, bow: 0.15, sides: 9, sideLen: 0.34, sideAng: 0.8, tert: 2, nl: 0.034 },
    layered: { len: 0.85, bow: 0.25, sides: 13, sideLen: 0.54, sideAng: 0.9, tert: 4, nl: 0.03 },
    dead: { len: 0.8, bow: 0.3, sides: 10, sideLen: 0.34, sideAng: 0.9, tert: 3, nl: 0.03, sparse: 0.4 },
    dead_bare: { len: 0.85, bow: 0.4, sides: 9, sideLen: 0.36, sideAng: 0.8, tert: 3, nl: 0.022, sparse: 0.88 },
  };
  const sh = shape[kind];
  const main = line(base, up + (r() - 0.5) * 0.15, S * sh.len, (r() - 0.5) * sh.bow, 16);
  stem(main, S * 0.014, S * 0.004, dead ? shade(tw, 1.25) : tw);
  clothe(main, S * sh.len, S * sh.nl, 0.9, 0.6, 0.0004, { sparse: sh.sparse, scale: sh.scale });
  for (let i = 0; i < sh.sides; i++) {
    const t = 0.1 + (0.84 * i) / sh.sides;
    const { p, a } = at(main, t);
    const side = i % 2 ? 1 : -1;
    // ovate outline: longest a third of the way up, short at the root and the tip
    const env = Math.sin(Math.PI * Math.pow(t, 0.75)) * 0.85 + 0.15;
    const sl = S * sh.sideLen * env * (0.8 + 0.35 * r());
    const sa = a + side * (sh.sideAng + (r() - 0.5) * 0.25);
    const hang = sh.hang ? side * sh.hang * 0.6 : 0;
    const sp = line(p, sa, sl, -side * 0.35 + hang, 8);
    stem(sp, S * 0.006, S * 0.0025, tw, 0.0002);
    clothe(sp, sl, S * sh.nl * (1 - 0.3 * t), 0.95, 0.3, 0.0006 + 0.00001 * i, {
      sparse: sh.sparse,
      scale: sh.scale,
    });
    for (let j = 0; j < sh.tert; j++) {
      const u = 0.3 + (0.55 * j) / Math.max(1, sh.tert);
      const q = at(sp, u);
      const s2 = j % 2 ? 1 : -1;
      const tl = sl * (0.45 - 0.2 * u) * (0.8 + 0.4 * r());
      const tp = line(q.p, q.a + s2 * 0.8, tl, -s2 * 0.3, 4);
      stem(tp, S * 0.003, S * 0.002, tw, 0.0003);
      clothe(tp, tl, S * sh.nl * 0.8, 0.95, 0.15, 0.0008 + 0.00001 * j, {
        sparse: sh.sparse,
        scale: sh.scale,
      });
    }
  }
}

/** Fill the colour of empty texels from the nearest covered ones (rings outward). */
function fillEmpty(rgba: Uint8Array, w: number, h: number): void {
  const n = w * h;
  const known = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (rgba[i * 4 + 3] >= 64) known[i] = 1;
  let front: number[] = [];
  for (let i = 0; i < n; i++) if (!known[i]) front.push(i);
  for (let pass = 0; pass < 64 && front.length; pass++) {
    const fill: [number, number, number, number][] = [];
    const rest: number[] = [];
    for (const i of front) {
      const x = i % w,
        y = (i - x) / w;
      let c = 0,
        a = 0,
        b = 0,
        d = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx,
            yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const j = yy * w + xx;
          if (!known[j]) continue;
          a += rgba[j * 4];
          b += rgba[j * 4 + 1];
          d += rgba[j * 4 + 2];
          c++;
        }
      if (c) fill.push([i, a / c, b / c, d / c]);
      else rest.push(i);
    }
    if (!fill.length) break;
    for (const [i, a, b, d] of fill) {
      rgba[i * 4] = Math.round(a);
      rgba[i * 4 + 1] = Math.round(b);
      rgba[i * 4 + 2] = Math.round(d);
      known[i] = 1;
    }
    front = rest;
  }
  // far from any needle: the mean colour of the covered texels
  if (front.length) {
    let a = 0,
      b = 0,
      d = 0,
      c = 0;
    for (let i = 0; i < n; i++)
      if (rgba[i * 4 + 3] >= 64) {
        a += rgba[i * 4];
        b += rgba[i * 4 + 1];
        d += rgba[i * 4 + 2];
        c++;
      }
    if (c)
      for (const i of front) {
        rgba[i * 4] = Math.round(a / c);
        rgba[i * 4 + 1] = Math.round(b / c);
        rgba[i * 4 + 2] = Math.round(d / c);
      }
  }
}

/** Separable box blur of a w x h grid (clamped), radius in texels. */
function blur(v: Float32Array, w: number, h: number, rad: number): Float32Array {
  const tmp = new Float32Array(w * h),
    out = new Float32Array(w * h);
  const k = 2 * rad + 1;
  for (let y = 0; y < h; y++) {
    let s = 0;
    for (let x = -rad; x <= rad; x++) s += v[y * w + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = s / k;
      s +=
        v[y * w + Math.min(w - 1, x + rad + 1)] -
        v[y * w + Math.max(0, x - rad)];
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let y = -rad; y <= rad; y++) s += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = s / k;
      s +=
        tmp[Math.min(h - 1, y + rad + 1) * w + x] -
        tmp[Math.max(0, y - rad) * w + x];
    }
  }
  return out;
}

/** Cover over the cut-off at each mip (box filter of alpha), as a share of full size; per cell. */
export function mipCoverOf(
  alpha: Float32Array,
  w: number,
  cutoff: number,
  levels: number,
): number[] {
  let cur = alpha,
    cw = w;
  const count = (a: Float32Array) => {
    let c = 0;
    for (let i = 0; i < a.length; i++) if (a[i] >= cutoff) c++;
    return c / a.length;
  };
  const c0 = count(cur);
  const out: number[] = [];
  for (let l = 1; l <= levels && cw >= 2; l++) {
    const nw = cw >> 1;
    const nx = new Float32Array(nw * nw);
    for (let y = 0; y < nw; y++)
      for (let x = 0; x < nw; x++) {
        const a = y * 2 * cw + x * 2;
        nx[y * nw + x] = (cur[a] + cur[a + 1] + cur[a + cw] + cur[a + cw + 1]) / 4;
      }
    cur = nx;
    cw = nw;
    out.push(c0 > 0 ? count(cur) / c0 : 1);
  }
  return out;
}

/** Draw, shape the alpha for its mips, fill the empty colour, bake the maps. */
export function bakeSprayAtlas(doc: SprayAtlasDoc = {}): SprayAtlasResult {
  const t0 = performance.now();
  const kinds = doc.kinds ?? [...SPRAY_KINDS];
  for (const k of kinds)
    if (!(SPRAY_KINDS as readonly string[]).includes(k))
      throw new Error(
        `spray atlas: kind "${k}" is not one of ${SPRAY_KINDS.join(", ")}, e.g. { kinds: ["fan", "frond", "dead", "far_shelf"] }`,
      );
  const W = Math.round(doc.resolution ?? 4096);
  if (!(W >= 256 && W <= 8192))
    throw new Error(`spray atlas: resolution ${W} must be 256 to 8192 texels, e.g. 4096`);
  const cellM = doc.cell_m ?? 0.7;
  if (!(cellM > 0.05 && cellM < 5))
    throw new Error(`spray atlas: cell_m ${cellM} must be 0.05 to 5 metres, e.g. 0.7`);
  const cutoff = doc.cutoff ?? 0.5;
  const { cols, rows } = sprayLayout(kinds.length);
  const C = Math.floor(W / cols);
  const pal = {
    green: (doc.colours ?? ["#132a17", "#1d3a1f", "#2a4a24", "#3b5c2a", "#4f6e30"]).map(hex),
    tip: hex(doc.tips ?? "#93a845"),
    dead: (doc.dead ?? ["#5a3018", "#7a4422", "#94582c", "#6b4a32"]).map(hex),
    twig: hex(doc.twig ?? "#4a3326"),
  };
  const n = W * W;
  const rgba = new Uint8Array(n * 4);
  const H = new Float32Array(n);
  const rough = new Float32Array(n).fill(1);
  const seed = doc.seed ?? 1;
  const cells: SprayCell[] = [];
  let worst: number[] = [];
  kinds.forEach((kind, i) => {
    const cx = (i % cols) * C,
      cy = Math.floor(i / cols) * C;
    const f = makeField(makeGrid([cellM, cellM], C));
    f.alpha = new Float32Array(f.w * f.h);
    f.height.fill(-0.001);
    drawSpray(kind, f, (seed * 131 + i * 17) | 0, pal);
    // the spray's outline: its needles blurred over a few texels; inside it the gaps carry an
    // alpha just under the cut-off (hidden at full size, held up in the mips)
    const a0 = Float32Array.from(f.alpha, clamp01);
    const env = blur(blur(a0, C, C, Math.max(2, Math.round(C / 160))), C, C, Math.max(2, Math.round(C / 160)));
    const under = Math.max(0, cutoff - 0.04);
    const a = new Float32Array(C * C);
    let cov = 0;
    for (let j = 0; j < C * C; j++) {
      const inside = clamp01((env[j] - 0.18) / 0.25);
      a[j] = Math.max(a0[j], under * inside);
      if (a[j] >= cutoff) cov++;
    }
    const mc = mipCoverOf(a, C, cutoff, 5);
    // the stated figure is for the kinds that carry a crown's mass (green and far)
    const role = SPRAY_ROLE[kind];
    if (role !== "green" && role !== "far") {
      // (dead and leafy kinds are sparse on purpose)
    } else if (!worst.length) worst = mc.slice();
    else worst = worst.map((v, l) => (Math.abs(1 - mc[l]) > Math.abs(1 - v) ? mc[l] : v));
    for (let y = 0; y < C; y++)
      for (let x = 0; x < C; x++) {
        const j = y * C + x,
          o = (cy + y) * W + cx + x;
        rgba[o * 4] = Math.round(clamp01(f.colour[j * 3]) * 255);
        rgba[o * 4 + 1] = Math.round(clamp01(f.colour[j * 3 + 1]) * 255);
        rgba[o * 4 + 2] = Math.round(clamp01(f.colour[j * 3 + 2]) * 255);
        rgba[o * 4 + 3] = Math.round(a[j] * 255);
        H[o] = a0[j] > 0 ? Math.max(0, f.height[j]) : 0;
        rough[o] = a0[j] > 0 ? f.rough[j] : 1;
      }
    cells.push({ kind, uv: sprayCellUv(i, kinds.length), cover: cov / (C * C) });
  });
  // the gaps under the cut-off take the colour of the needles beside them (no halo in the mips)
  const solid = rgba.slice();
  for (let i = 0; i < n; i++) if (H[i] <= 0) solid[i * 4 + 3] = 0;
  fillEmpty(solid, W, W);
  for (let i = 0; i < n; i++)
    if (H[i] <= 0) {
      rgba[i * 4] = solid[i * 4];
      rgba[i * 4 + 1] = solid[i * 4 + 1];
      rgba[i * 4 + 2] = solid[i * 4 + 2];
    }
  const tex = cellM / C;
  const normal = new Uint8Array(n * 4);
  for (let y = 0; y < W; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const hx = (H[y * W + Math.min(W - 1, x + 1)] - H[y * W + Math.max(0, x - 1)]) / (2 * tex);
      const hy = (H[Math.min(W - 1, y + 1) * W + x] - H[Math.max(0, y - 1) * W + x]) / (2 * tex);
      const L = Math.hypot(hx, hy, 1);
      normal[i * 4] = Math.round((-hx / L) * 127.5 + 127.5);
      normal[i * 4 + 1] = Math.round((hy / L) * 127.5 + 127.5);
      normal[i * 4 + 2] = Math.round((1 / L) * 127.5 + 127.5);
      normal[i * 4 + 3] = 255;
    }
  const ms = performance.now() - t0;
  const tpm = Math.round(C / cellM);
  const pc = (v: number) => `${Math.round(v * 100)} %`;
  return {
    w: W,
    cols,
    rows,
    cell_m: cellM,
    texelsPerMetre: tpm,
    cutoff,
    cells,
    mipCover: worst,
    png: { base: encodePng(W, W, 4, rgba), normal: encodePng(W, W, 4, normal) },
    rgba,
    ms,
    lines: [
      `spray atlas ${W} x ${W} texels, ${cells.length} cells of ${cellM} m in ${cols} x ${rows}, ${tpm} texels a metre (${(1000 / tpm).toFixed(2)} mm a texel), cut-off ${cutoff}; ${Math.round(ms)} ms`,
      `cells: ${cells.map((c) => `${c.kind} (${SPRAY_ROLE[c.kind]}, ${pc(c.cover)} covered)`).join(", ")}`,
      `mips 1 to ${worst.length}: cover over the cut-off kept at ${worst.map(pc).join(", ")} of full size (worst green or far cell, box filter): the gaps inside a spray carry alpha just under the cut-off`,
    ],
  };
}
