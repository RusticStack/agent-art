// Stated shapes for the scatter and the card atlas: leaf (midrib, veins, a slight cup), needle,
// twig, pebble (a rounded lump), chip, blade, stroke, polygon with rounded corners, or an outline
// given as points. Each is evaluated in its own frame (x along its length, y across, metres) and
// gives its cover (antialiased at the texel), its height above its base and a tone (shading of
// its own features: midrib, veins, dry rim, streaks).
import { clamp01, hash01, smooth, type TileField } from "./field.ts";

export const SHAPES = [
  "leaf",
  "needle",
  "twig",
  "pebble",
  "chip",
  "blade",
  "stroke",
] as const;
export type ShapeName = (typeof SHAPES)[number];

export type ShapeStatement =
  | ShapeName
  | { polygon: [number, number][]; round?: number }
  | { outline: [number, number][] };

/** Default width (share of length) and thickness (share of width, or mm for flat shapes). */
export const SHAPE_DEFAULTS: Record<
  ShapeName,
  { width: [number, number]; thick: (W: number) => number }
> = {
  leaf: { width: [0.38, 0.55], thick: () => 0.0006 },
  needle: { width: [0.025, 0.035], thick: (W) => W * 0.5 },
  twig: { width: [0.04, 0.07], thick: (W) => W * 0.5 },
  pebble: { width: [0.6, 0.95], thick: (W) => W * 0.42 },
  chip: { width: [0.45, 0.8], thick: (W) => W * 0.18 },
  blade: { width: [0.06, 0.1], thick: () => 0.0005 },
  stroke: { width: [0.02, 0.035], thick: (W) => W * 0.5 },
};

export interface ShapeInstance {
  shape: ShapeStatement;
  /** Length and width, metres; thickness (height of the shape), metres. */
  L: number;
  W: number;
  thick: number;
  /** leaf: edge lift as a share of the half width; curl: tip lift as a share of the length. */
  cup: number;
  curl: number;
  /** Bend of the centre line, share of the length (needle, twig, stroke, blade, leaf). */
  bend: number;
  /** Tilt: slope across the shape (rise per metre) along its own x and y. */
  slopeX: number;
  slopeY: number;
  /** Per-shape random numbers. */
  seed: number;
  /** stroke: share of the length cut off raggedly at the tip end. */
  rag: number;
  /** Corners in metres, filled on first use (chip, polygon, outline). */
  poly?: {
    pts: [number, number][];
    round: number;
    inner: [number, number][] | null;
  };
}

export interface ShapeSample {
  cov: number;
  h: number;
  tone: number;
}

/** Signed distance to a polygon (negative inside). */
export function polygonSdf(
  px: number,
  py: number,
  pts: [number, number][],
): number {
  let d = Infinity;
  let s = 1;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i, i++) {
    const [ax, ay] = pts[j],
      [bx, by] = pts[i];
    const ex = bx - ax,
      ey = by - ay;
    const wx = px - ax,
      wy = py - ay;
    const t = clamp01((wx * ex + wy * ey) / (ex * ex + ey * ey || 1e-18));
    const qx = wx - ex * t,
      qy = wy - ey * t;
    d = Math.min(d, qx * qx + qy * qy);
    const c1 = py >= ay,
      c2 = py < by,
      c3 = ex * wy > ey * wx;
    if ((c1 && c2 && c3) || (!c1 && !c2 && !c3)) s = -s;
  }
  return s * Math.sqrt(d);
}

/**
 * A convex polygon with each edge moved inward by r (corners where neighbouring moved edges
 * meet). A corner too sharp for r is kept where it lands; a concave outline is returned as is.
 */
function shrink(pts: [number, number][], r: number): [number, number][] {
  const n = pts.length;
  let area = 0;
  for (let i = 0; i < n; i++) {
    const [ax, ay] = pts[i],
      [bx, by] = pts[(i + 1) % n];
    area += ax * by - bx * ay;
  }
  const sgn = area > 0 ? 1 : -1;
  // each edge's line moved inward
  const lines = pts.map((a, i) => {
    const b = pts[(i + 1) % n];
    const ex = b[0] - a[0],
      ey = b[1] - a[1];
    const L = Math.hypot(ex, ey) || 1;
    // inward normal for a counter-clockwise polygon is (-ey, ex)
    const nx = (-ey / L) * sgn,
      ny = (ex / L) * sgn;
    return { px: a[0] + nx * r, py: a[1] + ny * r, dx: ex, dy: ey };
  });
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const p = lines[(i + n - 1) % n],
      q = lines[i];
    const den = p.dx * q.dy - p.dy * q.dx;
    if (Math.abs(den) < 1e-12) {
      out.push([q.px, q.py]);
      continue;
    }
    const t = ((q.px - p.px) * q.dy - (q.py - p.py) * q.dx) / den;
    out.push([p.px + p.dx * t, p.py + p.dy * t]);
  }
  return out;
}

