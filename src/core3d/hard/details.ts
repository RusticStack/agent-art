// Details that follow a profile's own outline, made in the same statement as the body:
// - loop: { inner, section }: an inner outline (a guard, a ring handle) whose edges take the same
//   section as the outer ones: { round: m } | { chamfer: m } | { cove: m } | { pillow } | { border }.
// - ridges: { on, along, inset?, count | pitch, width, height, length, lean?, section?, ends?, band? }:
//   bars lying ON a flat side along a stretch of the outline (not past it), each starting `inset`
//   in from the edge and running `length` inward, turned `lean` degrees toward the stretch's
//   end; section "round" (a faceted half round) or "flat"; ends "round" or "square"; band: a
//   raised strip along the stretch under them { width, height }.
// - panel: { offset, from?, to?, along?, depth | raise, corner?, on? }: the outline offset in by
//   `offset` over a stretch, closed by a straight line across, pressed in by `depth` or raised by
//   `raise` (the floor or top follows the face: a pillowed face stays pillowed).
// - band: { along | from, to, offset?, width, depth | raise, on? }: a strip following a stretch
//   of the outline round its corners and fillets, from `offset` to `offset + width` in.
// Stretches are named outline sides: along: ["front", "low"], or from / to in the outline's order.
// Faces: <id>:ridge_top (the round facets), ridge_foot (walls and ends), band_top, band_side (ridges' band); <id>:panel_floor or
// panel_top, panel_wall; <id>:band_floor or band_top, band_wall.

import type { Cad, Vec3 } from "../backends/cad.ts";
import { KernelError, fmt } from "../kernel/exact/errors.ts";
import { Part } from "../kernel/exact/part.ts";
import type {
  CircleSpec,
  LoopSpec,
  PlaneName,
  V2,
} from "../kernel/exact/section.ts";
import { directionWord } from "../place/frame.ts";
import { addRefLine, planeAxes } from "./refs.ts";
import { pointIn, sectionPolylines } from "./border.ts";
import type { BorderSpec, PolyLoop } from "./border.ts";
import type { PillowSpec } from "./shaped.ts";
import { SweepError, insetLoops, loopArea } from "./wavefront.ts";
import { addZone, isZone, zonePolygon } from "./zones.ts";
import type { ZoneCtx, ZoneEdge, ZoneRegion } from "./zones.ts";

export interface LoopShape {
  inner: LoopSpec | CircleSpec;
  section:
    | { round: number }
    | { chamfer: number }
    | { cove: number }
    | { pillow: PillowSpec }
    | { border: BorderSpec };
}

export interface FaceRidgeSpec {
  on: string;
  along?: string[] | string;
  from?: string;
  to?: string;
  inset?: number;
  count?: number;
  pitch?: number;
  margin?: number;
  width: number;
  height: number;
  length: number | number[];
  lean?: number;
  section?: "round" | "flat";
  ends?: "round" | "square";
  band?: { width: number; height: number };
  /**
   * Grooves instead of bars: each one cut into the stretch's face (the outline side), `length`
   * deep along its lean from the edge, `width` wide, and `height` deep into the body from each
   * side named by `on` (half the body's width or more: through, open on both sides). The side
   * shows only the grooves' ends as slits. Faces <id>:groove_wall, groove_floor.
   */
  cut?: boolean;
}

export interface PanelSpec {
  offset?: number;
  from?: string;
  to?: string;
  along?: string[];
  depth?: number;
  raise?: number;
  corner?: number;
  on?: string;
  /** A zone: a region of the side view instead of the offset outline (`zones.ts`). */
  region?: ZoneRegion;
  /** The step's edge: "sharp" (default), { chamfer: [w, d] } or { round: r } (`zones.ts`). */
  edge?: ZoneEdge;
}

export interface BandSpec {
  along?: string[] | string;
  from?: string;
  to?: string;
  offset?: number;
  width: number;
  depth?: number;
  raise?: number;
  on?: string;
}

export const isFaceRidges = (r: unknown): r is FaceRidgeSpec =>
  !!r &&
  typeof r === "object" &&
  ("on" in (r as object) || "along" in (r as object)) &&
  !(r as { wrap?: boolean }).wrap;

function bad(id: string, cause: string, retry: string): never {
  throw new KernelError(
    "profile.detail",
    `profile "${id}": ${cause}`,
    "",
    retry,
  );
}

const sub = (a: V2, b: V2): V2 => [a[0] - b[0], a[1] - b[1]];
const len = (a: V2) => Math.hypot(a[0], a[1]);
const dot2 = (a: V2, b: V2) => a[0] * b[0] + a[1] * b[1];
const cross2 = (a: V2, b: V2) => a[0] * b[1] - a[1] * b[0];

