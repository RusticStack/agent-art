// Outline numbers per view: the model's silhouette in a view against a traced outline, as the
// gap from every point of the traced outline to the model's outline (median and worst, in picture
// pixels and metres, with the place of the worst), the share of the traced outline within a
// tolerance, the gap the other way and the overlap. Views with a stated elevation or distance
// project through their frame (ref/views.ts). One call for all views (`outlineNumbers`).
import type { RegionMesh } from "../kernel/mesh/types.ts";
import type { References } from "../ref/refset.ts";
import {
  findOutline,
  outlinePoints,
  viewFrame,
  type ViewFrame,
} from "../ref/views.ts";
import {
  distanceTo,
  fillPolygon,
  fillTriangles,
  gridOver,
  type Grid,
  type P2,
} from "./project.ts";

export type OutlineGap = {
  picture: string;
  view: string;
  outline: string;
  /** Model regions compared (all when not given). */
  body?: string;
  /** Traced outline to the model's outline. */
  median_px: number;
  worst_px: number;
  median_m: number;
  worst_m: number;
  /** Picture pixel and world point (metres) of the worst gap. */
  worst_at_px: P2;
  worst_at: [number, number, number];
  /** "outside": the model falls short of the traced outline there; "inside": the model sticks out past it. */
  worst_side: "model short" | "model over";
  /** Share of the traced outline within `tolerance` of the model's outline (0..1). */
  within: number;
  tolerance: number;
  /** Model outline to the traced outline: median and worst, metres. */
  back_median_m: number;
  back_worst_m: number;
  /** Intersection over union of the silhouette and the traced area (0..1). */
  overlap: number;
  /** Rasters for the picture (cells of `grid`). */
  grid: Grid;
  model: Uint8Array;
  modelEdge: Uint8Array;
  refEdge: Uint8Array;
  text: string;
};

function edgeOf(mask: Uint8Array, w: number, h: number): Uint8Array {
  const e = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!mask[i]) continue;
      if (
        x === 0 ||
        y === 0 ||
        x === w - 1 ||
        y === h - 1 ||
        !mask[i - 1] ||
        !mask[i + 1] ||
        !mask[i - w] ||
        !mask[i + w]
      )
        e[i] = 1;
    }
  return e;
}

const median = (a: number[]): number => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? s[Math.floor(s.length / 2)] : NaN;
};
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const r1 = (v: number) => Math.round(v * 10) / 10;

/** Triangle indices whose region name or op matches (all when `names` is empty). */
export function trianglesNamed(mesh: RegionMesh, names?: string[]): number[] {
  const want = new Set<number>();
  mesh.regions.forEach((r, i) => {
    if (
      !names?.length ||
      names.some(
        (n) => r.name === n || r.op === n || r.name.startsWith(`${n}:`),
      )
    )
      want.add(i);
  });
  const out: number[] = [];
  for (let t = 0; t < mesh.region.length; t++)
    if (want.has(mesh.region[t])) out.push(t);
  return out;
}

