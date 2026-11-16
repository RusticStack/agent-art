// Shape scatter: a stated shape placed many times (count, density or a share of the ground to
// cover), with size, width, thickness, turn and tilt ranges, colour from a ramp with variation,
// each raising its own height profile so the shapes overlap by height like a real litter layer;
// wrapped at the edges; seeded; density by a mask.
import {
  clamp01,
  maxWrap,
  ramp,
  rng,
  sampleWrap,
  smooth,
  wrapd,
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
import {
  SHAPE_DEFAULTS,
  SHAPES,
  stamp,
  type ShapeInstance,
  type ShapeName,
  type ShapeStatement,
} from "./shapes.ts";

export interface ScatterSpec {
  shape: ShapeStatement;
  count?: number;
  /** Shapes per square metre. */
  density?: number;
  /** Share of the ground the shapes should hide (0..0.99); the count follows from their size. */
  cover?: number;
  size_mm: number | V2;
  /** Width as a share of the length, or width_mm. */
  width?: number | V2;
  width_mm?: number | V2;
  thickness_mm?: number | V2;
  /** Turn range, degrees (default all round). */
  turn?: number | V2;
  /** Largest tilt, degrees (default 0). */
  tilt?: number;
  cup?: number | V2;
  curl?: number | V2;
  bend?: number | V2;
  rag?: number;
  colours: string | string[];
  /** Tone variation per shape, 0..1 (default 0.15). */
  vary?: number;
  roughness?: number | V2;
  /** "top": each shape rests on what is under its centre (default); "ground": on level_mm. */
  rest?: "top" | "ground";
  level_mm?: number;
  /** How far a shape sinks into what it rests on, mm (default a fifth of its thickness). */
  sink_mm?: number;
  /** Edge softness of the cover by height, mm (default 0.2). */
  soft_mm?: number;
  /** Positions: anywhere (default), or along rows: { rows: n, along: "x" | "y", jitter_mm }. */
  rows?: { count: number; along?: "x" | "y"; jitter_mm?: number };
  /** Sizes lean small above 1 (many small, few large): the size range is drawn as u^bias. */
  size_bias?: number;
  /** Keep shapes apart by this gap, mm, on their round outlines (largest placed first; they rest on level_mm, sunk by sink_mm). */
  apart_mm?: number;
  /** Colours: "stops" (default: each shape one of the stated colours) or "blend" (anywhere along the ramp). */
  pick?: "stops" | "blend";
  /** Contact shadow under raised edges (default on for leaves, chips, blades, pebbles and polygons); false: none. */
  shadow?: false | { reach_mm?: number; strength?: number };
  seed?: number;
}

type O = Record<string, unknown>;
const obj = (v: unknown): O => (v && typeof v === "object" ? (v as O) : {});

/** Rough area of one shape as a share of L x W. */
function areaShare(s: ShapeStatement): number {
  if (typeof s === "string")
    return (
      {
        leaf: 0.62,
        needle: 0.9,
        twig: 0.85,
        pebble: 0.76,
        chip: 0.65,
        blade: 0.5,
        stroke: 0.95,
      } as Record<ShapeName, number>
    )[s];
  const pts = "polygon" in s ? s.polygon : s.outline;
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [ax, ay] = pts[i],
      [bx, by] = pts[(i + 1) % pts.length];
    a += ax * by - bx * ay;
  }
  return Math.abs(a / 2);
}

function checkShape(s: unknown, what: string): ShapeStatement {
  if (typeof s === "string" && (SHAPES as readonly string[]).includes(s))
    return s as ShapeName;
  if (s && typeof s === "object") {
    const o = s as Record<string, unknown>;
    const pts = (o.polygon ?? o.outline) as unknown;
    if (
      Array.isArray(pts) &&
      pts.length >= 3 &&
      pts.every(
        (p) =>
          Array.isArray(p) &&
          p.length === 2 &&
          p.every((v) => typeof v === "number"),
      )
    )
      return s as ShapeStatement;
  }
  throw new Error(
    `${what}: shape must be one of ${SHAPES.join(", ")}, { polygon: [[x, y], ...], round: 0.1 } or { outline: [[x, y], ...] } (points in shares of length and width, -0.5..0.5)`,
  );
}

export interface ScatterOut {
  placed: number;
  tried: number;
  cover: Float32Array;
  line: string;
}

