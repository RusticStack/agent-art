// Alpha card atlases: leaf spray, fern frond, grass tuft and needle twig cards drawn with the tile
// shapes (so they carry height, a normal and the same leaf detail), packed into one square atlas.
// Each card states its rectangle and pivot (the root, where the card meets the branch or ground).
// The colour of the empty texels is filled outward from the card's edge (edge dilation) so the
// smaller mips of the colour show no dark or pale halo round the cut-out.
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
import { num, range, stops } from "./doc.ts";

export const CARD_KINDS = [
  "leaf_spray",
  "fern_frond",
  "grass_tuft",
  "needle_twig",
] as const;
export type CardKind = (typeof CARD_KINDS)[number];

export interface AtlasCard {
  id: string;
  kind: CardKind;
  /** Card width and height, mm. */
  size_mm: V2;
  /** Leaf (or blade, needle) colours, a ramp; stem colour. */
  colours?: string[];
  stem?: string;
  /** How many leaves, pinnae, blades or side shoots (default by kind). */
  count?: number;
  /** Leaf, leaflet, blade or needle length, mm (default by kind and card size). */
  leaf_mm?: number | V2;
  seed?: number;
}

export interface AtlasDoc {
  /** Atlas size in texels, square (default 1024). */
  resolution?: number;
  /** Texel size, mm (default: the largest the cards allow so they fill the atlas). */
  texel_mm?: number;
  /** Empty texels kept round each card, texels (default 8). */
  padding_px?: number;
  seed?: number;
  cards: AtlasCard[];
}

export interface CardRect {
  id: string;
  kind: CardKind;
  /** Rectangle in texels, top-left origin: x, y, width, height. */
  rect: [number, number, number, number];
  /** The same in UV (0..1, v down the picture as the PNG). */
  uv: [number, number, number, number];
  /** Root point in texels and in UV. */
  pivot: [number, number];
  pivotUv: [number, number];
  /** Card size, metres. */
  size: V2;
  parts: number;
}

export interface AtlasResult {
  w: number;
  texel: number;
  cards: CardRect[];
  png: {
    base: Buffer;
    normal: Buffer;
    orm: Buffer;
    alpha: Buffer;
    height: Buffer;
  };
  /** The colour maps with and without the edge fill, for the halo check. */
  rgba: Uint8Array;
  rgbaUnfilled: Uint8Array;
  halo: { level: number; filled: number; unfilled: number }[];
  ms: number;
  lines: string[];
}

type Stamp = (
  shape: ShapeName,
  root: V2,
  angle: number,
  L: number,
  W: number,
  colour: [number, number, number],
  level: number,
  extra?: Partial<ShapeInstance>,
) => void;

const DEF: Record<
  CardKind,
  {
    count: number;
    leaf: (w: number, h: number) => V2;
    colours: string[];
    stem: string;
  }
> = {
  leaf_spray: {
    count: 11,
    leaf: (w) => [w * 0.24, w * 0.34],
    colours: ["#2f4a1c", "#40602a", "#557a32", "#6a8c3a"],
    stem: "#4a3a26",
  },
  fern_frond: {
    count: 16,
    leaf: (w) => [w * 0.06, w * 0.085],
    colours: ["#2c5220", "#3d6a28", "#4e7e30"],
    stem: "#5a6a2a",
  },
  grass_tuft: {
    count: 34,
    leaf: (_w, h) => [h * 0.55, h * 0.95],
    colours: ["#4a6a24", "#5f8030", "#7a903c", "#8f9a52"],
    stem: "#5f8030",
  },
  needle_twig: {
    count: 7,
    leaf: (w) => [w * 0.09, w * 0.13],
    colours: ["#1e3a22", "#2a4a2a", "#36583a"],
    stem: "#4a3424",
  },
};