/** The silhouette of `tris` in a frame against an outline polygon (picture px). */
export function silhouetteGap(
  mesh: RegionMesh,
  frame: ViewFrame,
  poly: P2[],
  opts: {
    tolerance: number;
    tris?: number[];
    outline?: string;
    body?: string;
    /** More outlines that belong to the same silhouette (a bump on a body): the union is compared. */
    also?: P2[][];
  },
): OutlineGap {
  const tris = opts.tris ?? trianglesNamed(mesh);
  const P = mesh.positions;
  const T = mesh.triangles;
  const proj: P2[] = new Array(P.length / 3);
  for (let i = 0; i < proj.length; i++)
    proj[i] = frame.projector.px([P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]);
  let box: [number, number, number, number] = [
    Infinity,
    Infinity,
    -Infinity,
    -Infinity,
  ];
  const grow = (p: P2) => {
    box = [
      Math.min(box[0], p[0]),
      Math.min(box[1], p[1]),
      Math.max(box[2], p[0]),
      Math.max(box[3], p[1]),
    ];
  };
  for (const p of poly) grow(p);
  for (const q of opts.also ?? []) for (const p of q) grow(p);
  for (const t of tris) for (let k = 0; k < 3; k++) grow(proj[T[t * 3 + k]]);
  const g = gridOver(box, 4, 1200);
  const tp: P2[][] = tris.map((t) => [
    proj[T[t * 3]],
    proj[T[t * 3 + 1]],
    proj[T[t * 3 + 2]],
  ]);
  const model = fillTriangles(g, tp);
  const refMask = fillPolygon(g, poly);
  for (const q of opts.also ?? []) {
    const m2 = fillPolygon(g, q);
    for (let i = 0; i < m2.length; i++) if (m2[i]) refMask[i] = 1;
  }
  const modelEdge = edgeOf(model, g.w, g.h);
  const refEdge = edgeOf(refMask, g.w, g.h);
  const dModel = distanceTo(modelEdge, g.w, g.h);
  const dRef = distanceTo(refEdge, g.w, g.h);
  const cell = (p: P2): number => {
    const x = Math.min(g.w - 1, Math.max(0, Math.floor((p[0] - g.x0) * g.k)));
    const y = Math.min(g.h - 1, Math.max(0, Math.floor((p[1] - g.y0) * g.k)));
    return y * g.w + x;
  };
  // traced outline -> model outline, sampled along the traced sides
  const a: number[] = [];
  let worst = -1;
  let worstAt: P2 = poly[0] ?? [0, 0];
  const samples = opts.also?.length
    ? [poly, ...opts.also].flat().filter((p) => dRef[cell(p)] <= 1.5)
    : poly;
  for (const p of samples) {
    const d = dModel[cell(p)] / g.k;
    a.push(d);
    if (d > worst) ((worst = d), (worstAt = p));
  }
  const b: number[] = [];
  for (let i = 0; i < modelEdge.length; i++)
    if (modelEdge[i]) b.push(dRef[i] / g.k);
  let inter = 0;
  let uni = 0;
  for (let i = 0; i < model.length; i++) {
    if (model[i] && refMask[i]) inter++;
    if (model[i] || refMask[i]) uni++;
  }
  const m = frame.mpp;
  const tolPx = opts.tolerance / m;
  const within = a.length ? a.filter((d) => d <= tolPx).length / a.length : 0;
  const side = model[cell(worstAt)] ? "model over" : "model short";
  const w3 = frame.toWorld(worstAt).map(r3) as [number, number, number];
  const res = {
    picture: frame.picture,
    view: frame.view,
    outline: opts.outline ?? "",
    ...(opts.body ? { body: opts.body } : {}),
    median_px: r1(median(a)),
    worst_px: r1(Math.max(0, worst)),
    median_m: r3(median(a) * m),
    worst_m: r3(Math.max(0, worst) * m),
    worst_at_px: [r1(worstAt[0]), r1(worstAt[1])] as P2,
    worst_at: w3,
    worst_side: side as OutlineGap["worst_side"],
    within: Math.round(within * 1000) / 1000,
    tolerance: r3(opts.tolerance),
    back_median_m: r3((b.length ? median(b) : 0) * m),
    back_worst_m: r3((b.length ? Math.max(...b) : 0) * m),
    overlap: Math.round((inter / Math.max(1, uni)) * 1000) / 1000,
    grid: g,
    model,
    modelEdge,
    refEdge,
    text: "",
  };
  res.text =
    `${res.view}${frame.elevation ? ` (elevation ${frame.elevation} deg${frame.distance ? `, distance ${frame.distance} m` : ""})` : ""} ${res.outline}${res.body ? ` vs ${res.body}` : ""}: ` +
    `median ${res.median_m} m (${res.median_px} px), worst ${res.worst_m} m (${res.worst_px} px, ${side}) at px [${res.worst_at_px.join(", ")}]; ` +
    `${Math.round(within * 100)} % within ${res.tolerance} m; overlap ${Math.round(res.overlap * 100)} %`;
  return res;
}

export type OutlineRequest = {
  /** Outline name (and picture when two pictures hold that name). */
  outline: string;
  picture?: string;
  /** Model names (op ids or region names) to compare; all regions when left out. */
  body?: string | string[];
  /** Only the triangles on this side of the centre plane (a one-sided outline of a mirrored body). */
  side?: "+x" | "-x";
};

/**
 * Outline numbers for several outlines in one call. `tolerance` metres (default 1 % of the model's
 * longest extent). Each entry gets its numbers; one line per entry, worst first.
 */
