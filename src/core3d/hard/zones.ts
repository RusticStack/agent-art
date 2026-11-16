// Zones across a profile body: a region of the side view that stands proud of the flat side or
// sits back from it by a stated amount, with a stated edge, as part of the same body. The panel
// statement takes them:
//   panel: { region: <loop> | { above: [[u, v], ...] } | { below: [[u, v], ...] },
//            raise | depth, edge?: "sharp" | { chamfer: [w, d] } | { round: r }, on? }
// - region: a closed outline in the side view (it may reach past the body's outline: the body
//   clips it), or every point above (below) a polyline that runs across the body.
// - the region's outline is where the step leaves the face: a raised zone's wall stands on it and
//   its chamfer or round runs inward over the top; a sunk zone's chamfer or round starts on it and
//   falls inward to the wall.
// - chamfer [w, d]: w metres across, d metres down (d up to the step's height); round r: a quarter
//   round of r (r up to the step's height). The rest of the step is a wall.
// The top (or floor) follows the face as the panel's does; the edge is set from the flat side's
// level (the swell's width and centre where it has one).
// Faces: <id>:panel_top (raise) or panel_floor (depth), panel_wall, panel_edge (the chamfer or
// round); where a raised zone reaches the outline its rim keeps the outline side's name.

import type { Cad, Vec3 } from "../backends/cad.ts";
import { KernelError, fmt } from "../kernel/exact/errors.ts";
import { Part } from "../kernel/exact/part.ts";
import type { LoopSpec, PlaneName, V2 } from "../kernel/exact/section.ts";
import { buildBorderBody } from "./border.ts";
import { loopArea } from "./wavefront.ts";

export type ZoneEdge =
  "sharp" | { chamfer: [number, number] | number } | { round: number };

export type ZoneRegion =
  LoopSpec | { above: V2[] } | { below: V2[] } | { loop: LoopSpec };

export interface ZoneCtx {
  cad: Cad;
  id: string;
  plane: PlaneName;
  c0: number;
  ax: { u: Vec3; v: Vec3; n: Vec3 };
  /** The flat side's width and middle offset at a point of the side view. */
  faceAt: (p: V2) => { w: number; c: number };
  /** The swell's axis and where its thickness changes (null: one width). */
  swell: {
    axis: "u" | "v";
    changes: [number, number];
    extraCuts?: number[];
  } | null;
}

function bad(id: string, cause: string, retry: string): never {
  throw new KernelError(
    "profile.detail",
    `profile "${id}": ${cause}`,
    "",
    retry,
  );
}

const FIX =
  "give panel: { region: { above: [[0, 0.03], [0.3, 0.03]] }, raise: 0.0015, edge: { chamfer: [0.001, 0.0005] } }";

/** True when a panel statement uses a region or an edge (a zone). */
export const isZone = (p: unknown): boolean =>
  !!p &&
  typeof p === "object" &&
  ("region" in (p as object) || "edge" in (p as object));

/** A polyline of points [[u, v], ...] (at least two, u or v not all one value). */
function polyline(id: string, pts: unknown, what: string): V2[] {
  if (
    !Array.isArray(pts) ||
    pts.length < 2 ||
    pts.some(
      (p) =>
        !Array.isArray(p) ||
        p.length !== 2 ||
        !p.every((x) => typeof x === "number" && Number.isFinite(x)),
    )
  )
    bad(
      id,
      `panel region ${what} must be a list of [u, v] points, two or more.`,
      FIX,
    );
  return pts as V2[];
}

/** The loop's points (arcs through a point as their ends and middle). */
function loopPoints(l: LoopSpec): V2[] {
  const out: V2[] = [l.start];
  for (const s of l.segments) {
    if ("through" in s) out.push(s.through);
    out.push(s.to);
  }
  const a = out[0]!;
  const z = out[out.length - 1]!;
  if (Math.hypot(a[0] - z[0], a[1] - z[1]) < 1e-12) out.pop();
  return out;
}

/**
 * The region as a counter-clockwise polygon in the side view: a closed outline as given, or the
 * part above (below) a polyline, closed far past the body's bounds `box`.
 */