/** Corners of a chip: 5 to 7 on an ellipse, jittered (convex). */
function chipCorners(L: number, W: number, seed: number): [number, number][] {
  const n = 5 + Math.floor(hash01(seed, 1, 0, 77) * 3);
  const pts: [number, number][] = [];
  for (let k = 0; k < n; k++) {
    const a = ((k + 0.35 * (hash01(seed, k, 1, 78) - 0.5)) / n) * Math.PI * 2;
    const r = 0.8 + 0.2 * hash01(seed, k, 2, 79);
    pts.push([(Math.cos(a) * r * L) / 2, (Math.sin(a) * r * W) / 2]);
  }
  return pts;
}

/**
 * The shape at (x, y) in its own frame (metres; x along its length from -L/2 to L/2). `texel` is
 * the size of a texel in metres (for the antialiased edge).
 */
export function shapeAt(
  s: ShapeInstance,
  x: number,
  y: number,
  texel: number,
): ShapeSample {
  const { L, W } = s;
  const t = x / L + 0.5; // 0 at the base, 1 at the tip
  const name = typeof s.shape === "string" ? s.shape : null;
  // bend: the centre line bows across by up to bend * L at the middle
  const yc = s.bend * L * (1 - 4 * (t - 0.5) * (t - 0.5)) * 0.5;
  const yy = y - (name && name !== "pebble" && name !== "chip" ? yc : 0);
  const tilt = s.slopeX * x + s.slopeY * y;
  const aa = (d: number) => clamp01(d / texel + 0.5);
  const r1 = hash01(s.seed, 0, 0, 11),
    r2 = hash01(s.seed, 0, 0, 12),
    r3 = hash01(s.seed, 0, 0, 13);
  if (name === "leaf") {
    // stalk below the base, blade from t 0 to 1: broad near a third of the way, pointed tip
    if (t < 0.02) {
      // the stalk: thin, dark, standing a little proud
      const sw = Math.max(W * 0.05, texel * 0.8);
      const d = Math.min(sw - Math.abs(yy), (t + 0.18) * L);
      const cov = aa(d);
      return { cov, h: s.thick * 2.2 + tilt, tone: 0.68 };
    }
    if (t > 1) return { cov: 0, h: 0, tone: 1 };
    const prof =
      Math.pow(Math.sin(Math.PI * Math.pow(t, 0.72)), 0.85) *
      (0.92 + 0.08 * r1);
    const hw = (W / 2) * prof;
    const d = hw - Math.abs(yy);
    const cov = aa(d);
    if (cov <= 0) return { cov: 0, h: 0, tone: 1 };
    const sN = hw > 1e-9 ? clamp01(Math.abs(yy) / hw) : 1;
    const rib = Math.exp(-Math.pow(yy / Math.max(W * 0.03, texel * 0.7), 2));
    // secondary veins leave the midrib toward the tip
    const ph = t * (7 + 3 * r2) - sN * 1.1;
    const fr = ph - Math.floor(ph);
    const vein =
      Math.exp(
        -Math.pow(
          (Math.min(fr, 1 - fr) * L) / (7 * Math.max(W * 0.012, texel * 0.5)),
          2,
        ),
      ) *
      smooth(0.05, 0.25, sN) *
      (1 - smooth(0.8, 1, sN));
    const rim = 1 - smooth(0, 0.3, d / (W / 2));
    const h =
      s.thick +
      s.thick * 0.8 * rib +
      s.cup * (W / 2) * sN * sN +
      s.curl * L * Math.pow(Math.max(0, t - 0.55) / 0.45, 2) -
      s.thick * 0.3 * vein +
      tilt;
    // blotches where the leaf has started to rot or dry: a few soft spots of their own tone
    const blot = smooth(
      0.35,
      0.85,
      (0.5 + 0.5 * Math.sin(t * (7 + 4 * r1) + r2 * 6.3)) *
        (0.5 + 0.5 * Math.sin((yy / W) * (6 + 4 * r3) + r1 * 6.3)),
    );
    const tone =
      (1 + 0.08 * rib - 0.06 * vein) *
      (1 - 0.12 * rim * r3) *
      (1 - 0.16 * blot * (r2 - 0.3));
    return { cov, h, tone };
  }
  if (name === "needle" || name === "twig" || name === "stroke") {
    if (t < 0 || t > 1) return { cov: 0, h: 0, tone: 1 };
    const cut =
      name === "stroke"
        ? 1 - s.rag * hash01(s.seed, Math.floor(yy / (W * 0.5) + 50), 0, 14)
        : 1;
    if (t > cut) return { cov: 0, h: 0, tone: 1 };
    const taper =
      name === "needle"
        ? Math.min(1, t / 0.06, (1 - t) / 0.12)
        : name === "twig"
          ? 1 - 0.35 * t
          : Math.min(1, t / 0.02 + 0.5);
    const hw = Math.max((W / 2) * taper, texel * 0.35);
    const d = Math.min(hw - Math.abs(yy), t * L, (cut - t) * L);
    const cov = aa(d);
    if (cov <= 0) return { cov: 0, h: 0, tone: 1 };
    const q = clamp01(Math.abs(yy) / hw);
    const round = Math.sqrt(Math.max(0, 1 - q * q));
    let tone = 0.82 + 0.18 * round;
    if (name === "twig") {
      // bark streaks and a node or two
      tone *= 1 + 0.12 * Math.sin(x * 900 + r1 * 6) * Math.sin(yy * 400);
      const node = Math.exp(
        -Math.pow(((t - (0.3 + 0.4 * r2)) * L) / (W * 0.6), 2),
      );
      tone *= 1 - 0.2 * node;
    }
    if (name === "stroke") {
      tone *= 1 + 0.1 * Math.sin((yy / W) * Math.PI * 3 + r1 * 6);
      tone *= 1 - 0.25 * smooth(cut - 0.05, cut, t);
    }
    return { cov, h: s.thick * round + tilt, tone };
  }
  if (name === "blade") {
    if (t < 0 || t > 1) return { cov: 0, h: 0, tone: 1 };
    const hw = (W / 2) * Math.pow(1 - t, 0.55) * Math.min(1, t / 0.04 + 0.6);
    const d = Math.min(hw - Math.abs(yy), t * L);
    const cov = aa(d);
    if (cov <= 0) return { cov: 0, h: 0, tone: 1 };
    const q = hw > 1e-9 ? clamp01(Math.abs(yy) / hw) : 1;
    const rib = Math.exp(-Math.pow(yy / Math.max(W * 0.08, texel * 0.6), 2));
    return {
      cov,
      h: s.thick + W * 0.08 * q + s.curl * L * t * t + tilt,
      tone: 0.9 + 0.1 * rib + 0.06 * q,
    };
  }
  if (name === "pebble") {
    const ax = (2 * x) / L,
      ay = (2 * y) / W;
    const rb = Math.hypot(ax, ay);
    const a = Math.atan2(ay, ax);
    const k =
      1 +
      0.07 * Math.sin(2 * a + r1 * 6.28) +
      0.05 * Math.sin(3 * a + r2 * 6.28) +
      0.03 * Math.sin(5 * a + r3 * 6.28);
    const rr = rb / k;
    const d = ((1 - rr) * Math.min(L, W)) / 2;
    const cov = aa(d);
    if (cov <= 0) return { cov: 0, h: 0, tone: 1 };
    const dome = Math.sqrt(Math.max(0, 1 - Math.pow(Math.min(1, rr), 2.4)));
    // a grainy stone: speckles of its own, about two texels across
    const g = texel * 2;
    const speck = hash01(
      Math.floor(x / g) + 4096,
      Math.floor(y / g) + 4096,
      3,
      s.seed,
    );
    return {
      cov,
      h: s.thick * dome + tilt,
      tone: (0.88 + 0.12 * dome) * (0.94 + 0.1 * speck),
    };
  }
  // chip, polygon, outline: flat with a rounded bevel
  if (!s.poly) {
    let pts: [number, number][];
    let round = 0;
    if (name === "chip") {
      pts = chipCorners(1, 1, s.seed).map(([px, py]) => [px * L, py * W]);
      round = W * 0.12;
    } else if (typeof s.shape === "object" && "polygon" in s.shape) {
      pts = s.shape.polygon.map(([px, py]) => [px * L, py * W]);
      round = (s.shape.round ?? 0.1) * Math.min(L, W);
    } else if (typeof s.shape === "object" && "outline" in s.shape) {
      pts = s.shape.outline.map(([px, py]) => [px * L, py * W]);
    } else pts = [];
    // rounded corners: the polygon moved in by the radius, then all within the radius of it
    s.poly = { pts, round, inner: round > 0 ? shrink(pts, round) : null };
  }
  const { pts, round, inner } = s.poly;
  if (pts.length < 3) return { cov: 0, h: 0, tone: 1 };
  const d = inner ? round - polygonSdf(x, y, inner) : -polygonSdf(x, y, pts);
  const cov = aa(d);
  if (cov <= 0) return { cov: 0, h: 0, tone: 1 };
  const bevel = Math.max(texel * 1.5, round || Math.min(L, W) * 0.1);
  const b = smooth(0, bevel, d);
  return { cov, h: s.thick * (0.35 + 0.65 * b) + tilt, tone: 0.88 + 0.12 * b };
}