/** A loop statement as holes and a border (or a pillow). */
export function loopBorder(
  id: string,
  loop: LoopShape,
  width: number,
): {
  inner: LoopSpec | CircleSpec;
  border?: BorderSpec;
  across?: { pillow: PillowSpec };
} {
  const fix =
    "give loop: { inner: { start, segments, close: true }, section: { round: 0.003 } }";
  if (!loop || typeof loop !== "object" || !loop.inner || !loop.section)
    bad(id, "a loop needs inner (the inner outline) and section.", fix);
  const s = loop.section as Record<string, unknown>;
  const size = (k: string) => {
    const v = s[k];
    if (!(typeof v === "number" && v > 0))
      bad(
        id,
        `loop section ${k} ${JSON.stringify(v)} is not a size above 0.`,
        fix,
      );
    if (v >= width / 2)
      bad(
        id,
        `loop section ${k} ${fmt(v)} m is half the loop's depth (${fmt(width)} m) or more.`,
        `give ${k}: ${fmt(Math.floor(width * 0.45 * 1e5) / 1e5)} or less`,
      );
    return v;
  };
  if ("round" in s) {
    const r = size("round");
    return {
      inner: loop.inner,
      border: { width: r, drop: r, profile: "round", facets: 3 },
    };
  }
  if ("chamfer" in s) {
    const r = size("chamfer");
    return {
      inner: loop.inner,
      border: { width: r, drop: r, profile: "chamfer", facets: 1 },
    };
  }
  if ("cove" in s) {
    const r = size("cove");
    return {
      inner: loop.inner,
      border: { width: r, drop: r, profile: "cove", facets: 3 },
    };
  }
  if ("pillow" in s)
    return { inner: loop.inner, across: { pillow: s.pillow as PillowSpec } };
  if ("border" in s)
    return { inner: loop.inner, border: s.border as BorderSpec };
  return bad(
    id,
    `loop section ${JSON.stringify(s)} is not round, chamfer, cove, pillow or border.`,
    fix,
  );
}

/** The edges of a stretch, in the statement's order, as a run of one loop's polyline edges. */
function stretchOf(
  id: string,
  what: string,
  loops: PolyLoop[],
  order: string[],
  st: { along?: string[] | string; from?: string; to?: string },
): { loop: number; edges: number[]; names: string[] } {
  let names: string[];
  if (st.along !== undefined)
    names = (Array.isArray(st.along) ? st.along : [st.along]).map(String);
  else if (st.from !== undefined && st.to !== undefined) {
    const i = order.indexOf(String(st.from));
    const j = order.indexOf(String(st.to));
    if (i < 0 || j < 0)
      bad(
        id,
        `${what} from "${st.from}" to "${st.to}": no outline side has that name.`,
        `name sides of the outline: ${order.slice(0, 16).join(", ")}`,
      );
    names = [];
    for (let k = i; ; k = (k + 1) % order.length) {
      names.push(order[k]!);
      if (k === j) break;
    }
  } else
    return bad(
      id,
      `${what} needs along: [sides] or from and to.`,
      `give along: ["${order[0]}"]`,
    );
  const set = new Set(names);
  for (let li = 0; li < loops.length; li++) {
    const l = loops[li]!;
    const n = l.pts.length;
    const on = l.names.map((x) => set.has(x));
    if (!on.some(Boolean)) continue;
    if (on.every(Boolean))
      return { loop: li, edges: l.pts.map((_, i) => i), names };
    // the longest run of stretch edges round the loop
    let best: number[] = [];
    for (let s = 0; s < n; s++) {
      if (!on[s] || on[(s - 1 + n) % n]) continue;
      const run: number[] = [];
      for (let k = 0; k < n && on[(s + k) % n]; k++) run.push((s + k) % n);
      if (run.length > best.length) best = run;
    }
    // the statement's order: a loop that was turned to run counter-clockwise runs backward
    const first = l.names[best[0]!]!;
    const last = l.names[best[best.length - 1]!]!;
    if (names.indexOf(first) > names.indexOf(last)) best.reverse();
    return { loop: li, edges: best, names };
  }
  return bad(
    id,
    `${what}: no outline side is named ${names.map((x) => `"${x}"`).join(", ")}.`,
    `name sides of the outline: ${order.slice(0, 16).join(", ")}`,
  );
}

/** Sides by word: "both", or the plane's two side words. */
function sidesOf(
  id: string,
  on: string | undefined,
  plus: string,
  minus: string,
): (1 | -1)[] {
  const w = on ?? "both";
  if (w === "both") return [1, -1];
  if (w === plus) return [1];
  if (w === minus) return [-1];
  return bad(
    id,
    `on "${w}" is not "both", "${plus}" or "${minus}".`,
    `give on: "${plus}"`,
  );
}

/** The stretch offset in by d: the top edges whose source edge lies on the stretch, in order. */
function insetChain(
  id: string,
  what: string,
  loops: PolyLoop[],
  stretch: { loop: number; edges: number[] },
  d: number,
): V2[] {
  const L = loops[stretch.loop]!;
  const nL = L.pts.length;
  if (d <= 1e-12) {
    const pts = stretch.edges.map((i) => L.pts[i]!);
    const last = stretch.edges[stretch.edges.length - 1]!;
    const fwd =
      stretch.edges.length < 2 ||
      stretch.edges[1] === (stretch.edges[0]! + 1) % nL;
    pts.push(L.pts[fwd ? (last + 1) % nL : last]!);
    if (!fwd) {
      // a backward run: edge i runs from pts[i + 1] to pts[i]
      return [
        L.pts[(stretch.edges[0]! + 1) % nL]!,
        ...stretch.edges.map((i) => L.pts[i]!),
      ];
    }
    return pts;
  }
  let base = 0;
  for (let k = 0; k < stretch.loop; k++) base += loops[k]!.pts.length;
  const want = new Set(stretch.edges.map((i) => base + i));
  let r;
  try {
    r = insetLoops(
      loops.map((l) => l.pts),
      d,
    );
  } catch (e) {
    if (e instanceof SweepError)
      bad(
        id,
        `${what}: the offset outline could not be made (${e.message}).`,
        "give a smaller offset",
      );
    throw e;
  }
  let best: V2[] = [];
  r.loops.forEach((lp, k) => {
    const src = r.src[k]!;
    const n = lp.length;
    const on = src.map((s) => want.has(s));
    if (on.every(Boolean)) {
      if (n > best.length) best = [...lp, lp[0]!];
      return;
    }
    for (let s = 0; s < n; s++) {
      if (!on[s] || on[(s - 1 + n) % n]) continue;
      const run: V2[] = [];
      let k2 = 0;
      for (; k2 < n && on[(s + k2) % n]; k2++) run.push(lp[(s + k2) % n]!);
      run.push(lp[(s + k2) % n]!);
      if (run.length > best.length) best = run;
    }
  });
  if (best.length < 2)
    bad(
      id,
      `${what}: the outline offset ${fmt(d)} m in leaves nothing of the stretch (the body is narrower there).`,
      `give a smaller offset than ${fmt(d)} m`,
    );
  // the statement's order
  const fwd =
    stretch.edges.length < 2 ||
    stretch.edges[1] === (stretch.edges[0]! + 1) % nL;
  return fwd ? best : best.slice().reverse();
}