export function zonePolygon(
  id: string,
  region: unknown,
  box: { min: V2; max: V2 },
  margin: number,
): { poly: V2[]; what: string } {
  if (!region || typeof region !== "object")
    bad(
      id,
      "panel region must be a loop or { above | below: [[u, v], ...] }.",
      FIX,
    );
  const r = region as Record<string, unknown>;
  let poly: V2[];
  let what: string;
  if ("above" in r || "below" in r) {
    const up = "above" in r;
    const line = polyline(id, up ? r.above : r.below, up ? "above" : "below");
    // ordered along u; the ends run straight out past the body
    const pts = [...line].sort((p, q) => p[0] - q[0]);
    const u0 = Math.min(box.min[0], pts[0]![0]) - margin;
    const u1 = Math.max(box.max[0], pts[pts.length - 1]![0]) + margin;
    const vEdge = up ? box.max[1] + margin : box.min[1] - margin;
    const run: V2[] = [[u0, pts[0]![1]], ...pts, [u1, pts[pts.length - 1]![1]]];
    poly = up
      ? [...run, [u1, vEdge], [u0, vEdge]]
      : [[u0, vEdge], [u1, vEdge], ...run.slice().reverse()];
    what = `${up ? "above" : "below"} the line from (${fmt(pts[0]![0])}, ${fmt(pts[0]![1])}) to (${fmt(pts[pts.length - 1]![0])}, ${fmt(pts[pts.length - 1]![1])}) m`;
  } else {
    const l = ("loop" in r ? r.loop : r) as LoopSpec;
    if (!l || !Array.isArray(l.start) || !Array.isArray(l.segments))
      bad(
        id,
        "panel region must be a loop { start, segments } or { above | below: [[u, v], ...] }.",
        FIX,
      );
    poly = loopPoints(l);
    what = `a region of ${poly.length} points`;
  }
  // drop repeated points
  poly = poly.filter((p, i) => {
    const q = poly[(i + 1) % poly.length]!;
    return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-9;
  });
  if (poly.length < 3 || Math.abs(loopArea(poly)) < 1e-10)
    bad(id, `panel region ${what} has no area.`, FIX);
  if (loopArea(poly) < 0) poly = poly.slice().reverse();
  return { poly, what };
}

/** The edge as ring points from the region's outline: [inset, height] in metres. */
function edgeRings(
  id: string,
  edge: ZoneEdge,
  k: number,
  sink: boolean,
  over: number,
): { pts: [number, number][]; word: string } {
  const H = k + over;
  if (edge === "sharp" || edge === undefined) {
    const e = 1e-5;
    return {
      pts: [
        [0, 0],
        [e, H],
      ],
      word: "sharp",
    };
  }
  if (typeof edge === "object" && "chamfer" in edge) {
    const c = edge.chamfer;
    const [w, d] = Array.isArray(c) ? c : [c, c];
    if (!(w > 0 && d > 0))
      bad(
        id,
        `panel edge chamfer ${JSON.stringify(c)} needs w and d above 0.`,
        FIX,
      );
    if (d > k + 1e-12)
      bad(
        id,
        `panel edge chamfer falls ${fmt(d)} m, more than the step's ${fmt(k)} m.`,
        `give chamfer: [${fmt(w)}, ${fmt(k)}] or less`,
      );
    const e = Math.max(1e-6, 0.002 * w);
    const pts: [number, number][] = [[0, 0]];
    if (sink) {
      pts.push([w, d], [w + e, H]);
    } else {
      if (k - d > 1e-9) pts.push([e, k - d]);
      const x0 = k - d > 1e-9 ? e : 0;
      // the chamfer's line carried on past the top, where the face clips it
      pts.push([x0 + w + (w * over) / d, H]);
    }
    return { pts, word: `chamfer ${fmt(w)} x ${fmt(d)} m` };
  }
  if (typeof edge === "object" && "round" in edge) {
    const r = edge.round;
    if (!(r > 0))
      bad(id, `panel edge round ${JSON.stringify(r)} is not above 0.`, FIX);
    if (r > k + 1e-12)
      bad(
        id,
        `panel edge round ${fmt(r)} m is more than the step's ${fmt(k)} m.`,
        `give round: ${fmt(k)} or less`,
      );
    const e = Math.max(1e-6, 0.002 * r);
    const th = [30, 60, 90].map((a) => (a * Math.PI) / 180);
    const pts: [number, number][] = [[0, 0]];
    if (sink) {
      for (const t of th) pts.push([r * Math.sin(t), r * (1 - Math.cos(t))]);
      pts.push([r + e, H]);
    } else {
      const x0 = k - r > 1e-9 ? e : 0;
      if (x0) pts.push([e, k - r]);
      for (const t of th)
        pts.push([x0 + r * (1 - Math.cos(t)), k - r + r * Math.sin(t)]);
      pts.push([x0 + r + over, H]);
    }
    return { pts, word: `round ${fmt(r)} m` };
  }
  return bad(
    id,
    `panel edge ${JSON.stringify(edge)} is not sharp, chamfer or round.`,
    FIX,
  );
}

/**
 * Adds one zone on side s: raised by `raise` or sunk by `depth`, with its edge. Returns the reply
 * line.
 */