/** The radius that holds the whole shape from its centre, metres. */
export function shapeReach(s: ShapeInstance): number {
  return Math.hypot(s.L * 0.68, s.W * 0.5 + Math.abs(s.bend) * s.L * 0.5);
}

/** A target the stamp writes: a tile field, wrapped, or an atlas, clipped. */
export interface StampTarget {
  field: TileField;
  wrap: boolean;
  cover: Float32Array;
  /** Write alpha too. */
  alpha: boolean;
}

/**
 * Stamp one shape at (cx, cy) metres turned by `angle` radians, resting at `base` metres, in
 * `colour`; it covers where it is higher than what is there (soft over `soft` metres).
 */
export function stamp(
  t: StampTarget,
  s: ShapeInstance,
  cx: number,
  cy: number,
  angle: number,
  base: number,
  colour: [number, number, number],
  rough: number,
  soft: number,
  /** Drape over lower ground, sinking this far into it (metres); null: rigid at `base`. */
  drape: number | null = null,
): number {
  const f = t.field;
  const { w, h, tx, ty } = f;
  const R = shapeReach(s);
  const x0 = Math.floor((cx - R) / tx),
    x1 = Math.ceil((cx + R) / tx),
    y0 = Math.floor((cy - R) / ty),
    y1 = Math.ceil((cy + R) / ty);
  const c = Math.cos(angle),
    sn = Math.sin(angle);
  const texel = Math.min(tx, ty);
  let touched = 0;
  for (let iy = y0; iy <= y1; iy++) {
    let wy = iy;
    if (t.wrap) wy = ((iy % h) + h) % h;
    else if (iy < 0 || iy >= h) continue;
    const dy = (iy + 0.5) * ty - cy;
    for (let ix = x0; ix <= x1; ix++) {
      let wx = ix;
      if (t.wrap) wx = ((ix % w) + w) % w;
      else if (ix < 0 || ix >= w) continue;
      const dx = (ix + 0.5) * tx - cx;
      const lx = dx * c + dy * sn,
        ly = -dx * sn + dy * c;
      const r = shapeAt(s, lx, ly, texel);
      if (r.cov <= 0) continue;
      const i = wy * w + wx;
      const cur = f.height[i];
      // draped: where the ground under this texel is lower than the shape's resting height, the
      // shape follows it down (a leaf does not float over a drop beside a stone)
      const hs = (drape !== null ? Math.min(base, cur - drape) : base) + r.h;
      const k = r.cov * smooth(-soft, soft, hs - cur);
      if (k <= 0) continue;
      f.height[i] = cur + (Math.max(cur, hs) - cur) * k;
      f.colour[i * 3] += (colour[0] * r.tone - f.colour[i * 3]) * k;
      f.colour[i * 3 + 1] += (colour[1] * r.tone - f.colour[i * 3 + 1]) * k;
      f.colour[i * 3 + 2] += (colour[2] * r.tone - f.colour[i * 3 + 2]) * k;
      f.rough[i] += (rough - f.rough[i]) * k;
      if (t.alpha && f.alpha) f.alpha[i] += (1 - f.alpha[i]) * r.cov;
      if (k > t.cover[i]) t.cover[i] = k;
      touched++;
    }
  }
  return touched;
}