export function outlineNumbers(
  mesh: RegionMesh,
  refs: References,
  list: OutlineRequest[],
  opts: { tolerance?: number; origin_px?: P2 | Record<string, P2> } = {},
): { gaps: OutlineGap[]; lines: string[]; frames: Map<string, ViewFrame> } {
  let lo = [Infinity, Infinity, Infinity];
  let hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < mesh.positions.length; i += 3)
    for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a], mesh.positions[i + a]);
      hi[a] = Math.max(hi[a], mesh.positions[i + a]);
    }
  lo = lo.map((v) => (Number.isFinite(v) ? v : 0));
  hi = hi.map((v) => (Number.isFinite(v) ? v : 0));
  const extent = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  const tolerance = opts.tolerance ?? Math.max(1e-4, 0.01 * extent);
  const frames = new Map<string, ViewFrame>();
  const gaps = list.map((q) => {
    const o = findOutline(refs, q.outline, q.picture);
    let f = frames.get(o.picture);
    if (!f) {
      f = viewFrame(refs, o.picture, { origin_px: opts.origin_px });
      frames.set(o.picture, f);
    }
    const names =
      q.body === undefined
        ? undefined
        : Array.isArray(q.body)
          ? q.body
          : [q.body];
    let tris = trianglesNamed(mesh, names);
    if (q.side) {
      const s = q.side === "+x" ? 1 : -1;
      const P = mesh.positions;
      const T = mesh.triangles;
      tris = tris.filter(
        (t) =>
          s * (P[T[t * 3] * 3] + P[T[t * 3 + 1] * 3] + P[T[t * 3 + 2] * 3]) > 0,
      );
    }
    if (!tris.length)
      throw new Error(
        `outline numbers: no model region matches body ${JSON.stringify(q.body)}; give an op id or a region name of the model`,
      );
    return silhouetteGap(mesh, f, outlinePoints(o, 1), {
      tolerance,
      tris,
      outline: o.name,
      body: names?.join("+"),
    });
  });
  const lines = [...gaps]
    .sort((a, b) => b.median_m - a.median_m)
    .map((g) => g.text);
  return { gaps, lines, frames };
}

/**
 * One sheet per gap: left the picture with the traced outline (cyan) and the model's outline (red)
 * over it, right the model's silhouette at the same scale with the traced outline over it; the
 * worst gap circled on both, numbers in the header. Returns the file written.
 */