/** Draw one card into its own field (y down the picture, root at the bottom middle). */
function drawCard(c: AtlasCard, f: TileField, seed: number): number {
  const [CW, CH] = f.size;
  const d = DEF[c.kind];
  const r = rng(seed);
  const st = stops(c.colours ?? d.colours, `card "${c.id}" colours`);
  const stem = hex(c.stem ?? d.stem);
  const leafL = range(c.leaf_mm, [0, 0], `card "${c.id}" leaf_mm`);
  const LL: V2 =
    leafL[1] > 0 ? [leafL[0] / 1000, leafL[1] / 1000] : d.leaf(CW, CH);
  const count = Math.round(
    num(c.count, d.count, `card "${c.id}" count`, 1, 400),
  );
  const target = {
    field: f,
    wrap: false,
    cover: new Float32Array(f.w * f.h),
    alpha: true,
  };
  const texel = Math.min(f.tx, f.ty);
  let k = 0;
  const put: Stamp = (shape, root, angle, L, W, colour, level, extra = {}) => {
    const s: ShapeInstance = {
      shape,
      L,
      W: Math.max(W, texel * 1.2),
      thick:
        shape === "leaf" || shape === "blade"
          ? 0.0008
          : Math.max(W, texel) * 0.5,
      cup: 0,
      curl: 0,
      bend: 0,
      slopeX: 0,
      slopeY: 0,
      seed: (seed * 7919 + k++) | 0,
      rag: 0,
      ...extra,
    };
    const cx = root[0] + (Math.cos(angle) * L) / 2,
      cy = root[1] + (Math.sin(angle) * L) / 2;
    stamp(
      target,
      s,
      cx,
      cy,
      angle,
      level,
      colour,
      shape === "leaf" ? 0.55 : 0.75,
      0.0002,
    );
  };
  const leafCol = () => {
    const c0 = ramp(st, r());
    const t = 0.88 + 0.24 * r();
    return [clamp01(c0[0] * t), clamp01(c0[1] * t), clamp01(c0[2] * t)] as [
      number,
      number,
      number,
    ];
  };
  const up = -Math.PI / 2;
  const base: V2 = [CW / 2, CH - texel * 2];
  /** A bowed stem from the root: points along it (n + 1). */
  const stemLine = (len: number, lean: number, bow: number, n: number) => {
    const pts: V2[] = [base];
    let a = up + lean,
      p = base;
    for (let i = 0; i < n; i++) {
      a += bow / n;
      p = [p[0] + (Math.cos(a) * len) / n, p[1] + (Math.sin(a) * len) / n];
      pts.push(p);
    }
    return pts;
  };
  const drawStem = (pts: V2[], w0: number, w1: number, level: number) => {
    for (let i = 0; i + 1 < pts.length; i++) {
      const [a, b] = [pts[i], pts[i + 1]];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const w = w0 + ((w1 - w0) * i) / (pts.length - 1);
      // overlap the segments a little so the stem has no gaps
      put(
        "twig",
        a,
        Math.atan2(b[1] - a[1], b[0] - a[0]),
        L * 1.15,
        w,
        stem,
        level,
      );
    }
  };
  const along = (pts: V2[], t: number): { p: V2; a: number } => {
    const n = pts.length - 1;
    const i = Math.min(n - 1, Math.floor(t * n));
    const u = t * n - i;
    const [a, b] = [pts[i], pts[i + 1]];
    return {
      p: [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u],
      a: Math.atan2(b[1] - a[1], b[0] - a[0]),
    };
  };
  if (c.kind === "leaf_spray") {
    const pts = stemLine(CH * 0.86, (r() - 0.5) * 0.2, (r() - 0.5) * 0.5, 12);
    drawStem(pts, CW * 0.022, CW * 0.01, 0);
    for (let i = 0; i < count; i++) {
      const t = 0.18 + (0.8 * i) / Math.max(1, count - 1);
      const { p, a } = along(pts, Math.min(0.98, t));
      const side = i % 2 ? 1 : -1;
      const L = LL[0] + (LL[1] - LL[0]) * r();
      const ang = i === count - 1 ? a : a + side * (0.7 + 0.35 * r());
      put(
        "leaf",
        p,
        ang,
        L,
        L * (0.42 + 0.12 * r()),
        leafCol(),
        0.001 + i * 0.0002,
        {
          cup: 0.1,
          bend: (r() - 0.5) * 0.12,
        },
      );
    }
  } else if (c.kind === "fern_frond") {
    const pts = stemLine(CH * 0.94, (r() - 0.5) * 0.1, (r() - 0.5) * 0.35, 16);
    drawStem(pts, CW * 0.018, CW * 0.006, 0);
    let parts = 0;
    for (let i = 0; i < count; i++) {
      const t = 0.08 + (0.9 * i) / count;
      const { p, a } = along(pts, t);
      // pinna length follows an elliptic outline: short at the base and the tip
      const env = Math.sin(Math.PI * Math.pow(t, 0.8)) * 0.85 + 0.15;
      for (const side of [-1, 1]) {
        const pa = a + side * (1.05 - 0.25 * t);
        const pl = CW * 0.46 * env;
        const n = Math.max(2, Math.round(pl / (LL[1] * 0.75)));
        put("twig", p, pa, pl, CW * 0.006, stem, 0.0006);
        for (let j = 0; j < n; j++) {
          const u = (j + 0.5) / n;
          const q: V2 = [
            p[0] + Math.cos(pa) * pl * u,
            p[1] + Math.sin(pa) * pl * u,
          ];
          const L = (LL[0] + (LL[1] - LL[0]) * r()) * (1 - 0.5 * u);
          for (const s2 of [-1, 1]) {
            put(
              "leaf",
              q,
              pa + s2 * 0.95 - side * 0.2,
              L * 1.25,
              L * 0.4,
              leafCol(),
              0.001 + 0.00005 * parts,
              {
                cup: 0.05,
              },
            );
            parts++;
          }
        }
      }
    }
    return count * 2;
  } else if (c.kind === "grass_tuft") {
    for (let i = 0; i < count; i++) {
      const spread = (r() - 0.5) * 2;
      const root: V2 = [CW / 2 + spread * CW * 0.12, CH - texel * 2];
      const a = up + spread * 0.55 + (r() - 0.5) * 0.25;
      const L = (LL[0] + (LL[1] - LL[0]) * r()) * (1 - 0.3 * Math.abs(spread));
      put(
        "blade",
        root,
        a,
        L,
        CW * (0.025 + 0.02 * r()),
        leafCol(),
        0.0005 * r(),
        {
          bend: (r() - 0.5) * 0.25 + spread * 0.12,
        },
      );
    }
  } else {
    // needle twig: a woody stem with side shoots; needles all round each shoot
    const pts = stemLine(CH * 0.9, (r() - 0.5) * 0.15, (r() - 0.5) * 0.3, 12);
    drawStem(pts, CW * 0.03, CW * 0.014, 0);
    const shoots: { pts: V2[]; len: number }[] = [{ pts, len: CH * 0.9 }];
    for (let i = 0; i < count; i++) {
      const t = 0.22 + (0.7 * i) / Math.max(1, count - 1);
      const { p, a } = along(pts, t);
      const side = i % 2 ? 1 : -1;
      const len = CW * (0.42 - 0.22 * t) * (0.85 + 0.3 * r());
      const sa = a + side * (0.75 + 0.2 * r());
      const sp: V2[] = [p];
      for (let j = 1; j <= 6; j++)
        sp.push([
          p[0] + (Math.cos(sa - side * 0.04 * j) * len * j) / 6,
          p[1] + (Math.sin(sa - side * 0.04 * j) * len * j) / 6,
        ]);
      drawStem(sp, CW * 0.012, CW * 0.007, 0.0002);
      shoots.push({ pts: sp, len });
    }
    let parts = 0;
    for (const sh of shoots) {
      const n = Math.round(sh.len / (LL[0] * 0.07));
      for (let j = 0; j < n; j++) {
        const u = 0.05 + (0.95 * j) / n;
        const { p, a } = along(sh.pts, u);
        const side = j % 2 ? 1 : -1;
        const L = (LL[0] + (LL[1] - LL[0]) * r()) * (1 - 0.35 * u);
        put(
          "needle",
          p,
          a + side * (0.85 + 0.35 * r()) - side * 0.3 * u,
          L,
          Math.max(L * 0.07, texel * 1.6),
          leafCol(),
          0.0008 + 0.00002 * parts,
          {
            bend: (r() - 0.5) * 0.1,
          },
        );
        parts++;
      }
    }
    return parts;
  }
  return count;
}