export function addZone(
  c: ZoneCtx,
  body: Part,
  poly: V2[],
  what: string,
  s: 1 | -1,
  depth: number,
  raise: number,
  edge: ZoneEdge,
  word = "panel",
): string {
  const sink = depth > 0;
  const k = sink ? depth : raise;
  // the slab past the face (sink: its outer side; raise: its top, clipped by the moved body)
  const over = 2e-4;
  const er = edgeRings(c.id, edge ?? "sharp", k, sink, over);
  const W = er.pts[er.pts.length - 1]![0];
  const D = er.pts[er.pts.length - 1]![1];
  const rings = er.pts.map(([x, h]) => [x / W, h / D] as [number, number]);
  const axis = c.swell?.axis ?? "u";
  const face = (x: number) => c.faceAt(axis === "v" ? [0, x] : [x, 0]);
  // the slab's two levels along the normal (from c0): outer and inner
  const levels = (x: number): [number, number] => {
    const f = face(x);
    const F = f.c + (s * f.w) / 2;
    return sink
      ? [F + s * 0.002, F - s * (k + over)]
      : [F + s * (k + over), f.c];
  };
  const bordered = sink ? -s : s;
  let slab: Part;
  try {
    slab = buildBorderBody(c.cad, c.id, {
      outline: {
        start: poly[0]!,
        segments: poly.slice(1).map((q) => ({ to: q })),
        close: true,
      } as LoopSpec,
      plane: c.plane,
      width: Math.abs(levels(0)[0] - levels(0)[1]),
      centre: c.c0,
      widthAt: (x) => {
        const [a, b] = levels(x);
        return Math.abs(a - b);
      },
      centreAt: (x) => {
        const [a, b] = levels(x);
        return (a + b) / 2;
      },
      changes: c.swell?.changes ?? null,
      ...(c.swell?.extraCuts ? { extraCuts: c.swell.extraCuts } : {}),
      ...(axis === "v" ? { along: "v" as const } : {}),
      weight: () => W,
      drop: D,
      scaleDrop: false,
      profile: "chamfer",
      facets: rings.length - 1,
      rings,
      sides: { plus: bordered > 0, minus: bordered < 0 },
      word,
      faceName: (kind) =>
        kind === "wall"
          ? `${word}_wall`
          : kind === "facet"
            ? `${word}_edge`
            : sink
              ? `${word}_floor`
              : `${word}_top`,
    }).part;
  } catch (e) {
    const m = (e as Error).message;
    return bad(
      c.id,
      `panel ${what}: its ${sink ? "sunk" : "raised"} zone with a ${er.word} edge could not be made (${m.slice(0, 200)}).`,
      "give a smaller edge, or a region wider than twice the edge",
    );
  }
  const k2 = sink ? -k : k;
  const moved = body.transformed({
    move: [c.ax.n[0] * s * k2, c.ax.n[1] * s * k2, c.ax.n[2] * s * k2],
  } as never);
  // the moved body's flat sides are the zone's top or floor; its other faces keep their names
  moved.rename(
    (f) =>
      f.op === c.id && /^(side|border|pillow)_[a-z]+$/.test(f.role)
        ? `${c.id}:${word}_${sink ? "floor" : "top"}`
        : null,
    { merge: true },
  );
  const miss = (e: unknown) =>
    (e as { code?: string }).code === "boolean.miss" ||
    /leaves nothing|does not touch/.test((e as Error).message ?? "");
  let none = "";
  try {
    if (sink) {
      // the slab may lie wholly above the moved face (a region where the face already falls,
      // as on a border): nothing to take off it
      try {
        slab.cut(moved);
      } catch (e) {
        if (!miss(e)) throw e;
      }
      moved.dispose();
      try {
        body.cut(slab);
      } catch (e) {
        if (!miss(e)) throw e;
        none = "it takes nothing off: the face there already lies deeper";
      }
    } else {
      try {
        slab.intersect(moved);
      } catch (e) {
        if (!miss(e)) throw e;
        none = "it adds nothing: the region lies off the body";
      }
      moved.dispose();
      if (!none) body.join(slab);
      else slab.dispose();
    }
  } catch (e) {
    slab.dispose();
    throw e;
  }
  if (none)
    return `panel ${what}: ${sink ? `sunk ${fmt(k)} m` : `raised ${fmt(k)} m`}, edge ${er.word}: ${none}; check the region against the outline and the border`;
  return `panel ${what}: ${sink ? `sunk ${fmt(k)} m` : `raised ${fmt(k)} m`}, edge ${er.word}; faces ${c.id}:${word}_${sink ? "floor" : "top"}, ${c.id}:${word}_wall${er.word === "sharp" ? "" : `, ${c.id}:${word}_edge`}`;
}