function segHit(p: V2, p2: V2, q: V2, q2: V2): boolean {
  const r = sub(p2, p);
  const s = sub(q2, q);
  const den = cross2(r, s);
  if (Math.abs(den) < 1e-18) return false;
  const t = cross2(sub(q, p), s) / den;
  const u = cross2(sub(q, p), r) / den;
  return t > 1e-9 && t < 1 - 1e-9 && u > 1e-9 && u < 1 - 1e-9;
}

function simple(poly: V2[]): boolean {
  const n = poly.length;
  for (let i = 0; i < n; i++)
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segHit(poly[i]!, poly[(i + 1) % n]!, poly[j]!, poly[(j + 1) % n]!))
        return false;
    }
  return true;
}

/** Rounds corners that turn more than 25 degrees by arcs of radius r (4 pieces), clamped to the sides. */
function roundCorners(poly: V2[], r: number): V2[] {
  if (!(r > 0)) return poly;
  const n = poly.length;
  const out: V2[] = [];
  for (let i = 0; i < n; i++) {
    const a = poly[(i - 1 + n) % n]!;
    const b = poly[i]!;
    const c = poly[(i + 1) % n]!;
    const u = sub(a, b);
    const v = sub(c, b);
    const lu = len(u);
    const lv = len(v);
    const ang = Math.acos(Math.max(-1, Math.min(1, dot2(u, v) / (lu * lv))));
    const turn = Math.PI - ang;
    if (turn < (25 * Math.PI) / 180) {
      out.push(b);
      continue;
    }
    let t = r / Math.tan(ang / 2);
    t = Math.min(t, 0.45 * lu, 0.45 * lv);
    const p0: V2 = [b[0] + (u[0] / lu) * t, b[1] + (u[1] / lu) * t];
    const p1: V2 = [b[0] + (v[0] / lv) * t, b[1] + (v[1] / lv) * t];
    // a quadratic curve through the corner stands in for the arc (tangent at both ends)
    for (let k = 0; k <= 4; k++) {
      const s = k / 4;
      out.push([
        (1 - s) * (1 - s) * p0[0] + 2 * s * (1 - s) * b[0] + s * s * p1[0],
        (1 - s) * (1 - s) * p0[1] + 2 * s * (1 - s) * b[1] + s * s * p1[1],
      ]);
    }
  }
  return out;
}

/** A loop of points as a section loop. */
const asLoop = (p: V2[]) => ({
  start: p[0]!,
  segments: p.slice(1).map((q) => ({ to: q })),
  close: true,
});

interface Ctx {
  cad: Cad;
  id: string;
  plane: PlaneName;
  c0: number;
  ax: { u: Vec3; v: Vec3; n: Vec3 };
  widthAt: (u: number) => number;
  far: number;
  /** The flat side's width and middle offset at a point (zones). */
  faceAt: (p: V2) => { w: number; c: number };
  swell: ZoneCtx["swell"];
}

/** A prism of `poly` on side s, from the centre plane out past the body. */
function sidePrism(c: Ctx, poly: V2[], s: 1 | -1, name: string): Part {
  const p = Part.extrude(c.cad, {
    id: c.id,
    section: { ...asLoop(poly), plane: c.plane, at: c.c0 } as never,
    distance: s > 0 ? [0, c.far] : [c.far, 0],
  });
  p.rename(() => `${c.id}:${name}`, { merge: true });
  return p;
}

/** The pressed-in (depth) or raised (raise) region `poly` on side s; the floor or top follows the face. */
function pressOrRaise(
  c: Ctx,
  body: Part,
  poly: V2[],
  s: 1 | -1,
  depth: number,
  raise: number,
  word: string,
): void {
  const k = raise > 0 ? raise : -depth;
  const moved = body.transformed({
    move: [c.ax.n[0] * s * k, c.ax.n[1] * s * k, c.ax.n[2] * s * k],
  } as never);
  moved.rename(() => `${c.id}:${word}_${raise > 0 ? "top" : "floor"}`, {
    merge: true,
  });
  const prism = sidePrism(c, poly, s, `${word}_wall`);
  if (raise > 0) {
    prism.intersect(moved);
    moved.dispose();
    body.join(prism);
  } else {
    prism.cut(moved);
    moved.dispose();
    body.cut(prism);
  }
}

/**
 * A bar lying on a plane, all faces flat: rings of a half-round (or flat-topped) section along
 * its axis, scaled down towards round ends (each ring the section scaled about its base, so the
 * faces between two rings are flat), the part under the base sunk `sink` into the body.
 */