export async function outlineSheet(
  gap: OutlineGap,
  picture: string | null,
  out: string,
): Promise<string> {
  const { decode, encodePng, renderCrop } =
    await import("../backends/picture.ts");
  const { existsSync } = await import("node:fs");
  const g = gap.grid;
  const W = g.w;
  const H = g.h;
  const gapPx = 12;
  const rgb = new Uint8Array((2 * W + gapPx) * H * 3).fill(30);
  const TW = 2 * W + gapPx;
  let pic: {
    width: number;
    height: number;
    channels: number;
    data: Uint8Array;
  } | null = null;
  if (picture && existsSync(picture)) pic = await decode(picture);
  const put = (x: number, y: number, c: [number, number, number]) => {
    const i = (y * TW + x) * 3;
    rgb[i] = c[0];
    rgb[i + 1] = c[1];
    rgb[i + 2] = c[2];
  };
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      // left: the picture (grey when there is none)
      let c: [number, number, number] = [70, 70, 76];
      if (pic) {
        const px = Math.floor(g.x0 + (x + 0.5) / g.k);
        const py = Math.floor(g.y0 + (y + 0.5) / g.k);
        if (px >= 0 && py >= 0 && px < pic.width && py < pic.height) {
          const j = (py * pic.width + px) * pic.channels;
          c = [pic.data[j], pic.data[j + 1], pic.data[j + 2]];
        }
      }
      if (gap.modelEdge[i]) c = [255, 50, 40];
      if (gap.refEdge[i]) c = [40, 230, 255];
      put(x, y, c);
      // right: the model's silhouette with the traced outline
      let d: [number, number, number] = gap.model[i]
        ? [175, 175, 180]
        : [46, 50, 60];
      if (gap.refEdge[i]) d = [40, 230, 255];
      put(W + gapPx + x, y, d);
    }
  const base = await encodePng({
    width: TW,
    height: H,
    channels: 3,
    data: rgb,
  });
  const top = 40;
  const cx = (gap.worst_at_px[0] - g.x0) * g.k;
  const cy = (gap.worst_at_px[1] - g.y0) * g.k + top;
  const esc = (s: string) => s.replace(/[<>&"]/g, "");
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${TW}" height="${H + top}">` +
    `<text x="6" y="16" font-family="sans-serif" font-size="14" fill="#eee">${esc(`${gap.view} ${gap.outline}${gap.body ? ` vs ${gap.body}` : ""}: median ${gap.median_m} m, worst ${gap.worst_m} m (${gap.worst_side}), ${Math.round(gap.within * 100)} % within ${gap.tolerance} m, overlap ${Math.round(gap.overlap * 100)} %`)}</text>` +
    `<text x="6" y="34" font-family="sans-serif" font-size="12" fill="#aaa">left: picture, traced outline cyan, model outline red; right: model at the same scale; circle: worst gap</text>` +
    [0, W + gapPx]
      .map(
        (dx) =>
          `<circle cx="${(cx + dx).toFixed(1)}" cy="${cy.toFixed(1)}" r="12" fill="none" stroke="#ffd84a" stroke-width="2.5"/>`,
      )
      .join("") +
    `</svg>`;
  await renderCrop(
    base,
    { x: 0, y: 0, w: TW, h: H },
    1,
    { left: 0, top },
    svg,
    out,
  );
  return out;
}

/**
 * The outline numbers of a model against a tracing state, in one call: per picture its silhouette
 * outline (default name "silhouette", else the largest outline) against the whole model, plus
 * per named body its listed outlines. With `out`, one sheet per entry.
 */
export async function compareOutlines(
  mesh: RegionMesh,
  refs: References & { files?: Record<string, string> },
  opts: {
    bodies?: Record<string, string[]>;
    silhouette?: string;
    tolerance?: number;
    out?: string;
    origin_px?: P2 | Record<string, P2>;
  } = {},
): Promise<{ gaps: OutlineGap[]; lines: string[]; sheets: string[] }> {
  const list: OutlineRequest[] = [];
  const silName = opts.silhouette ?? "silhouette";
  for (const p of refs.pictures) {
    const own = refs.outlines.filter((o) => o.picture === p.name && o.closed);
    if (!own.length) continue;
    const sil =
      own.find((o) => o.name === silName) ??
      own.reduce((a, o) =>
        o.bounds_px[2] * o.bounds_px[3] > a.bounds_px[2] * a.bounds_px[3]
          ? o
          : a,
      );
    list.push({ outline: sil.name, picture: p.name });
  }
  for (const [body, names] of Object.entries(opts.bodies ?? {}))
    for (const n of names) list.push({ outline: n, body });
  const r = outlineNumbers(mesh, refs, list, opts);
  const sheets: string[] = [];
  if (opts.out) {
    const { mkdirSync } = await import("node:fs");
    const { join } = await import("node:path");
    mkdirSync(opts.out, { recursive: true });
    for (const g of r.gaps) {
      const pic = refs.pictures.find((p) => p.name === g.picture);
      const file = join(
        opts.out,
        `outline-${g.picture}-${g.outline}${g.body ? `-${g.body}` : ""}.png`.replace(
          /[^\w.+-]/g,
          "_",
        ),
      );
      sheets.push(await outlineSheet(g, pic?.file ?? null, file));
    }
  }
  return { ...r, sheets };
}

/** One body in a perspective picture: its outline through the fitted camera against its mask. */
export type PerspectiveGap = {
  body: string;
  /** Intersection over union of the body as seen (hidden pieces left out) and its mask. */
  overlap: number;
  /** Median distance from the mask's border to the body's seen border, px and metres at its depth. */
  median_px: number;
  median_m: number;
  /** The body's centre minus the mask's centre, px (x right, y down) and metres at its depth. */
  shift_px: [number, number];
  shift_m: number;
  /** The body's mean distance from the camera, metres. */
  depth_m: number;
};

/** Distance to the nearest set pixel, per pixel (two-pass chamfer, 1 and 1.4). */
function chamfer(set: Uint8Array, W: number, H: number): Float32Array {
  const d = new Float32Array(W * H).fill(1e9);
  for (let i = 0; i < d.length; i++) if (set[i]) d[i] = 0;
  const D = Math.SQRT2;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      let v = d[i]!;
      if (x > 0) v = Math.min(v, d[i - 1]! + 1);
      if (y > 0) {
        v = Math.min(v, d[i - W]! + 1);
        if (x > 0) v = Math.min(v, d[i - W - 1]! + D);
        if (x < W - 1) v = Math.min(v, d[i - W + 1]! + D);
      }
      d[i] = v;
    }
  for (let y = H - 1; y >= 0; y--)
    for (let x = W - 1; x >= 0; x--) {
      const i = y * W + x;
      let v = d[i]!;
      if (x < W - 1) v = Math.min(v, d[i + 1]! + 1);
      if (y < H - 1) {
        v = Math.min(v, d[i + W]! + 1);
        if (x < W - 1) v = Math.min(v, d[i + W + 1]! + D);
        if (x > 0) v = Math.min(v, d[i + W - 1]! + D);
      }
      d[i] = v;
    }
  return d;
}