/** Fill the colour of empty texels outward from the nearest covered texels (all the atlas). */
function dilate(rgba: Uint8Array, w: number, h: number): void {
  const n = w * h;
  const known = new Uint8Array(n);
  let front: number[] = [];
  for (let i = 0; i < n; i++) if (rgba[i * 4 + 3] >= 128) known[i] = 1;
  for (let i = 0; i < n; i++)
    if (!known[i]) {
      const x = i % w,
        y = (i - x) / w;
      if (
        (x > 0 && known[i - 1]) ||
        (x < w - 1 && known[i + 1]) ||
        (y > 0 && known[i - w]) ||
        (y < h - 1 && known[i + w])
      )
        front.push(i);
    }
  const sum = [0, 0, 0];
  while (front.length) {
    const fill: [number, number, number, number][] = [];
    for (const i of front) {
      if (known[i]) continue;
      const x = i % w,
        y = (i - x) / w;
      let c = 0;
      sum[0] = sum[1] = sum[2] = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx,
            yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const j = yy * w + xx;
          if (known[j] !== 1) continue;
          sum[0] += rgba[j * 4];
          sum[1] += rgba[j * 4 + 1];
          sum[2] += rgba[j * 4 + 2];
          c++;
        }
      if (c) fill.push([i, sum[0] / c, sum[1] / c, sum[2] / c]);
    }
    const next: number[] = [];
    for (const [i, rr, gg, bb] of fill) {
      rgba[i * 4] = Math.round(rr);
      rgba[i * 4 + 1] = Math.round(gg);
      rgba[i * 4 + 2] = Math.round(bb);
      known[i] = 2;
    }
    for (const [i] of fill) known[i] = 1;
    // queue each empty neighbour once (3 marks it queued for the next ring)
    const q = (j: number) => {
      if (!known[j]) {
        known[j] = 3;
        next.push(j);
      }
    };
    for (const [i] of fill) {
      const x = i % w,
        y = (i - x) / w;
      if (x > 0) q(i - 1);
      if (x < w - 1) q(i + 1);
      if (y > 0) q(i - w);
      if (y < h - 1) q(i + w);
    }
    for (const j of next) known[j] = 0;
    front = next;
  }
}