function barMesh(
  q0: V2,
  a: V2,
  L: number,
  w: number,
  h: number,
  section: "round" | "flat",
  ends: "round" | "square",
): {
  at: (s: number, x: number) => V2;
  rings: [number, number][];
  prof: [number, number][];
} {
  const r = w / 2;
  // section points (x across, z up), from (r, 0) over the top to (-r, 0)
  const prof: [number, number][] = [];
  if (section === "round") {
    const F = 6;
    for (let j = 0; j <= F; j++) {
      const th = (j * Math.PI) / F;
      prof.push([r * Math.cos(th), h * Math.sin(th)]);
    }
  } else {
    const ch = Math.min(r, h) * 0.3;
    prof.push(
      [r, 0],
      [r, h - ch],
      [r - ch, h],
      [-r + ch, h],
      [-r, h - ch],
      [-r, 0],
    );
  }
  // rings along the axis: [s, scale]; a round end as a quarter circle in plan
  const rings: [number, number][] = [];
  if (ends === "round") {
    const re = Math.min(r, L / 2);
    const ph = [72, 45, 18].map((d) => (d * Math.PI) / 180);
    for (const p of ph) rings.push([re - re * Math.sin(p), Math.cos(p)]);
    rings.push([re, 1]);
    if (L - re > re + 1e-6) rings.push([L - re, 1]);
    for (const p of ph.slice().reverse())
      rings.push([L - re + re * Math.sin(p), Math.cos(p)]);
  } else rings.push([0, 1], [L, 1]);
  const b: V2 = [-a[1], a[0]];
  const at = (s: number, x: number): V2 => [
    q0[0] + a[0] * s + b[0] * x,
    q0[1] + a[1] * s + b[1] * x,
  ];
  return { at, rings, prof };
}

/** A prism of a counter-clockwise polygon on side s from z0 to z1 (distance from the centre plane). */
function prismPart(
  c: Ctx,
  poly: V2[],
  s: 1 | -1,
  z0: number,
  z1: number,
  top: string,
  side: string,
  bottom = side,
): Part {
  const points: Vec3[] = [];
  const P = (q: V2, z: number) => {
    const nn = c.c0 + s * z;
    points.push([
      c.ax.u[0] * q[0] + c.ax.v[0] * q[1] + c.ax.n[0] * nn,
      c.ax.u[1] * q[0] + c.ax.v[1] * q[1] + c.ax.n[1] * nn,
      c.ax.u[2] * q[0] + c.ax.v[2] * q[1] + c.ax.n[2] * nn,
    ]);
    return points.length - 1;
  };
  const lo = poly.map((q) => P(q, z0));
  const hi = poly.map((q) => P(q, z1));
  const n = poly.length;
  const faces: number[][] = [lo.slice().reverse(), hi.slice()];
  for (let i = 0; i < n; i++)
    faces.push([lo[i]!, lo[(i + 1) % n]!, hi[(i + 1) % n]!, hi[i]!]);
  const up: Vec3 = [c.ax.n[0] * s, c.ax.n[1] * s, c.ax.n[2] * s];
  return Part.polyhedron(c.cad, {
    id: c.id,
    points,
    faces,
    merge: true,
    name: (f) => {
      const d = f.normal[0] * up[0] + f.normal[1] * up[1] + f.normal[2] * up[2];
      return d > 0.99 ? top : d < -0.99 ? bottom : side;
    },
  });
}

/** A groove's outline in the plane: from `out` outside the edge to `L` in along `a`, `w` wide, its inner end round or square. */
function grooveOutline(
  q0: V2,
  a: V2,
  L: number,
  w: number,
  out: number,
  ends: "round" | "square",
): V2[] {
  const b: V2 = [-a[1], a[0]];
  const w2 = w / 2;
  const P = (s: number, x: number): V2 => [
    q0[0] + a[0] * s + b[0] * x,
    q0[1] + a[1] * s + b[1] * x,
  ];
  const pts: V2[] = [P(-out, -w2)];
  if (ends === "round") {
    const tip = L - w2;
    for (let k = 0; k <= 6; k++) {
      const t = -Math.PI / 2 + (Math.PI * k) / 6;
      pts.push(P(tip + w2 * Math.cos(t), w2 * Math.sin(t)));
    }
  } else pts.push(P(L, -w2), P(L, w2));
  pts.push(P(-out, w2));
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    const q = pts[(i + 1) % pts.length]!;
    area += p[0] * q[1] - q[0] * p[1];
  }
  return area < 0 ? pts.reverse() : pts;
}

function barPart(
  c: Ctx,
  side: 1 | -1,
  base: number,
  q0: V2,
  a: V2,
  L: number,
  w: number,
  h: number,
  sink: number,
  section: "round" | "flat",
  ends: "round" | "square",
): Part {
  const { at, rings, prof } = barMesh(q0, a, L, w, h, section, ends);
  const points: Vec3[] = [];
  const P = (q: V2, z: number) => {
    const nn = c.c0 + side * z;
    points.push([
      c.ax.u[0] * q[0] + c.ax.v[0] * q[1] + c.ax.n[0] * nn,
      c.ax.u[1] * q[0] + c.ax.v[1] * q[1] + c.ax.n[1] * nn,
      c.ax.u[2] * q[0] + c.ax.v[2] * q[1] + c.ax.n[2] * nn,
    ]);
    return points.length - 1;
  };
  // each ring: the section scaled about its base (across and above the base), then down into the body
  const ringPts = rings.map(([s, k]) => {
    const row: number[] = [];
    for (const [x, z] of prof) row.push(P(at(s, x * k), base + z * k));
    row.push(P(at(s, prof[prof.length - 1]![0] * k), base - sink));
    row.push(P(at(s, prof[0]![0] * k), base - sink));
    return row;
  });
  const faces: number[][] = [];
  const m = ringPts[0]!.length;
  for (let i = 0; i + 1 < ringPts.length; i++) {
    const A = ringPts[i]!;
    const B = ringPts[i + 1]!;
    for (let j = 0; j < m; j++) {
      const j2 = (j + 1) % m;
      faces.push([A[j]!, A[j2]!, B[j2]!, B[j]!]);
    }
  }
  faces.push(ringPts[0]!.slice().reverse());
  faces.push(ringPts[ringPts.length - 1]!.slice());
  const up: Vec3 = [c.ax.n[0] * side, c.ax.n[1] * side, c.ax.n[2] * side];
  return Part.polyhedron(c.cad, {
    id: c.id,
    points,
    faces,
    merge: true,
    name: (f) => {
      const d = f.normal[0] * up[0] + f.normal[1] * up[1] + f.normal[2] * up[2];
      return d > 0.05 ? "ridge_top" : "ridge_foot";
    },
  });
}