/**
 * Scatter shapes into the field (wrapped). `mask` (0..1 per texel) is the chance a shape is kept
 * where its centre falls.
 */
export function scatterShapes(
  f: TileField,
  spec: ScatterSpec,
  seed: number,
  mask: Float32Array | null,
  what = "scatter",
  alpha = false,
): ScatterOut {
  const shape = checkShape(spec.shape, what);
  const name = typeof shape === "string" ? shape : null;
  const size = range(spec.size_mm, [40, 40], `${what} size_mm`).map(
    (v) => v / 1000,
  ) as V2;
  if (!(size[0] > 0))
    throw new Error(`${what} size_mm must be above 0, e.g. size_mm: [40, 80]`);
  const minTile = Math.min(f.size[0], f.size[1]);
  if (size[1] > minTile / 2)
    throw new Error(
      `${what}: size_mm ${size[1] * 1000} is over half the tile (${(minTile * 500).toFixed(0)} mm); make the tile larger or the shapes smaller`,
    );
  const def = name
    ? SHAPE_DEFAULTS[name]
    : { width: [1, 1] as V2, thick: (W: number) => W * 0.2 };
  const widthShare = range(spec.width, def.width as V2, `${what} width`);
  const widthMm =
    spec.width_mm !== undefined
      ? range(spec.width_mm, [1, 1], `${what} width_mm`)
      : null;
  const thickMm =
    spec.thickness_mm !== undefined
      ? range(spec.thickness_mm, [1, 1], `${what} thickness_mm`)
      : null;
  const turn = range(spec.turn, [0, 360], `${what} turn`);
  const tilt = num(spec.tilt, name === "leaf" ? 8 : 0, `${what} tilt`, 0, 80);
  const cup = range(
    spec.cup,
    name === "leaf" ? [0.15, 0.35] : [0, 0],
    `${what} cup`,
  );
  const curl = range(
    spec.curl,
    name === "leaf" ? [0.02, 0.14] : [0, 0],
    `${what} curl`,
  );
  const bend = range(
    spec.bend,
    name === "twig" || name === "needle"
      ? [-0.12, 0.12]
      : name === "stroke" || name === "blade"
        ? [-0.04, 0.04]
        : [0, 0],
    `${what} bend`,
  );
  const rag = num(
    spec.rag,
    name === "stroke" ? 0.15 : 0,
    `${what} rag`,
    0,
    0.9,
  );
  const st = stops(spec.colours, what);
  const vary = num(spec.vary, 0.15, `${what} vary`, 0, 1);
  const rough = range(spec.roughness, [0.8, 0.85], `${what} roughness`);
  const soft = num(spec.soft_mm, 0.2, `${what} soft_mm`, 0, 100) / 1000;
  const rest = spec.rest ?? "top";
  const level = num(spec.level_mm, 0, `${what} level_mm`, -1000, 1000) / 1000;
  const area = f.size[0] * f.size[1];
  const meanL = (size[0] + size[1]) / 2;
  const meanW = widthMm
    ? (widthMm[0] + widthMm[1]) / 2000
    : (meanL * (widthShare[0] + widthShare[1])) / 2;
  const one = areaShare(shape) * meanL * meanW;
  let count: number;
  if (spec.count !== undefined)
    count = Math.round(num(spec.count, 0, `${what} count`, 0, 2e6));
  else if (spec.density !== undefined)
    count = Math.round(num(spec.density, 0, `${what} density`, 0, 1e7) * area);
  else {
    const c = num(spec.cover, 0.5, `${what} cover`, 0, 0.99);
    count = Math.round((-Math.log(1 - c) * area) / Math.max(1e-9, one));
  }
  if (count > 400000)
    throw new Error(
      `${what}: ${count} shapes is over 400000; state fewer (count) or larger shapes`,
    );
  const r = rng(seed);
  const cover = new Float32Array(f.w * f.h);
  const target = { field: f, wrap: true, cover, alpha };
  if (alpha && !f.alpha) f.alpha = new Float32Array(f.w * f.h);
  let placed = 0,
    tried = 0;
  const rows = spec.rows;
  const bias = num(spec.size_bias, 1, `${what} size_bias`, 0.2, 5);
  const apart =
    spec.apart_mm !== undefined
      ? num(spec.apart_mm, 0, `${what} apart_mm`, -1000, 1000) / 1000
      : null;
  // colours: each shape one stop of the ramp (a little toward its neighbours), so every colour
  // stated shows; "blend" draws anywhere along the ramp
  const pickStops = (spec.pick ?? "stops") === "stops" && st.length > 1;
  type Cand = {
    cx: number;
    cy: number;
    inst: ShapeInstance;
    ang: number;
    sink: number;
    col: [number, number, number];
    ro: number;
    R: number;
  };
  const cands: Cand[] = [];
  for (let k = 0; k < count; k++) {
    tried++;
    let cx = r() * f.size[0],
      cy = r() * f.size[1];
    if (rows) {
      const n = Math.max(1, Math.round(rows.count));
      const j = (rows.jitter_mm ?? 0) / 1000;
      const ri = k % n;
      if ((rows.along ?? "x") === "x")
        cy = ((ri + 0.5) / n) * f.size[1] + (r() - 0.5) * 2 * j;
      else cx = ((ri + 0.5) / n) * f.size[0] + (r() - 0.5) * 2 * j;
    }
    // with a mask, the mask is the chance a shape is kept where its centre falls
    const keep = mask
      ? sampleWrap(mask, f.w, f.h, cx / f.tx - 0.5, cy / f.ty - 0.5)
      : 1;
    const rr = [r(), r(), r(), r(), r(), r(), r(), r(), r(), r()];
    if (keep < 1 && rr[0] > keep) continue;
    const L = size[0] + (size[1] - size[0]) * Math.pow(rr[1], bias);
    const W = widthMm
      ? (widthMm[0] + (widthMm[1] - widthMm[0]) * rr[2]) / 1000
      : L * (widthShare[0] + (widthShare[1] - widthShare[0]) * rr[2]);
    const thick = thickMm
      ? (thickMm[0] + (thickMm[1] - thickMm[0]) * rr[3]) / 1000
      : def.thick(W);
    const ta = (tilt * rr[4] * Math.PI) / 180;
    const tdir = rr[5] * Math.PI * 2;
    const inst: ShapeInstance = {
      shape,
      L,
      W,
      thick,
      cup: cup[0] + (cup[1] - cup[0]) * rr[6],
      curl: curl[0] + (curl[1] - curl[0]) * rr[7],
      bend: bend[0] + (bend[1] - bend[0]) * rr[8],
      slopeX: Math.tan(ta) * Math.cos(tdir),
      slopeY: Math.tan(ta) * Math.sin(tdir),
      seed: (seed * 7919 + k) | 0,
      rag,
    };
    const ang = ((turn[0] + (turn[1] - turn[0]) * r()) * Math.PI) / 180;
    const sink = spec.sink_mm !== undefined ? spec.sink_mm / 1000 : thick * 0.2;
    const tone = 1 + vary * (r() * 2 - 1);
    const at = pickStops
      ? (Math.floor(rr[9] * st.length) + (r() - 0.5) * 0.5) / (st.length - 1)
      : rr[9];
    const c = ramp(st, at);
    const col: [number, number, number] = [
      clamp01(c[0] * tone),
      clamp01(c[1] * tone),
      clamp01(c[2] * tone),
    ];
    const ro = rough[0] + (rough[1] - rough[0]) * r();
    cands.push({ cx, cy, inst, ang, sink, col, ro, R: Math.max(L, W) / 2 });
  }
  // kept apart: the largest first, each only where it clears every shape already placed by the
  // stated gap (on their round outlines, wrapped)
  let list = cands;
  if (apart !== null) {
    list = [...cands].sort((a, b) => b.R - a.R);
    const maxR = list.length ? list[0].R : 0;
    const cell = Math.max(2 * maxR + apart, f.tx * 2);
    const gx = Math.max(1, Math.floor(f.size[0] / cell)),
      gy = Math.max(1, Math.floor(f.size[1] / cell));
    const grid: Cand[][] = Array.from({ length: gx * gy }, () => []);
    const kept: Cand[] = [];
    for (const c of list) {
      const ix = Math.floor((c.cx / f.size[0]) * gx) % gx,
        iy = Math.floor((c.cy / f.size[1]) * gy) % gy;
      let ok = true;
      for (let dy = -1; dy <= 1 && ok; dy++)
        for (let dx = -1; dx <= 1 && ok; dx++)
          for (const o of grid[
            ((((iy + dy) % gy) + gy) % gy) * gx + ((((ix + dx) % gx) + gx) % gx)
          ]) {
            const ddx = wrapd(c.cx - o.cx, f.size[0]),
              ddy = wrapd(c.cy - o.cy, f.size[1]);
            if (Math.hypot(ddx, ddy) < c.R + o.R + apart) {
              ok = false;
              break;
            }
          }
      if (!ok) continue;
      grid[iy * gx + ix].push(c);
      kept.push(c);
    }
    list = kept;
  }
  for (const c of list) {
    const base =
      rest === "top"
        ? sampleWrap(f.height, f.w, f.h, c.cx / f.tx - 0.5, c.cy / f.ty - 0.5) -
          c.sink
        : level - (apart !== null ? c.sink : 0);
    stamp(
      target,
      c.inst,
      c.cx,
      c.cy,
      c.ang,
      base,
      c.col,
      c.ro,
      soft,
      rest === "top" && name !== "pebble" && name !== "chip" ? c.sink : null,
    );
    placed++;
  }
  // contact shadow: a shape's raised edge shades what lies just below and beside it (stronger
  // where it stands higher over what it covers): baked into the colour
  const flat =
    name === null || name === "leaf" || name === "chip" || name === "blade";
  const sh =
    spec.shadow === false
      ? null
      : spec.shadow !== undefined || flat || name === "pebble"
        ? obj(spec.shadow)
        : null;
  let shadowLine = "";
  if (sh && placed) {
    const meanT = list.reduce((s, c) => s + c.inst.thick, 0) / list.length;
    const reach = Math.max(
      2 * Math.min(f.tx, f.ty),
      num(
        sh.reach_mm,
        Math.min(12, Math.max(1.5, meanL * 1000 * 0.06)),
        `${what} shadow.reach_mm`,
        0.1,
        200,
      ) / 1000,
    );
    const strength = num(sh.strength, 0.35, `${what} shadow.strength`, 0, 1);
    const depth = Math.max(meanT * 4, 0.002);
    const rpx = Math.min(
      24,
      Math.max(1, Math.round(reach / Math.min(f.tx, f.ty))),
    );
    const D = maxWrap(f.height, f.w, f.h, rpx, cover);
    for (let i = 0; i < D.length; i++) {
      const d = D[i] - f.height[i];
      if (!(d > 0)) continue;
      const k = 1 - strength * smooth(0, depth, d);
      f.colour[i * 3] *= k;
      f.colour[i * 3 + 1] *= k;
      f.colour[i * 3 + 2] *= k;
    }
    shadowLine = `; contact shadow ${fmm(reach)} out, ${Math.round(strength * 100)} % at ${fmm(depth)} below an edge`;
  }
  const kept =
    apart !== null
      ? `, kept ${fmm(apart)} apart (${placed} of ${cands.length} fitted)`
      : "";
  const line = `${placed} ${typeof shape === "string" ? shape : "polygon"} shapes${tried > placed ? ` (${tried} tried, the mask kept ${Math.round((placed / Math.max(1, tried)) * 100)} %)` : ""}, length ${fmm(size[0])} to ${fmm(size[1])}, width ${fmm(meanW)} on average, turn ${turn[0]} to ${turn[1]} deg${tilt ? `, tilt up to ${tilt} deg` : ""}${kept}; resting on ${rest === "top" ? "what is under each" : `${fmm(level)}`}${shadowLine}; wrapped at the edges, seed ${seed}`;
  return { placed, tried, cover, line };
}

registerKind(
  "scatter",
  (f: TileField, l: TileLayer, ctx: LayerContext) => {
    const out = scatterShapes(
      f,
      l as unknown as ScatterSpec,
      ctx.seed,
      ctx.mask,
      `scatter "${l.id}"`,
      l.alpha === true,
    );
    return { line: out.line, cover: out.cover };
  },
  `{ id: "leaves", kind: "scatter", shape: "leaf", cover: 0.8, size_mm: [40, 80], turn: [0, 360], tilt: 15, colours: ["#7a4a22", "#a8722e", "#5d3b1f"], roughness: [0.7, 0.85] }`,
);