/**
 * Halo check: the mips a GPU makes (box filter on straight colour, as most engines do for a cut-out
 * texture). At each level, the texels that survive the alpha test (alpha >= 0.5) and touch an
 * empty one are the cut-out's edge; their colour is compared with the mean colour of the card's
 * inside at that level. Returns the largest lightness step (0..1) over the edge texels' mean.
 */
function haloCheck(rgba: Uint8Array, w: number, levels = 4): number[] {
  const out: number[] = [];
  let cur = rgba,
    cw = w;
  for (let l = 1; l <= levels; l++) {
    const nw = cw >> 1;
    const nx = new Uint8Array(nw * nw * 4);
    for (let y = 0; y < nw; y++)
      for (let x = 0; x < nw; x++)
        for (let k = 0; k < 4; k++) {
          const a = (y * 2 * cw + x * 2) * 4 + k;
          nx[(y * nw + x) * 4 + k] = Math.round(
            (cur[a] + cur[a + 4] + cur[a + cw * 4] + cur[a + cw * 4 + 4]) / 4,
          );
        }
    cur = nx;
    cw = nw;
    const lum = (i: number) =>
      (cur[i * 4] * 0.3 + cur[i * 4 + 1] * 0.59 + cur[i * 4 + 2] * 0.11) / 255;
    let inS = 0,
      inN = 0,
      edS = 0,
      edN = 0;
    for (let y = 1; y < cw - 1; y++)
      for (let x = 1; x < cw - 1; x++) {
        const i = y * cw + x;
        if (cur[i * 4 + 3] < 128) continue;
        const edge =
          cur[(i - 1) * 4 + 3] < 128 ||
          cur[(i + 1) * 4 + 3] < 128 ||
          cur[(i - cw) * 4 + 3] < 128 ||
          cur[(i + cw) * 4 + 3] < 128;
        if (edge) {
          edS += lum(i);
          edN++;
        } else {
          inS += lum(i);
          inN++;
        }
      }
    out.push(edN && inN ? Math.abs(edS / edN - inS / inN) : 0);
  }
  return out;
}