/** Adds ridges on a face, panels and bands to a built profile body. */
export function addDetails(
  cad: Cad,
  id: string,
  spec: {
    outline: LoopSpec;
    holes?: unknown[];
    plane?: PlaneName;
    width: number;
    centre?: number;
  },
  body: Part,
  d: {
    ridges?: FaceRidgeSpec;
    panel?: PanelSpec | PanelSpec[];
    band?: BandSpec | BandSpec[];
  },
  widthAt: (u: number) => number,
  faceAt?: (p: V2) => { w: number; c: number },
  swell: ZoneCtx["swell"] = null,
): Part {
  const plane = spec.plane ?? "left";
  const ax = planeAxes(plane);
  const plus = directionWord(ax.n);
  const minus = directionWord([-ax.n[0], -ax.n[1], -ax.n[2]]);
  const { loops, order } = sectionPolylines(
    spec.outline,
    (spec.holes ?? []) as (LoopSpec | CircleSpec)[],
    6,
  );
  const c: Ctx = {
    cad,
    id,
    plane,
    c0: spec.centre ?? 0,
    ax,
    widthAt,
    far: spec.width * 2 + 0.05,
    faceAt: faceAt ?? ((p) => ({ w: widthAt(p[0]), c: 0 })),
    swell,
  };
  const lines: string[] = [];
  try {
    for (const p of d.panel === undefined
      ? []
      : Array.isArray(d.panel)
        ? d.panel
        : [d.panel])
      lines.push(addPanel(c, body, loops, order, p, plus, minus));
    for (const b of d.band === undefined
      ? []
      : Array.isArray(d.band)
        ? d.band
        : [d.band])
      lines.push(addBand(c, body, loops, order, b, plus, minus));
    if (d.ridges)
      lines.push(addFaceRidges(c, body, loops, order, d.ridges, plus, minus));
  } catch (e) {
    body.dispose();
    throw e;
  }
  const m = body.measure();
  if (!m.closed || m.solids !== 1)
    bad(
      id,
      `the details did not leave one closed solid (${m.solids} solids).`,
      "give smaller details",
    );
  for (const l of lines) addRefLine(body, l);
  return body;
}

function amount(
  id: string,
  what: string,
  o: { depth?: number; raise?: number },
): [number, number] {
  const dep = o.depth ?? 0;
  const ra = o.raise ?? 0;
  if (!(dep > 0 !== ra > 0) || dep < 0 || ra < 0)
    bad(
      id,
      `${what} needs depth (pressed in) or raise (standing out), one of them above 0.`,
      `give ${what}: { ..., depth: 0.001 }`,
    );
  return [dep, ra];
}

function addPanel(
  c: Ctx,
  body: Part,
  loops: PolyLoop[],
  order: string[],
  p: PanelSpec,
  plus: string,
  minus: string,
): string {
  const id = c.id;
  if (isZone(p)) return addZonePanel(c, body, loops, order, p, plus, minus);
  if (!(typeof p.offset === "number" && p.offset >= 0))
    bad(
      id,
      `panel offset ${JSON.stringify(p.offset)} is not a size of 0 or more.`,
      'give panel: { offset: 0.004, from: "front", to: "back", depth: 0.001 }, or a zone: { region: { above: [[u, v], ...] }, raise: 0.0015 }',
    );
  const [dep, ra] = amount(id, "panel", p);
  const { poly, what } = panelPoly(
    c,
    loops,
    order,
    p as PanelSpec & { offset: number },
  );
  const sides = sidesOf(id, p.on, plus, minus);
  for (const s of sides) pressOrRaise(c, body, poly, s, dep, ra, "panel");
  return `panel: over ${what}, ${fmt(p.offset)} m in from the outline${p.corner ? `, corners ${fmt(p.corner)} m` : ""}, ${dep > 0 ? `pressed ${fmt(dep)} m in` : `raised ${fmt(ra)} m`} on ${sides.length === 2 ? "both sides" : `the ${sides[0]! > 0 ? plus : minus} side`}; area ${fmt(Math.abs(loopArea(poly)) * 1e4)} cm2; faces ${id}:panel_${dep > 0 ? "floor" : "top"}, ${id}:panel_wall`;
}

