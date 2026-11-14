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
    const tris = trianglesNamed(mesh, names);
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