/** Pack, draw, fill the edges, bake the maps of an atlas. */
export function bakeAtlas(doc: AtlasDoc): AtlasResult {
  const t0 = performance.now();
  const W = Math.round(num(doc.resolution, 1024, "atlas resolution", 64, 8192));
  const pad = Math.round(num(doc.padding_px, 8, "atlas padding_px", 0, 256));
  if (!Array.isArray(doc.cards) || !doc.cards.length)
    throw new Error(
      `atlas: cards must be a list, e.g. cards: [{ id: "spray", kind: "leaf_spray", size_mm: [300, 450] }]; kinds: ${CARD_KINDS.join(", ")}`,
    );
  const ids = new Set<string>();
  for (const c of doc.cards) {
    if (!c || typeof c.id !== "string" || ids.has(c.id))
      throw new Error(`atlas: each card needs its own id (string)`);
    ids.add(c.id);
    if (!(CARD_KINDS as readonly string[]).includes(c.kind))
      throw new Error(
        `atlas card "${c.id}": kind must be one of ${CARD_KINDS.join(", ")}, e.g. { id: "${c.id}", kind: "grass_tuft", size_mm: [250, 300] }`,
      );
    const s = range(c.size_mm, [0, 0], `atlas card "${c.id}" size_mm`);
    if (!(s[0] > 0 && s[1] > 0))
      throw new Error(
        `atlas card "${c.id}": size_mm must be [width, height] above 0, e.g. [300, 450]`,
      );
  }
  // pack shelves (tallest first); the texel grows until the cards fit
  const order = doc.cards
    .map((_, i) => i)
    .sort((a, b) => doc.cards[b].size_mm[1] - doc.cards[a].size_mm[1]);
  const fit = (tex: number) => {
    const rects: [number, number, number, number][] = [];
    let x = pad,
      y = pad,
      shelf = 0;
    for (const i of order) {
      const cw = Math.ceil(doc.cards[i].size_mm[0] / 1000 / tex),
        ch = Math.ceil(doc.cards[i].size_mm[1] / 1000 / tex);
      if (x + cw + pad > W) {
        x = pad;
        y += shelf + 2 * pad;
        shelf = 0;
      }
      if (x + cw + pad > W || y + ch + pad > W) return null;
      rects[i] = [x, y, cw, ch];
      x += cw + 2 * pad;
      shelf = Math.max(shelf, ch);
    }
    return rects;
  };
  let tex: number;
  let rects: [number, number, number, number][] | null;
  if (doc.texel_mm !== undefined) {
    tex = num(doc.texel_mm, 1, "atlas texel_mm", 0.01, 1000) / 1000;
    rects = fit(tex);
    if (!rects)
      throw new Error(
        `atlas: the cards do not fit ${W} x ${W} texels at ${doc.texel_mm} mm a texel; leave texel_mm out to fit them, or raise resolution`,
      );
  } else {
    const area = doc.cards.reduce(
      (s, c) => s + (c.size_mm[0] * c.size_mm[1]) / 1e6,
      0,
    );
    tex = Math.sqrt(area) / (W * 0.95);
    while (!(rects = fit(tex))) tex *= 1.03;
  }
  const n = W * W;
  const rgba = new Uint8Array(n * 4);
  const H = new Float32Array(n);
  const rough = new Float32Array(n).fill(1);
  const seed = Math.round(num(doc.seed, 1, "atlas seed", -1e9, 1e9));
  const cards: CardRect[] = [];
  doc.cards.forEach((c, ci) => {
    const [rx, ry, rw, rh] = rects![ci];
    const f = makeField(makeGrid([rw * tex, rh * tex], rw));
    // makeGrid takes one resolution along x; keep the texel square
    if (f.h !== rh)
      throw new Error(
        `atlas card "${c.id}": internal grid ${f.w} x ${f.h}, wanted ${rw} x ${rh}`,
      );
    f.alpha = new Float32Array(f.w * f.h);
    f.height.fill(-0.001);
    const parts = drawCard(c, f, (seed * 131 + (c.seed ?? ci)) | 0);
    for (let y = 0; y < rh; y++)
      for (let x = 0; x < rw; x++) {
        const i = y * rw + x,
          o = (ry + y) * W + rx + x;
        const a = clamp01(f.alpha![i]);
        rgba[o * 4] = Math.round(clamp01(f.colour[i * 3]) * 255);
        rgba[o * 4 + 1] = Math.round(clamp01(f.colour[i * 3 + 1]) * 255);
        rgba[o * 4 + 2] = Math.round(clamp01(f.colour[i * 3 + 2]) * 255);
        rgba[o * 4 + 3] = Math.round(a * 255);
        H[o] = a > 0 ? Math.max(0, f.height[i]) : 0;
        rough[o] = a > 0 ? f.rough[i] : 1;
      }
    const piv: [number, number] = [rx + rw / 2, ry + rh - 2];
    cards.push({
      id: c.id,
      kind: c.kind,
      rect: [rx, ry, rw, rh],
      uv: [rx / W, ry / W, (rx + rw) / W, (ry + rh) / W],
      pivot: piv,
      pivotUv: [piv[0] / W, piv[1] / W],
      size: [rw * tex, rh * tex],
      parts,
    });
  });
  const rgbaUnfilled = rgba.slice();
  // the unfilled colour of the empty texels is what a plain cut-out leaves: black
  for (let i = 0; i < n; i++)
    if (rgbaUnfilled[i * 4 + 3] === 0)
      rgbaUnfilled[i * 4] =
        rgbaUnfilled[i * 4 + 1] =
        rgbaUnfilled[i * 4 + 2] =
          0;
  dilate(rgba, W, W);
  const hf = haloCheck(rgba, W);
  const hu = haloCheck(rgbaUnfilled, W);
  // normal (clamped at the atlas edge), orm, height
  let hmax = 0;
  for (let i = 0; i < n; i++) if (H[i] > hmax) hmax = H[i];
  const normal = new Uint8Array(n * 4),
    orm = new Uint8Array(n * 4),
    h16 = new Uint16Array(n),
    alpha = new Uint8Array(n);
  for (let y = 0; y < W; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const hx =
        (H[y * W + Math.min(W - 1, x + 1)] - H[y * W + Math.max(0, x - 1)]) /
        (2 * tex);
      const hy =
        (H[Math.min(W - 1, y + 1) * W + x] - H[Math.max(0, y - 1) * W + x]) /
        (2 * tex);
      const L = Math.hypot(hx, hy, 1);
      normal[i * 4] = Math.round((-hx / L) * 127.5 + 127.5);
      normal[i * 4 + 1] = Math.round((hy / L) * 127.5 + 127.5);
      normal[i * 4 + 2] = Math.round((1 / L) * 127.5 + 127.5);
      normal[i * 4 + 3] = 255;
      orm[i * 4] = 255;
      orm[i * 4 + 1] = Math.round(clamp01(rough[i]) * 255);
      orm[i * 4 + 3] = 255;
      h16[i] = hmax > 0 ? Math.round((H[i] / hmax) * 65535) : 0;
      alpha[i] = rgba[i * 4 + 3];
    }
  const ms = performance.now() - t0;
  const fmt = (v: number) => Math.round(v * 1000) / 1000;
  const lines = [
    `atlas ${W} x ${W} texels, ${fmt(tex * 1000)} mm a texel, ${pad} texels kept round each card, ${cards.length} cards in ${Math.round(ms)} ms`,
    ...cards.map(
      (c) =>
        `card "${c.id}" ${c.kind}: ${Math.round(c.size[0] * 1000)} x ${Math.round(c.size[1] * 1000)} mm, rect [${c.rect.join(", ")}] px, uv [${c.uv.map(fmt).join(", ")}], pivot [${c.pivot.join(", ")}] px (uv [${c.pivotUv.map(fmt).join(", ")}], the root, bottom middle), ${c.parts} ${c.kind === "grass_tuft" ? "blades" : c.kind === "needle_twig" ? "needles" : c.kind === "fern_frond" ? "pinnae" : "leaves"}`,
    ),
    `edge fill: the empty texels take the colour of the nearest card texels; mips 1 to ${hf.length}: the cut-out's edge differs in lightness from the inside by ${hf.map((v) => fmt(v)).join(", ")} (without the fill ${hu.map((v) => fmt(v)).join(", ")})`,
  ];
  return {
    w: W,
    texel: tex,
    cards,
    png: {
      base: encodePng(W, W, 4, rgba),
      normal: encodePng(W, W, 4, normal),
      orm: encodePng(W, W, 4, orm),
      alpha: encodePng(W, W, 1, alpha),
      height: encodePng(W, W, 1, h16),
    },
    rgba,
    rgbaUnfilled,
    halo: hf.map((v, i) => ({ level: i + 1, filled: v, unfilled: hu[i] })),
    ms,
    lines,
  };
}