/** A zone panel: a region (or the offset outline) raised or sunk with its edge, on each side named. */
function addZonePanel(
  c: Ctx,
  body: Part,
  loops: PolyLoop[],
  order: string[],
  p: PanelSpec,
  plus: string,
  minus: string,
): string {
  const id = c.id;
  const [dep, ra] = amount(id, "panel", p);
  let poly: V2[];
  let what: string;
  if (p.region !== undefined) {
    const pts = loops[0]!.pts;
    const box = {
      min: [
        Math.min(...pts.map((q) => q[0])),
        Math.min(...pts.map((q) => q[1])),
      ] as V2,
      max: [
        Math.max(...pts.map((q) => q[0])),
        Math.max(...pts.map((q) => q[1])),
      ] as V2,
    };
    ({ poly, what } = zonePolygon(id, p.region, box, 0.01));
  } else {
    if (!(typeof p.offset === "number" && p.offset >= 0))
      bad(
        id,
        `panel offset ${JSON.stringify(p.offset)} is not a size of 0 or more.`,
        "give region, or offset with from and to",
      );
    const r = panelPoly(c, loops, order, p as PanelSpec & { offset: number });
    poly = r.poly;
    what = `over ${r.what}, ${fmt(p.offset!)} m in`;
  }
  const sides = sidesOf(id, p.on, plus, minus);
  const lines = sides.map((s) =>
    addZone(c, body, poly, what, s, dep, ra, p.edge ?? "sharp"),
  );
  return `${lines[0]!} on ${sides.length === 2 ? "both sides" : `the ${sides[0]! > 0 ? plus : minus} side`}`;
}

/** The panel's offset outline over its stretch (or the whole outline), closed and checked. */
function panelPoly(
  c: Ctx,
  loops: PolyLoop[],
  order: string[],
  p: PanelSpec & { offset: number },
): { poly: V2[]; what: string } {
  const id = c.id;
  let poly: V2[];
  let what: string;
  if (p.from === undefined && p.along === undefined) {
    const r = insetLoops(
      loops.map((l) => l.pts),
      Math.max(p.offset, 1e-9),
    );
    const outs = r.loops.filter((l) => loopArea(l) > 0);
    if (outs.length !== 1)
      bad(
        id,
        `panel: the outline offset ${fmt(p.offset)} m in is ${outs.length} piece(s), not one.`,
        "give from and to for the stretch it follows, or a smaller offset",
      );
    poly = outs[0]!;
    what = "the whole outline";
  } else {
    const st = stretchOf(id, "panel", loops, order, p);
    const chain = insetChain(id, "panel", loops, st, p.offset);
    poly = chain.slice();
    if (len(sub(poly[0]!, poly[poly.length - 1]!)) < 1e-9) poly.pop();
    if (loopArea(poly) < 0) poly.reverse();
    what = `${st.names[0]} to ${st.names[st.names.length - 1]}`;
  }
  poly = roundCorners(poly, p.corner ?? 0);
  if (!simple(poly) || Math.abs(loopArea(poly)) < 1e-10)
    bad(
      id,
      `panel over ${what} at ${fmt(p.offset)} m crosses itself once closed by a straight line.`,
      "give a stretch whose ends see each other across the face, or a larger offset",
    );
  const outer = loops[0]!.pts;
  if (poly.some((q) => !pointIn(outer, q)))
    bad(
      id,
      `panel over ${what} reaches outside the outline once closed.`,
      "give a stretch whose ends see each other across the face",
    );
  return { poly, what };
}

function bandPoly(
  id: string,
  what: string,
  loops: PolyLoop[],
  st: { loop: number; edges: number[] },
  o: number,
  w: number,
): V2[] {
  const a = insetChain(id, what, loops, st, o);
  const b = insetChain(id, what, loops, st, o + w);
  let poly = [...a, ...b.slice().reverse()];
  poly = poly.filter(
    (q, i) => len(sub(q, poly[(i + 1) % poly.length]!)) > 1e-10,
  );
  if (loopArea(poly) < 0) poly.reverse();
  if (!simple(poly))
    bad(
      id,
      `${what}: the strip from ${fmt(o)} to ${fmt(o + w)} m in crosses itself.`,
      "give a narrower width or a shorter stretch",
    );
  return poly;
}

function addBand(
  c: Ctx,
  body: Part,
  loops: PolyLoop[],
  order: string[],
  b: BandSpec,
  plus: string,
  minus: string,
): string {
  const id = c.id;
  if (!(typeof b.width === "number" && b.width > 0))
    bad(
      id,
      `band width ${JSON.stringify(b.width)} is not a size above 0.`,
      'give band: { along: ["back"], width: 0.006, raise: 0.001 }',
    );
  const [dep, ra] = amount(id, "band", b);
  const st = stretchOf(id, "band", loops, order, b);
  const poly = bandPoly(id, "band", loops, st, b.offset ?? 0, b.width);
  const sides = sidesOf(id, b.on, plus, minus);
  for (const s of sides) pressOrRaise(c, body, poly, s, dep, ra, "band");
  let length = 0;
  const L = loops[st.loop]!;
  for (const i of st.edges)
    length += len(sub(L.pts[(i + 1) % L.pts.length]!, L.pts[i]!));
  return `band: along ${st.names[0]}${st.names.length > 1 ? ` to ${st.names[st.names.length - 1]}` : ""} (${fmt(length)} m of outline), ${fmt(b.offset ?? 0)} to ${fmt((b.offset ?? 0) + b.width)} m in, ${dep > 0 ? `pressed ${fmt(dep)} m in` : `raised ${fmt(ra)} m`} on ${sides.length === 2 ? "both sides" : `the ${sides[0]! > 0 ? plus : minus} side`}; faces ${id}:band_${dep > 0 ? "floor" : "top"}, ${id}:band_wall`;
}