/** Border pixels of a set (set pixels with an unset 4-neighbour). */
function border(set: Uint8Array, W: number, H: number): Uint8Array {
  const b = new Uint8Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!set[i]) continue;
      if (
        x === 0 ||
        y === 0 ||
        x === W - 1 ||
        y === H - 1 ||
        !set[i - 1] ||
        !set[i + 1] ||
        !set[i - W] ||
        !set[i + W]
      )
        b[i] = 1;
    }
  return b;
}

/**
 * Per body: its outline as seen through a fitted perspective camera against its mask in the
 * picture (`depthRender` gives the body per pixel). A mirrored body's two copies are one body.
 */
export function perspectiveGaps(
  seenBody: Int32Array,
  bodyNames: string[],
  invDepth: Float64Array,
  focalPx: number,
  W: number,
  H: number,
  parts: { body: string; mask: Uint8Array }[],
): { gaps: PerspectiveGap[]; lines: string[] } {
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  const r1 = (v: number) => Math.round(v * 10) / 10;
  const gaps: PerspectiveGap[] = [];
  for (const p of parts) {
    const name = p.body.replace(/\.m$/, "");
    const ids = new Set(
      bodyNames.map((b, i) => (b === name ? i : -1)).filter((i) => i >= 0),
    );
    const seen = new Uint8Array(W * H);
    const want = new Uint8Array(W * H);
    let inter = 0;
    let uni = 0;
    const cs = [0, 0, 0];
    const cm = [0, 0, 0];
    let depth = 0;
    for (let i = 0; i < W * H; i++) {
      const s = ids.has(seenBody[i]!);
      const m = p.mask[i]! >= 128;
      if (s) {
        seen[i] = 1;
        cs[0] += i % W;
        cs[1] += Math.floor(i / W);
        cs[2]++;
        depth += 1 / invDepth[i]!;
      }
      if (m) {
        want[i] = 1;
        cm[0] += i % W;
        cm[1] += Math.floor(i / W);
        cm[2]++;
      }
      if (s && m) inter++;
      if (s || m) uni++;
    }
    if (!cs[2] || !cm[2]) {
      gaps.push({
        body: name,
        overlap: 0,
        median_px: Infinity,
        median_m: Infinity,
        shift_px: [0, 0],
        shift_m: Infinity,
        depth_m: 0,
      });
      continue;
    }
    depth /= cs[2];
    const mpp = depth / focalPx;
    const dt = chamfer(border(seen, W, H), W, H);
    const wb = border(want, W, H);
    const ds: number[] = [];
    for (let i = 0; i < W * H; i++) if (wb[i]) ds.push(dt[i]!);
    ds.sort((a, b) => a - b);
    const med = ds[Math.floor(ds.length / 2)] ?? 0;
    const shift: [number, number] = [
      cs[0] / cs[2] - cm[0] / cm[2],
      cs[1] / cs[2] - cm[1] / cm[2],
    ];
    gaps.push({
      body: name,
      overlap: uni ? inter / uni : 0,
      median_px: r1(med),
      median_m: r3(med * mpp),
      shift_px: [r1(shift[0]), r1(shift[1])],
      shift_m: r3(Math.hypot(shift[0], shift[1]) * mpp),
      depth_m: r3(depth),
    });
  }
  const lines = gaps.map((g) =>
    Number.isFinite(g.median_px)
      ? `perspective ${g.body}: median ${g.median_px} px (${g.median_m} m at ${g.depth_m} m), overlap ${Math.round(g.overlap * 100)} %, centre off by [${g.shift_px.join(", ")}] px (${g.shift_m} m; x right, y down)`
      : `perspective ${g.body}: not seen through the camera, or its mask is empty`,
  );
  return { gaps, lines };
}