function addFaceRidges(
  c: Ctx,
  body: Part,
  loops: PolyLoop[],
  order: string[],
  r: FaceRidgeSpec,
  plus: string,
  minus: string,
): string {
  const id = c.id;
  const fix =
    'give ridges: { on: "left", along: ["front"], count: 10, width: 0.004, height: 0.002, length: 0.012, lean: 30 }';
  if (!(r.width > 0 && r.height > 0))
    bad(id, "ridges need width and height above 0.", fix);
  const lens = Array.isArray(r.length) ? r.length : [r.length];
  if (!lens.length || lens.some((x) => !(typeof x === "number" && x > 0)))
    bad(
      id,
      `ridges length ${JSON.stringify(r.length)} is not a size above 0, [first, last] or one per ridge.`,
      fix,
    );
  const section = r.section ?? "round";
  const ends = r.ends ?? "round";
  if (section !== "round" && section !== "flat")
    bad(id, `ridges section "${section}" is not round or flat.`, fix);
  if (ends !== "round" && ends !== "square")
    bad(id, `ridges ends "${ends}" is not round or square.`, fix);
  const lean = ((r.lean ?? 0) * Math.PI) / 180;
  if (Math.abs(r.lean ?? 0) >= 80)
    bad(id, `ridges lean ${r.lean} deg is not under 80.`, "give lean: 30");
  const inset = r.inset ?? 0;
  const st = stretchOf(id, "ridges", loops, order, {
    along: r.along,
    from: r.from,
    to: r.to,
  });
  const chain = insetChain(id, "ridges", loops, st, 0);
  const segL = chain.slice(1).map((q, i) => len(sub(q, chain[i]!)));
  const total = segL.reduce((a, b) => a + b, 0);
  let count: number;
  let pitch: number;
  let margin: number;
  if (r.count !== undefined) {
    if (!(Number.isInteger(r.count) && r.count >= 1))
      bad(
        id,
        `ridges count ${JSON.stringify(r.count)} is not a whole number above 0.`,
        fix,
      );
    count = r.count;
    margin = r.margin ?? total / (2 * count);
    pitch = count > 1 ? (total - 2 * margin) / (count - 1) : 0;
  } else if (r.pitch !== undefined) {
    if (!(r.pitch > 0))
      bad(id, `ridges pitch ${JSON.stringify(r.pitch)} is not above 0.`, fix);
    pitch = r.pitch;
    const m0 = r.margin ?? pitch / 2;
    count = Math.max(1, Math.floor((total - 2 * m0) / pitch + 1e-9) + 1);
    margin = (total - (count - 1) * pitch) / 2;
  } else return bad(id, "ridges need count or pitch.", fix);
  const across = r.width / Math.cos(lean);
  if (count > 1 && pitch <= across * 1.05)
    bad(
      id,
      `${count} ridges ${fmt(r.width)} m wide at ${fmt(r.lean ?? 0)} deg do not fit the ${fmt(total)} m stretch (pitch ${fmt(pitch)} m).`,
      `give count at most ${Math.max(1, Math.floor((total - 2 * margin) / (across * 1.1)) + 1)}, or a smaller width`,
    );
  if (lens.length > 2 && lens.length !== count)
    bad(
      id,
      `ridges length has ${lens.length} values for ${count} ridges.`,
      "give one length, [first, last], or one per ridge",
    );
  const lengthOf = (k: number) =>
    lens.length === 1
      ? lens[0]!
      : lens.length === 2
        ? lens[0]! + ((lens[1]! - lens[0]!) * k) / Math.max(1, count - 1)
        : lens[k]!;
  // the stretch runs in the statement's order; inward is to the left of a counter-clockwise run
  const L = loops[st.loop]!;
  const ccw =
    st.edges.length < 2 || st.edges[1] === (st.edges[0]! + 1) % L.pts.length;
  const at = (s: number): { q: V2; t: V2 } => {
    let acc = 0;
    for (let k = 0; k < segL.length; k++) {
      if (s <= acc + segL[k]! || k === segL.length - 1) {
        const a = chain[k]!;
        const b = chain[k + 1]!;
        const f = Math.min(1, Math.max(0, (s - acc) / segL[k]!));
        const e = sub(b, a);
        const l = len(e);
        return {
          q: [a[0] + e[0] * f, a[1] + e[1] * f],
          t: [e[0] / l, e[1] / l],
        };
      }
      acc += segL[k]!;
    }
    return { q: chain[0]!, t: [1, 0] };
  };
  const outer = loops[0]!.pts;
  const holes = loops.slice(1).map((l) => l.pts);
  const inside = (q: V2) =>
    pointIn(outer, q) && !holes.some((h) => pointIn(h, q));
  const sides = sidesOf(id, r.on, plus, minus);
  const tools: Part[] = [];
  const grooves: Part[] = [];
  let firstAt: V2 = [0, 0];
  let lastAt: V2 = [0, 0];
  const band = r.band;
  if (band && !(band.width > 0 && band.height > 0))
    bad(
      id,
      "ridges band needs width and height above 0.",
      "give band: { width: 0.008, height: 0.0015 }",
    );
  const bandPolyV = band
    ? bandPoly(id, "ridges band", loops, st, 0, band.width)
    : null;
  try {
    for (const s of sides) {
      if (bandPolyV) {
        // a flat-topped strip from inside the body to the face's height plus the band's
        const umin = Math.min(...bandPolyV.map((q) => q[0]));
        const umax = Math.max(...bandPolyV.map((q) => q[0]));
        const face = Math.max(c.widthAt(umin), c.widthAt(umax)) / 2;
        tools.push(
          prismPart(
            c,
            bandPolyV,
            s,
            face * 0.4,
            face + band!.height,
            "band_top",
            "band_side",
          ),
        );
      }
      for (let k = 0; k < count; k++) {
        const sAt = count === 1 ? total / 2 : margin + pitch * k;
        const { q, t } = at(sAt);
        const m: V2 = ccw ? [-t[1], t[0]] : [t[1], -t[0]];
        // lean: positive turns the inner end toward the stretch's end (its running direction)
        const a: V2 = [
          m[0] * Math.cos(lean) + t[0] * Math.sin(lean),
          m[1] * Math.cos(lean) + t[1] * Math.sin(lean),
        ];
        const Lk = Math.max(lengthOf(k), r.width + 1e-4);
        // a groove opens on the edge it is cut into: inset moves only bars in off the edge
        const off = r.cut ? 0 : inset;
        const q0: V2 = [q[0] + m[0] * off, q[1] + m[1] * off];
        if (k === 0) firstAt = q0;
        lastAt = q0;
        const w2 = r.width / 2;
        const bb: V2 = [-a[1], a[0]];
        const corners: V2[] = [
          [q0[0] + bb[0] * w2, q0[1] + bb[1] * w2],
          [q0[0] - bb[0] * w2, q0[1] - bb[1] * w2],
          [q0[0] + a[0] * Lk + bb[0] * w2, q0[1] + a[1] * Lk + bb[1] * w2],
          [q0[0] + a[0] * Lk - bb[0] * w2, q0[1] + a[1] * Lk - bb[1] * w2],
        ];
        const out = (r.cut ? corners.slice(2) : corners).find(
          (x) => !inside(x),
        );
        if (out)
          bad(
            id,
            `ridge ${k + 1} of ${count} runs past the outline near (${fmt(out[0])}, ${fmt(out[1])}) m in the ${c.plane} plane.`,
            "give a larger inset, a shorter length or a smaller lean",
          );
        const half = c.widthAt(q0[0]) / 2;
        const onBand = bandPolyV
          ? pointIn(bandPolyV, [q0[0] + a[0] * w2, q0[1] + a[1] * w2])
          : false;
        const base = half + (onBand ? band!.height : 0);
        if (r.cut) {
          // the groove: from 1 mm outside the edge to its length in, cut from `height` under
          // the side's face out past it (through when the height reaches the middle)
          const z0 = Math.max(half - r.height, -half - 1e-3);
          grooves.push(
            prismPart(
              c,
              grooveOutline(q0, a, Lk, r.width, 1e-3, ends),
              s,
              z0,
              base + 1e-3,
              "groove_top",
              "groove_wall",
              "groove_floor",
            ),
          );
          continue;
        }
        tools.push(
          barPart(
            c,
            s,
            base,
            q0,
            a,
            Lk,
            r.width,
            r.height,
            half * 0.5 + (onBand ? band!.height : 0),
            section,
            ends,
          ),
        );
      }
    }
  } catch (e) {
    for (const t of [...tools, ...grooves]) t.dispose();
    throw e;
  }
  const v0 = body.measure().volume;
  if (tools.length) body.joinMany(tools);
  for (const g of grooves) {
    try {
      body.cut(g);
    } finally {
      g.dispose();
    }
  }
  const faces = body
    .faces({})
    .items.filter((f) =>
      r.cut
        ? /:groove_(wall|floor)/.test(f.base)
        : /:ridge_(top|foot)/.test(f.base),
    ).length;
  const L0 = Math.min(...Array.from({ length: count }, (_, k) => lengthOf(k)));
  const L1 = Math.max(...Array.from({ length: count }, (_, k) => lengthOf(k)));
  const where = `, the first at (${fmt(firstAt[0])}, ${fmt(firstAt[1])}) m and the last at (${fmt(lastAt[0])}, ${fmt(lastAt[1])}) m in the ${c.plane} plane (${fmt(margin)} m along from the stretch's start)`;
  if (r.cut)
    return `ridges (grooves): ${count} groove(s) ${fmt(r.width)} m wide cut into ${st.names[0]}${st.names.length > 1 ? ` to ${st.names[st.names.length - 1]}` : ""} (${fmt(total)} m), ${fmt(L0)}${L1 > L0 + 1e-9 ? ` to ${fmt(L1)}` : ""} m deep from the edge, ${fmt(r.height)} m in from ${sides.length === 2 ? "both sides" : `the ${sides[0]! > 0 ? plus : minus} side`}, ${fmt(pitch)} m pitch, leaning ${fmt(r.lean ?? 0)} deg, ${ends} inner ends${band ? `, through a band ${fmt(band.width)} m wide ${fmt(band.height)} m high` : ""}${where}${inset > 0 ? `; inset ${fmt(inset)} m left out: a groove opens on the edge (margin moves them along it)` : ""}; ${faces} groove faces (${id}:groove_wall, ${id}:groove_floor); volume ${fmt((body.measure().volume - v0) * 1e6)} cm3`;
  return `ridges: ${count} ${section} bar(s) ${fmt(r.width)} m wide, ${fmt(r.height)} m high, lying on ${sides.length === 2 ? "both sides" : `the ${sides[0]! > 0 ? plus : minus} side`} along ${st.names[0]}${st.names.length > 1 ? ` to ${st.names[st.names.length - 1]}` : ""} (${fmt(total)} m), ${fmt(pitch)} m pitch, ${fmt(inset)} m in from the edge, ${fmt(L0)}${L1 > L0 + 1e-9 ? ` to ${fmt(L1)}` : ""} m long, leaning ${fmt(r.lean ?? 0)} deg, ${ends} ends${band ? `, on a band ${fmt(band.width)} m wide ${fmt(band.height)} m high` : ""}${where}; ${faces} ridge faces (${id}:ridge_top, ${id}:ridge_foot${band ? `, ${id}:band_top, ${id}:band_side` : ""}); volume +${fmt((body.measure().volume - v0) * 1e6)} cm3`;
}
