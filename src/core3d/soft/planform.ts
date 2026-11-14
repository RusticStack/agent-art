// Kind `planform`: one continuous body for a blended craft (hull, wings and pods as one skin),
// stated the way such aircraft are drawn: one plan outline for the whole body (top view, mirrored)
// and its thickness across the span by a few lengthwise profiles. Each span station stands at a
// stated distance from the centre plane (or at a top-view outline's middle) and takes its upper and
// lower line from a side-view outline of what lies there (the hull's profile at the centre, the
// pod's at the pod) or a designed wing section over the plan's chords there. Between stations the
// body is blended across the span (tangents smooth, flat or a crease). The front and rear outlines
// set the upper and lower envelope across the span (droop and thickness); the reply gives each
// view's gap and where the views disagree. The plan may be any shape: notches, holes, several
// chords at one span. Edges follow the plan with a stated section; cut ends are flat faces; crease
// lines, ridges, spines and steps are edges of the skin. With `facets` the skin is long flat
// panels: points only where the surface bends, none nearer than the stated size.
// Axes: metres, Y up, the craft faces +Z, its left is +X.
import { KernelError } from "../kernel/exact/errors.ts";
import { makeMesh, type RegionMesh, type Vec3 } from "../kernel/mesh/types.ts";
import { checkMesh } from "../kernel/mesh/validity.ts";
import { silhouetteGap, type OutlineGap } from "../compare/outlines.ts";
import type { P2 } from "../compare/project.ts";
import type { References } from "../ref/refset.ts";
import { outlinePoints } from "../ref/views.ts";
import {
  crossings,
  poly2,
  resolve,
  type OutlineRef,
  type Resolved,
} from "./fromviews.ts";
import { flatFaces } from "./fvloft.ts";
import {
  edgeOf,
  lineDist,
  PlanField,
  segDist,
  wingThickness,
  type BorderSeg,
  type EdgeSection,
  type StationProfile,
  type V2,
} from "./planform-field.ts";
import {
  area2,
  clipHalf,
  constraintLines,
  edgeRows,
  triangulates,
  insidePoly,
  liftPlan,
  planMesh,
  simplifyLoop,
  type BorderPoint,
} from "./planform-mesh.ts";
import { CORNER_ROW, panelMesh } from "./planform-panels.ts";
import { stripWords } from "./strips.ts";
import {
  centreOutline,
  insetOnCentre,
  rimRuns,
  type CentreOutline,
} from "./centre-line.ts";
import { faceAngles } from "../kernel/mesh/face-angles.ts";
import { skinGap, type SkinGap } from "./skin-gap.ts";
import {
  clampParams,
  describeParams,
  proposeParams,
  type DesignParams,
} from "./designed.ts";
import type { NamedLine, SoftBody } from "./types.ts";
import { drawLines, lineCosts } from "./drawn.ts";
import { foldWords, measureFolds, type FoldStatement } from "./folds.ts";

export type LineSpec = V2[] | OutlineRef;

/**
 * Sculpting on the skin, every piece in the panel layout:
 * - `hollow` / `raised`: inside a closed plan `outline` the skin sinks (stands) `depth` m, its rim
 *   falling over `width` m (`rim` "hard": a crease at the outline and at the floor's edge; "soft":
 *   smooth at both), on the `surface` top (default) or bottom;
 * - `character`: a hard crease along `line` with the skin on its `side` raised `height` m over
 *   `width` m (a step);
 * - `notch`: a V cut `depth` m into the plan's edge, `width` m wide along it, at the edge point
 *   nearest `at`.
 */
export interface SculptSpec {
  kind: "hollow" | "raised" | "character" | "notch";
  name: string;
  outline?: LineSpec;
  line?: LineSpec;
  depth?: number;
  height?: number;
  width?: number;
  rim?: "soft" | "hard";
  surface?: "top" | "bottom";
  side?: "left" | "right";
  /** Character line: the raised side falls back to the skin over this distance (default 0.25 m). */
  fade?: number;
  at?: V2;
  /** "drawn": not built; laid on the panels as a line (raised or sunk by its height for the surface stage). */
  as?: "built" | "drawn";
}

export interface SpanSpec {
  /** Distance from the centre plane, metres, or a top-view outline whose middle |x| it is. */
  at: number | string;
  name?: string;
  /** A side-view outline: its upper and lower line at every z. */
  profile?: OutlineRef;
  /** Or a designed wing section over the plan's chords at this x. */
  wing?: { thick: number; y?: number; camber?: number };
  /** smooth (default), flat (level across the span here: a pod's flat top), crease (a kink here). */
  tangent?: "smooth" | "flat" | "crease";
  /** Weight of the front/rear envelope here (default 1; 0 holds this profile). */
  views?: number;
}

export interface PlanformSpec {
  plan: OutlineRef;
  /** Which half of the plan outline is used and mirrored (default +x). */
  side?: "+x" | "-x";
  holes?: OutlineRef[];
  span: SpanSpec[];
  /** Front and rear outlines of the blended body: its upper and lower envelope across the span. */
  views?: {
    front?: OutlineRef;
    back?: OutlineRef;
    side?: OutlineRef;
    weight?: number;
  };
  /** The edge section everywhere (default round, r 0.25 m). */
  edge?: EdgeSection;
  /** Edge sections on stretches of the plan edge, between the plan points nearest `from` and `to` ([x, z] m). */
  edges?: (EdgeSection & { from: V2; to: V2 })[];
  /**
   * Blunt cut ends: the plan edge between `from` and `to` made straight, a flat face; `inset` a rim,
   * `recess` its depth; `rake` degrees from upright, its top leaning out (negative: in).
   */
  cuts?: {
    name: string;
    from: V2;
    to: V2;
    inset?: number;
    recess?: number;
    rake?: number;
  }[];
  /** Crease lines: hard edges of the skin; `rise` a ridge (negative: a groove) over `width`. */
  creases?: {
    name: string;
    line?: LineSpec;
    /** A side-view line carried onto the top surface (where the top falls to its height). */
    side?: OutlineRef;
    rise?: number;
    width?: number;
    surface?: "top" | "bottom";
    /** "drawn": a line on the panels, not built; "fold": kept as an edge at any panel size. */
    as?: "built" | "drawn" | "fold";
  }[];
  /** Raised spines along a line: flat top `width` (half), flanks `flank`; top from a side outline or `height` above the skin. */
  spines?: {
    name: string;
    line: LineSpec;
    width?: number;
    flank?: number;
    top?: OutlineRef;
    height?: number;
    /** "drawn": its top edges laid on the panels as lines; "fold": kept at any panel size. */
    as?: "built" | "drawn" | "fold";
  }[];
  /** Steps along a line: the skin on one side raised by `height` over `width`. */
  steps?: {
    name: string;
    line: LineSpec;
    height: number;
    side?: "left" | "right";
    width?: number;
    as?: "built" | "drawn";
  }[];
  /**
   * Sections across the span: between two span lines (`span`: [x from, x to] m, or a pod's top
   * outline) the edge closes as a designed box (the numbers of the designed family: flat `top`,
   * `shoulder` height, corner sharpness `n` / `n_bottom`, `side`, flat `belly`); `ref` proposes
   * the numbers from a front or rear outline; the stations inside are flat across (`flat`: false
   * keeps their tangent).
   */
  sections?: {
    name: string;
    span?: [number, number] | OutlineRef;
    z?: [number, number];
    ref?: OutlineRef;
    flat?: boolean;
    shoulder?: number;
    top?: number;
    belly?: number;
    n?: number;
    n_bottom?: number;
    side?: number;
  }[];
  /** Sculpting on the skin: hollows, raised panels, character lines, notches (see SculptSpec). */
  sculpt?: SculptSpec[];
  /** Flat facets: no two points nearer than `size` m, a point only where the skin leaves the facets by over `tol`. */
  facets?: {
    size: number;
    tol?: number;
    angle?: number;
    strips?: boolean;
    /** Extra hard panel lines (a faceted canopy's foot: the body's panels share its edge row). */
    lines?: { name: string; pts: V2[] }[];
  };
  /** Rows along the edge, as shares of the edge's closing distance r (default facets [0.15, 0.45, 1], the 0.15 row on round edges only; smooth [0.12, 0.35, 0.7]). */
  edge_rows?: number[];
  /** Smooth skin: largest triangle edge, metres (default length / 60). */
  spacing?: number;
  /** Outline check tolerance, metres (default 1 % of the length). */
  tolerance?: number;
  origin_px?: Record<string, [number, number]>;
  /** false: build on the traces, not their fair versions. */
  fair?: boolean;
}

export interface PlanformInfo {
  checks: OutlineGap[];
  stations: {
    name: string;
    x: number;
    median: number;
    largest: number;
    at: number;
  }[];
  faces: number;
  triangles: number;
  smallest: number;
  under5: number;
  views: string[];
  /** The smooth skin's top and bottom height at a plan point (before facets), and its distance to the plan's edge. */
  heights: (x: number, z: number) => { top: number; bot: number; d: number };
  /** The half plan's triangulation (x >= 0) and its hard edges, as built. */
  plan: {
    pts: V2[];
    tris: [number, number, number][];
    hard: [number, number][];
    /** With facets: the layout's lines (hard, station, column, row, soft) as built. */
    layout?: { kind: string; pts: V2[]; name?: string }[];
  };
}

const fail = (cause: string, place: string, retry: string) =>
  new KernelError("planform.spec", cause, place, retry);

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** The fair version of an outline when one exists (and fairing is on). */
function refOf(refs: References, r: OutlineRef, fair: boolean): OutlineRef {
  if (!fair) return r;
  const name = typeof r === "string" ? r : r.ref;
  const f = refs.outlines.find((o) => o.name === `${name}.fair`);
  if (!f) return r;
  return typeof r === "string" ? `${name}.fair` : { ...r, ref: `${name}.fair` };
}

/** How far past a side profile's end its end section holds, metres. */
const END_HOLD = 0.05;

/** A V notch into a closed plan loop at the edge point nearest `at` (null: no edge there). */
export function cutNotch(
  loop: V2[],
  at: V2,
  w: number,
  dep: number,
): { loop: V2[]; corners: V2[]; mid: V2 } | null {
  const n = loop.length;
  let bi = -1;
  let bd = Infinity;
  let bt = 0;
  for (let i = 0; i < n; i++) {
    const a = loop[i];
    const b = loop[(i + 1) % n];
    if (a[0] <= 1e-9 && b[0] <= 1e-9) continue;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const L = dx * dx + dz * dz;
    if (L < 1e-18) continue;
    const t = Math.max(
      0,
      Math.min(1, ((at[0] - a[0]) * dx + (at[1] - a[1]) * dz) / L),
    );
    const d = Math.hypot(a[0] + t * dx - at[0], a[1] + t * dz - at[1]);
    if (d < bd) ((bd = d), (bi = i), (bt = t));
  }
  if (bi < 0) return null;
  const a0 = loop[bi];
  const b0 = loop[(bi + 1) % n];
  const P: V2 = [a0[0] + bt * (b0[0] - a0[0]), a0[1] + bt * (b0[1] - a0[1])];
  // walk half the width each way along the loop
  const walk = (dir: 1 | -1): { p: V2; skip: number[] } | null => {
    let left = w / 2;
    let cur = P;
    let idx = dir > 0 ? (bi + 1) % n : bi;
    const skip: number[] = [];
    for (let s = 0; s < n; s++) {
      const q = loop[idx];
      const l = Math.hypot(q[0] - cur[0], q[1] - cur[1]);
      if (l >= left) {
        const t = left / (l || 1);
        return {
          p: [cur[0] + (q[0] - cur[0]) * t, cur[1] + (q[1] - cur[1]) * t],
          skip,
        };
      }
      if (q[0] <= 1e-9) return null;
      left -= l;
      cur = q;
      skip.push(idx);
      idx = (idx + dir + n) % n;
    }
    return null;
  };
  const f = walk(1);
  const r = walk(-1);
  if (!f || !r) return null;
  const tx = f.p[0] - r.p[0];
  const tz = f.p[1] - r.p[1];
  const tl = Math.hypot(tx, tz) || 1;
  let nx = -tz / tl;
  let nz = tx / tl;
  const probe: V2 = [P[0] + nx * 1e-3, P[1] + nz * 1e-3];
  if (!insidePoly(probe, loop)) ((nx = -nx), (nz = -nz));
  const apex: V2 = [P[0] + nx * dep, P[1] + nz * dep];
  const drop = new Set([...f.skip, ...r.skip]);
  // the notch goes in after the last point kept before it (where the backward walk ended)
  const before = r.skip.length ? (r.skip[r.skip.length - 1] - 1 + n) % n : bi;
  const out: V2[] = [];
  for (let i = 0; i < n; i++) {
    if (!drop.has(i)) out.push(loop[i]);
    if (i === before) out.push(r.p, apex, f.p);
  }
  return { loop: out, corners: [r.p, apex, f.p], mid: P };
}

/** A polyline with points added so no piece is longer than about `step` (its own points kept). */
function densify(p: V2[], step: number): V2[] {
  if (!(step > 0)) return p.slice();
  const out: V2[] = [];
  for (let i = 0; i + 1 < p.length; i++) {
    const n = Math.max(
      1,
      Math.round(
        Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]) / step,
      ),
    );
    for (let k = 0; k < n; k++)
      out.push([
        p[i][0] + ((p[i + 1][0] - p[i][0]) * k) / n,
        p[i][1] + ((p[i + 1][1] - p[i][1]) * k) / n,
      ]);
  }
  out.push(p[p.length - 1]);
  return out;
}

/** Rows along the edge of a faceted skin (shares of the edge's closing distance; the first on round edges only). */
export const FACET_ROWS = [0.15, 0.45, 1];

function polyLen(p: V2[]): number {
  let s = 0;
  for (let i = 0; i + 1 < p.length; i++)
    s += Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]);
  return s;
}

/** A closed loop offset `d` m inward (mitred, the mitre held to three times d). */
export function offsetLoop(loop: V2[], d: number): V2[] {
  const n = loop.length;
  let a2 = 0;
  for (let i = 0; i < n; i++) {
    const p = loop[i];
    const q = loop[(i + 1) % n];
    a2 += p[0] * q[1] - q[0] * p[1];
  }
  const sg = a2 >= 0 ? 1 : -1;
  return loop.map((q, k) => {
    const a = loop[(k - 1 + n) % n];
    const b = loop[(k + 1) % n];
    const l0 = Math.hypot(q[0] - a[0], q[1] - a[1]) || 1;
    const l1 = Math.hypot(b[0] - q[0], b[1] - q[1]) || 1;
    const n0: V2 = [(-(q[1] - a[1]) / l0) * sg, ((q[0] - a[0]) / l0) * sg];
    const n1: V2 = [(-(b[1] - q[1]) / l1) * sg, ((b[0] - q[0]) / l1) * sg];
    let bx = n0[0] + n1[0];
    let by = n0[1] + n1[1];
    const bl = Math.hypot(bx, by) || 1;
    bx /= bl;
    by /= bl;
    const c = Math.max(1 / 3, bx * n0[0] + by * n0[1]);
    return [q[0] + (bx * d) / c, q[1] + (by * d) / c] as V2;
  });
}
/** Faceted builds: a designed corner is taken from this fraction of its width (the side is a wall below). */
const DESIGN_WALL = 0.15;

/** Upper and lower line of a closed side-view outline, as a table over z. */
function profileTable(pl: V2[] /* [z, y] */) {
  const zs = pl.map((p) => p[0]);
  const z0 = Math.min(...zs);
  const z1 = Math.max(...zs);
  const step = Math.max(0.005, (z1 - z0) / 600);
  const n = Math.max(2, Math.ceil((z1 - z0) / step) + 1);
  const top = new Float64Array(n);
  const bot = new Float64Array(n);
  const sw: V2[] = pl.map((p) => [p[1], p[0]]);
  let last: { t: number; b: number } | null = null;
  for (let i = 0; i < n; i++) {
    const z = Math.min(
      z1 - 1e-7,
      Math.max(z0 + 1e-7, z0 + (i * (z1 - z0)) / (n - 1)),
    );
    const ys = crossings(sw, z);
    if (ys.length >= 2) last = { t: ys[ys.length - 1], b: ys[0] };
    top[i] = last ? last.t : NaN;
    bot[i] = last ? last.b : NaN;
  }
  // a vertical end gives no crossings at its first samples: they take the first found section
  // (before, they were zero: a cut end at the profile's start collapsed to a lip)
  const first = top.findIndex((v) => !Number.isNaN(v));
  for (let i = 0; i < n; i++)
    if (Number.isNaN(top[i])) {
      top[i] = first >= 0 ? top[first] : 0;
      bot[i] = first >= 0 ? bot[first] : 0;
    }
  return {
    z0,
    z1,
    at(z: number): { t: number; b: number } | null {
      // views traced from different pictures end a few pixels apart: the end section is held
      // that far past the profile's end (a cut end stays full height up to the plan's edge)
      if (z < z0 - END_HOLD || z > z1 + END_HOLD) return null;
      z = Math.min(z1, Math.max(z0, z));
      const f = ((z - z0) / (z1 - z0)) * (n - 1);
      const k = Math.min(n - 2, Math.floor(f));
      const u = f - k;
      return {
        t: top[k] + (top[k + 1] - top[k]) * u,
        b: bot[k] + (bot[k + 1] - bot[k]) * u,
      };
    },
  };
}

/** Chords of the half plan at x: [z from, z to] pairs. */
function chordsAt(half: V2[], x: number): V2[] {
  const sw: V2[] = half.map((p) => [p[1], p[0]]);
  const zs = crossings(sw, Math.max(1e-6, x));
  const out: V2[] = [];
  for (let i = 0; i + 1 < zs.length; i += 2) out.push([zs[i], zs[i + 1]]);
  return out;
}

/** Envelope (upper, lower) of a front or rear outline at |x|; both sides averaged where traced. */
function envelopeOf(r: Resolved) {
  const pl = poly2(r, 1, 0, 1); // [y, x]
  return (x: number): { t: number; b: number } | null => {
    const vals: { t: number; b: number }[] = [];
    for (const s of [1, -1]) {
      const ys = crossings(pl, s * Math.max(1e-6, x));
      if (ys.length >= 2) vals.push({ t: ys[ys.length - 1], b: ys[0] });
    }
    if (!vals.length) return null;
    return {
      t: vals.reduce((a, v) => a + v.t, 0) / vals.length,
      b: vals.reduce((a, v) => a + v.b, 0) / vals.length,
    };
  };
}

/** Index of the polygon point nearest q. */
function nearestIdx(p: V2[], q: V2): number {
  let best = 0;
  let bd = Infinity;
  p.forEach((a, i) => {
    const d = Math.hypot(a[0] - q[0], a[1] - q[1]);
    if (d < bd) ((bd = d), (best = i));
  });
  return best;
}

/** The indices from i to j along the loop, the shorter way round (both ends included). */
function stretch(n: number, i: number, j: number): number[] {
  const fw = (j - i + n) % n;
  const bw = (i - j + n) % n;
  const out: number[] = [];
  if (fw <= bw) for (let k = 0; k <= fw; k++) out.push((i + k) % n);
  else for (let k = 0; k <= bw; k++) out.push((j + k) % n);
  return out;
}

export function buildPlanform(
  op: string,
  spec: PlanformSpec,
  opts: { refs: References },
): SoftBody & { planform: PlanformInfo } {
  const refs = opts.refs;
  const origin = spec.origin_px;
  const fair = spec.fair !== false;
  const res = (r: OutlineRef, role: string, views: string[]) =>
    resolve(refs, refOf(refs, r, fair), origin, op, role, views);
  if (!spec.plan)
    throw fail(
      "a planform needs a plan: the top outline of the whole blended body",
      op,
      '{ "plan": "top_body", "span": [{ "at": 0, "profile": "left_hull" }] }',
    );
  if (!spec.span?.length)
    throw fail(
      "a planform needs span stations: a lengthwise profile at stated distances from the centre",
      op,
      '"span": [{ "at": 0, "profile": "left_hull" }, { "at": 2, "wing": { "thick": 0.15 } }, { "at": "top_pod", "profile": "left_pod", "tangent": "flat" }]',
    );
  const planR = res(spec.plan, "plan", ["top", "bottom"]);
  // the plan in (x, z), the chosen half
  let full = poly2(planR, 0, 2, 1);
  if (spec.side === "-x") full = full.map((p) => [-p[0], p[1]] as V2);
  let dense = clipHalf(full);
  if (dense.length < 3)
    throw fail(
      `plan ${planR.o.name} has no part on the ${spec.side ?? "+x"} side`,
      op,
      `"side": "${spec.side === "-x" ? "+x" : "-x"}"`,
    );
  const zsPlan = dense.map((p) => p[1]);
  const length = Math.max(...zsPlan) - Math.min(...zsPlan);
  const span = Math.max(...dense.map((p) => p[0]));
  const tolerance = spec.tolerance ?? Math.max(0.005, 0.01 * length);
  const words: string[] = [];
  // notches: a V into the plan's edge (its three points kept as corners)
  const notchPts: V2[] = [];
  for (const s of spec.sculpt ?? []) {
    if (s.kind !== "notch") continue;
    const at = s.at;
    const w = s.width ?? 0.2;
    const dep = s.depth ?? w / 2;
    if (!at)
      throw fail(
        `notch ${s.name} needs "at": the edge point nearest it is the notch's middle`,
        op,
        `{ "kind": "notch", "name": "${s.name}", "at": [3.5, -1], "width": 0.2, "depth": 0.1 }`,
      );
    const r = cutNotch(dense, at, w, dep);
    if (!r) {
      words.push(
        `warning: notch ${s.name}: no plan edge near [${at.join(", ")}] long enough for ${w} m; left out`,
      );
      continue;
    }
    dense = r.loop;
    notchPts.push(...r.corners);
    words.push(
      `notch ${s.name}: ${r3(dep)} m into the plan's edge at [${r.mid.map(r3).join(", ")}], ${r3(w)} m wide along it (three corners of the outline)`,
    );
  }
  // cuts: the stretch made straight, its segment marked
  const cutMark = new Map<number, string>();
  const keep = dense.map(
    (p) =>
      p[0] <= 1e-9 ||
      notchPts.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 1e-9),
  );
  for (const c of spec.cuts ?? []) {
    const i = nearestIdx(dense, c.from);
    const j = nearestIdx(dense, c.to);
    const st = stretch(dense.length, i, j);
    if (st.length < 2)
      throw fail(
        `cut ${c.name}: from and to fall on one plan point`,
        op,
        "give from and to at the two ends of the cut edge, [x, z] metres",
      );
    const A = dense[st[0]];
    const B = dense[st[st.length - 1]];
    // the points between go onto the straight line
    for (let k = 1; k < st.length - 1; k++) {
      const p = dense[st[k]];
      const dx = B[0] - A[0];
      const dz = B[1] - A[1];
      const L = dx * dx + dz * dz || 1;
      const t = ((p[0] - A[0]) * dx + (p[1] - A[1]) * dz) / L;
      dense[st[k]] = [A[0] + t * dx, A[1] + t * dz];
    }
    keep[st[0]] = true;
    keep[st[st.length - 1]] = true;
    // stretch() runs forward round the loop: segment k starts at st[k]
    for (let k = 0; k + 1 < st.length; k++) cutMark.set(st[k], c.name);
    words.push(
      `cut ${c.name}: the plan edge from [${A.map(r3).join(", ")}] to [${B.map(r3).join(", ")}] m is one flat face (full thickness, sharp rim)${c.inset ? `, rim ${c.inset} m` : ""}${c.recess ? `, recessed ${c.recess} m` : ""}${c.rake ? `, raked ${c.rake} deg (its top leaning out)` : ""}`,
    );
  }
  // edge stretches
  const baseEdge = edgeOf(spec.edge);
  const segEdge: Required<EdgeSection>[] = dense.map(() => baseEdge);
  for (const e of spec.edges ?? []) {
    const i = nearestIdx(dense, e.from);
    const j = nearestIdx(dense, e.to);
    const st = stretch(dense.length, i, j);
    const ed = edgeOf(e, baseEdge);
    for (let k = 0; k + 1 < st.length; k++) segEdge[st[k]] = ed;
    keep[i] = true;
    keep[j] = true;
  }
  // sections across the span: a pod (or any swelling) between two span lines is a designed box
  const sectionRanges: {
    s: NonNullable<PlanformSpec["sections"]>[number];
    x0: number;
    x1: number;
    z0: number;
    z1: number;
    p: DesignParams;
    edge: Required<EdgeSection>;
  }[] = [];
  for (const s of spec.sections ?? []) {
    let x0: number;
    let x1: number;
    let z0 = -Infinity;
    let z1 = Infinity;
    if (Array.isArray(s.span))
      [x0, x1] = [Math.abs(s.span[0]), Math.abs(s.span[1])].sort(
        (a, b) => a - b,
      );
    else if (s.span) {
      const r = res(s.span, `section ${s.name}: span`, ["top", "bottom"]);
      const pl = poly2(r, 0, 2, 1);
      const xs = pl.map((p) => Math.abs(p[0]));
      x0 = Math.min(...xs);
      x1 = Math.max(...xs);
      z0 = Math.min(...pl.map((p) => p[1]));
      z1 = Math.max(...pl.map((p) => p[1]));
    } else
      throw fail(
        `section ${s.name} needs a span: [x from, x to] metres or the pod's top outline`,
        op,
        `{ "name": "${s.name}", "span": "top_pod", "shoulder": 0.6, "n": 6 }`,
      );
    if (s.z) [z0, z1] = [Math.min(...s.z), Math.max(...s.z)];
    const w = Math.max(0.01, (x1 - x0) / 2);
    const held: Partial<DesignParams> = {};
    for (const k of [
      "shoulder",
      "top",
      "belly",
      "n",
      "n_bottom",
      "side",
    ] as const)
      if (s[k] !== undefined) held[k] = s[k];
    let p = clampParams(held);
    let proposed = "";
    if (s.ref) {
      const r = res(s.ref, `section ${s.name}: ref`, ["front", "back"]);
      const env = envelopeOf(r);
      const xc = (x0 + x1) / 2;
      const c = env(xc);
      if (c && c.t > c.b) {
        const H = c.t - c.b;
        const up: V2[] = [];
        const lo: V2[] = [];
        for (let k = 0; k <= 24; k++) {
          const u = k / 24;
          const v = env(xc + u * w * 0.999);
          if (!v) continue;
          up.push([u, (v.t - c.b) / H]);
          lo.push([u, (v.b - c.b) / H]);
        }
        const traced = [...up, ...lo.reverse()];
        const fit = proposeParams(traced, held, w / H);
        p = fit.params;
        proposed = `; proposed from ${r.o.name} (its section at x ${r3(xc)} m, ${r3(2 * w)} x ${r3(H)} m): matches it with median ${r3(fit.median * H)} m, largest ${r3(fit.max * H)} m`;
      } else
        proposed = `; warning: ${r.o.name} has no section at x ${r3((x0 + x1) / 2)} m, numbers as stated`;
    }
    const edge = edgeOf({
      kind: "designed",
      r: Math.max((1 - p.top) * w, (1 - p.belly) * w),
      design: {
        shoulder: p.shoulder,
        n: p.n,
        n_bottom: p.n_bottom,
        side: p.side,
        r_top: Math.max(0.01, (1 - p.top) * w),
        r_bottom: Math.max(0.01, (1 - p.belly) * w),
      },
    });
    let n = 0;
    for (let k = 0; k < dense.length; k++) {
      const a = dense[k];
      const b = dense[(k + 1) % dense.length];
      if (a[0] <= 1e-9 && b[0] <= 1e-9) continue;
      const mx = (a[0] + b[0]) / 2;
      const mz = (a[1] + b[1]) / 2;
      const m = 0.02;
      if (mx < x0 - m || mx > x1 + m || mz < z0 - m || mz > z1 + m) continue;
      if (segEdge[k] !== edge) {
        segEdge[k] = edge;
        n++;
      }
    }
    sectionRanges.push({ s, x0, x1, z0, z1, p, edge });
    words.push(
      `section ${s.name} across x ${r3(x0)} to ${r3(x1)} m${s.flat === false ? "" : " (stations in it flat across the span)"}${Number.isFinite(z0) ? `, z ${r3(z0)} to ${r3(z1)} m` : ""}: ${describeParams(p)}; flat top ${r3(2 * p.top * w)} m wide, top corner ${r3((1 - p.top) * w)} m, bottom corner ${r3((1 - p.belly) * w)} m, shoulder at ${Math.round(p.shoulder * 100)} % of the height; on ${n} pieces of the plan's edge${proposed}`,
    );
  }
  // where the edge section changes, a corner
  for (let k = 0; k < dense.length; k++)
    if (segEdge[k] !== segEdge[(k - 1 + dense.length) % dense.length])
      keep[k] = true;
  // corners of the plan are kept
  for (let i = 0; i < dense.length; i++) {
    const a = dense[(i - 3 + dense.length) % dense.length];
    const b = dense[i];
    const c = dense[(i + 3) % dense.length];
    const t1 = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const t2 = Math.atan2(c[1] - b[1], c[0] - b[0]);
    let t = Math.abs(t2 - t1);
    if (t > Math.PI) t = 2 * Math.PI - t;
    if (t > (35 * Math.PI) / 180) keep[i] = true;
  }
  const facet = spec.facets;
  const spacing = spec.spacing ?? Math.max(0.05, length / 60);
  const simpTol = facet
    ? Math.max(0.004, (facet.tol ?? facet.size / 12) * 0.6)
    : Math.min(0.004, spacing / 20);
  const idx = simplifyLoop(dense, keep, simpTol);
  const border: BorderPoint[] = idx.map((i, k) => {
    const j = idx[(k + 1) % idx.length];
    const centre = dense[i][0] <= 1e-9 && dense[j][0] <= 1e-9;
    // the segment's edge: the edge of the dense segments it covers (the first non-default)
    let ed = segEdge[i];
    let cut: string | undefined = cutMark.get(i);
    for (let s = i; s !== j; s = (s + 1) % dense.length) {
      if (segEdge[s] !== baseEdge) ed = segEdge[s];
      if (!cut && cutMark.get(s)) cut = cutMark.get(s);
    }
    if (centre) cut = undefined;
    return {
      p: dense[i],
      seg: { edge: cut ? { ...ed, kind: "cut" } : ed, ...(cut ? { cut } : {}) },
    };
  });
  const segs: BorderSeg[] = [];
  border.forEach((b, k) => {
    const n = border[(k + 1) % border.length];
    if (b.p[0] <= 1e-9 && n.p[0] <= 1e-9) return;
    segs.push({ a: b.p, b: n.p, ...b.seg });
  });
  // holes
  const holes: BorderPoint[][] = [];
  for (const h of spec.holes ?? []) {
    const r = res(h, "hole", ["top", "bottom"]);
    let pl = poly2(r, 0, 2, 1).map((p) => [Math.abs(p[0]), p[1]] as V2);
    if (pl.some((p) => p[0] < 1e-6))
      throw fail(
        `hole ${r.o.name} touches the centre plane`,
        op,
        "trace a hole that lies wholly on one side",
      );
    const ii = simplifyLoop(
      pl,
      pl.map(() => false),
      simpTol,
    );
    pl = ii.map((i) => pl[i]);
    if (area2(pl) > 0) pl.reverse();
    const loop = pl.map((p) => ({ p, seg: { edge: baseEdge } }));
    holes.push(loop);
    loop.forEach((b, k) =>
      segs.push({ a: b.p, b: loop[(k + 1) % loop.length].p, edge: baseEdge }),
    );
  }
  const half = border.map((b) => b.p);
  const inPlan = (q: V2) =>
    insidePoly(q, half) &&
    !holes.some((h) =>
      insidePoly(
        q,
        h.map((b) => b.p),
      ),
    );
  // span stations
  const xOf = (at: number | string): number => {
    if (typeof at === "number") return Math.abs(at);
    const r = res(at, "span station", ["top", "bottom"]);
    const xs = poly2(r, 0, 2, 1).map((p) => Math.abs(p[0]));
    return (Math.min(...xs) + Math.max(...xs)) / 2;
  };
  const profiles: {
    st: StationProfile;
    r?: Resolved;
    table?: ReturnType<typeof profileTable>;
  }[] = spec.span.map((s, k) => {
    const x = xOf(s.at);
    const name = s.name ?? (typeof s.at === "string" ? s.at : `s${k}`);
    // a station inside a section's span is flat across (a pod's flat top) unless stated
    const inSection = sectionRanges.some(
      (r) => r.s.flat !== false && x >= r.x0 - 1e-6 && x <= r.x1 + 1e-6,
    );
    const tangent = s.tangent ?? (inSection ? "flat" : "smooth");
    const views = Math.max(0, Math.min(1, s.views ?? 1));
    if (s.profile) {
      const r = res(s.profile, `span station ${name}: profile`, [
        "left",
        "right",
      ]);
      const table = profileTable(poly2(r, 2, 1, 1));
      return {
        r,
        table,
        st: {
          name,
          x,
          tangent,
          views,
          kind: "outline",
          z0: table.z0,
          z1: table.z1,
          at: (z: number) => {
            const v = table.at(z);
            return v
              ? { m: (v.t + v.b) / 2, h: Math.max(0, (v.t - v.b) / 2) }
              : null;
          },
        },
      };
    }
    if (s.wing) {
      const ch = chordsAt(half, x);
      if (!ch.length)
        throw fail(
          `span station ${name} at x ${r3(x)} m lies outside the plan`,
          op,
          `"at": a distance between 0 and ${r3(span)} m`,
        );
      const w = s.wing;
      return {
        st: {
          name,
          x,
          tangent,
          views,
          kind: "wing",
          z0: Math.min(...ch.map((c) => c[0])),
          z1: Math.max(...ch.map((c) => c[1])),
          at: (z: number) => {
            const c = ch.find((c) => z >= c[0] - 1e-6 && z <= c[1] + 1e-6);
            if (!c) return null;
            const u = (c[1] - z) / Math.max(1e-6, c[1] - c[0]);
            return {
              m: (w.y ?? 0) + (w.camber ?? 0) * 4 * u * (1 - u),
              h: (w.thick / 2) * wingThickness(u),
            };
          },
        },
      };
    }
    throw fail(
      `span station ${name} needs a profile (a side-view outline) or a wing section`,
      op,
      `{ "at": ${JSON.stringify(s.at)}, "profile": "left_pod" } or { "at": ${JSON.stringify(s.at)}, "wing": { "thick": 0.15, "y": 0 } }`,
    );
  });
  const field = new PlanField(
    profiles.map((p) => p.st),
    segs,
  );
  // faceted: a designed side stands as a wall to where its corners turn
  if (spec.facets) field.designWall = DESIGN_WALL;
  words.push(
    `span: ${profiles.length} station${profiles.length > 1 ? "s" : ""}: ${profiles
      .map(
        (p) =>
          `${p.st.name} at x ${r3(p.st.x)} m (${p.r ? `profile ${p.r.o.name}` : "wing section"}, ${p.st.tangent}${(() => {
            const k = sectionRanges.findIndex(
              (r) => p.st.x >= r.x0 - 1e-6 && p.st.x <= r.x1 + 1e-6,
            );
            return k >= 0
              ? `; in section ${k + 1} ${sectionRanges[k].s.name}: ${describeParams(sectionRanges[k].p)}`
              : "";
          })()})`,
      )
      .join("; ")}`,
  );
  // the front and rear envelope
  const fr = spec.views?.front
    ? res(spec.views.front, "views.front", ["front"])
    : null;
  const br = spec.views?.back
    ? res(spec.views.back, "views.back", ["back"])
    : null;
  const envF = fr ? envelopeOf(fr) : null;
  const envB = br ? envelopeOf(br) : null;
  const viewWords: string[] = [];
  if (envF || envB) {
    const NX = 64;
    const xs: number[] = [];
    for (let i = 0; i <= NX; i++) xs.push((span * i) / NX);
    const built = xs.map((x) => {
      let t = -Infinity;
      let b = Infinity;
      for (const [z0, z1] of chordsAt(half, x)) {
        const n = Math.max(4, Math.ceil((z1 - z0) / 0.03));
        for (let k = 0; k <= n; k++) {
          const z = z0 + ((z1 - z0) * k) / n;
          if (!inPlan([x, z])) continue;
          // closed by the edge as built (a designed side closes to its shoulder)
          const c = field.closedRaw(x, z);
          t = Math.max(t, c.top);
          b = Math.min(b, c.bot);
        }
      }
      return Number.isFinite(t) ? { t, b } : null;
    });
    // contradictions: front against rear
    if (envF && envB) {
      let worst = 0;
      let wx = 0;
      let wl = "upper";
      for (const x of xs) {
        const f = envF(x);
        const b = envB(x);
        if (!f || !b) continue;
        if (Math.abs(f.t - b.t) > worst)
          ((worst = Math.abs(f.t - b.t)), (wx = x), (wl = "upper"));
        if (Math.abs(f.b - b.b) > worst)
          ((worst = Math.abs(f.b - b.b)), (wx = x), (wl = "lower"));
      }
      viewWords.push(
        worst > tolerance
          ? `the front (${fr!.o.name}) and rear (${br!.o.name}) outlines disagree by up to ${r3(worst)} m (the ${wl} line at x ${r3(wx)} m); the body takes their mean`
          : `the front and rear outlines agree within ${r3(worst)} m`,
      );
    }
    const target = (x: number) => {
      const f = envF?.(x) ?? null;
      const b = envB?.(x) ?? null;
      if (f && b) return { t: (f.t + b.t) / 2, b: (f.b + b.b) / 2 };
      return f ?? b;
    };
    // smoothed target
    const tg = xs.map((x) => target(x));
    const sm = tg.map((v, i) => {
      if (!v) return null;
      const near = [tg[i - 1], v, tg[i + 1]].filter(
        (q): q is { t: number; b: number } => !!q,
      );
      return {
        t: near.reduce((a, q) => a + q.t, 0) / near.length,
        b: near.reduce((a, q) => a + q.b, 0) / near.length,
      };
    });
    const gw = Math.max(0, Math.min(1, spec.views?.weight ?? 1));
    const stw = (x: number) => {
      const st = field.stations;
      if (x <= st[0].x) return st[0].views;
      if (x >= st[st.length - 1].x) return st[st.length - 1].views;
      let i = 0;
      while (x > st[i + 1].x) i++;
      const t = (x - st[i].x) / (st[i + 1].x - st[i].x);
      return st[i].views + (st[i + 1].views - st[i].views) * t;
    };
    const s: number[] = [];
    const lb: number[] = [];
    const lt: number[] = [];
    const w: number[] = [];
    let before = 0;
    let n = 0;
    xs.forEach((x, i) => {
      const B = built[i];
      const T = sm[i];
      if (!B || !T || B.t - B.b < 1e-4) {
        s.push(1);
        lb.push(0);
        lt.push(0);
        w.push(0);
        return;
      }
      before = Math.max(before, Math.abs(B.t - T.t), Math.abs(B.b - T.b));
      n++;
      s.push(Math.max(0.2, Math.min(5, (T.t - T.b) / (B.t - B.b))));
      lb.push(B.b);
      lt.push(T.b);
      w.push(gw * stw(x));
    });
    field.agree = { xs, s, lb, lt, w };
    viewWords.unshift(
      `views: the upper and lower envelope across the span from ${[fr?.o.name, br?.o.name].filter(Boolean).join(" and ")} (weight ${gw}${
        field.stations.some((q) => q.views < 1)
          ? `, held at ${field.stations
              .filter((q) => q.views < 1)
              .map((q) => `${q.name} ${q.views}`)
              .join(", ")}`
          : ""
      }): before it the stations alone were up to ${r3(before)} m off it over ${n} places`,
    );
    // contradictions: each side profile against the front/rear envelope at its station
    for (const p of profiles) {
      if (!p.table) continue;
      const T = target(p.st.x);
      if (!T) continue;
      let pt = -Infinity;
      let pb = Infinity;
      for (let z = p.table.z0; z <= p.table.z1; z += 0.02) {
        const v = p.table.at(z);
        if (v) ((pt = Math.max(pt, v.t)), (pb = Math.min(pb, v.b)));
      }
      const dt = pt - T.t;
      const db = pb - T.b;
      if (Math.max(Math.abs(dt), Math.abs(db)) > tolerance) {
        const wv = gw * p.st.views;
        viewWords.push(
          `station ${p.st.name} at x ${r3(p.st.x)} m: the side profile ${p.r!.o.name} has top ${r3(pt)} and bottom ${r3(pb)} m, the front/rear envelope there ${r3(T.t)} and ${r3(T.b)} m (gaps ${r3(dt)} and ${r3(db)} m); built at ${r3(pt + (T.t - pt) * wv)} and ${r3(pb + (T.b - pb) * wv)} m (views weight ${wv}); compromise: "views": 0.5 on this station halves both gaps`,
        );
      }
    }
  }
  // features
  const lineOf = (l: LineSpec, role: string): V2[] => {
    if (Array.isArray(l) && Array.isArray(l[0]))
      return (l as V2[]).map((p) => [Math.abs(p[0]), p[1]] as V2);
    const r = res(l as OutlineRef, role, ["top", "bottom"]);
    return poly2(r, 0, 2, 1).map((p) => [Math.abs(p[0]), p[1]] as V2);
  };
  // as given, both sides of the centre line (a sculpting outline is cut at x 0, not folded)
  const lineRaw = (l: LineSpec, role: string): V2[] => {
    if (Array.isArray(l) && Array.isArray(l[0]))
      return (l as V2[]).map((p) => [p[0], p[1]] as V2);
    const r = res(l as OutlineRef, role, ["top", "bottom"]);
    return poly2(r, 0, 2, 1).map((p) => [p[0], p[1]] as V2);
  };
  const conLines: V2[][] = [];
  // each layout line's name in the reply (where a thin panel lies, the lines meeting there)
  const lineName = new Map<V2[], string>();
  // lines stated as panel lines (a canopy's foot): never bent onto a line beside them
  const keepLines = new Set<V2[]>();
  // lines that end on the centre line (a centred spine's square ends)
  const toCentre = new Set<V2[]>();
  // lines of one skin only (1 top, -1 bottom): the other skin's panels do not take their points
  const lineSide = new Map<V2[], 1 | -1>();
  const bands: { name: string; pts: V2[]; width: number }[] = [];
  const creaseNames: string[] = [];
  // lines drawn on the panels, not built (drawn.ts)
  const drawnStated: Parameters<typeof drawLines>[1] = [];
  // folds: kept as edges at any panel size (never snapped, thinned or merged away)
  const foldLines = new Set<V2[]>();
  const foldStated: FoldStatement[] = [];
  const foldRidges = new Set<string>();
  for (const c of spec.creases ?? []) {
    let pts: V2[];
    if (c.side) {
      const r = res(c.side, `crease ${c.name}: side`, ["left", "right"]);
      const tb = profileTable(poly2(r, 2, 1, 1));
      pts = [];
      for (let z = tb.z0; z <= tb.z1; z += Math.max(0.05, length / 120)) {
        const y = tb.at(z)?.t;
        if (y === undefined) continue;
        let prev: number | null = null;
        for (let x = 0; x <= span; x += 0.01) {
          if (!inPlan([x, z])) {
            if (prev !== null) break;
            continue;
          }
          const { m, h } = field.mapped(x, z);
          const top = m + h * field.edge(x, z).e;
          if (prev !== null && prev >= y && top < y) {
            pts.push([x, z]);
            break;
          }
          prev = top;
        }
      }
      words.push(
        `crease ${c.name}: carried from ${r.o.name} onto the top surface at ${pts.length} places`,
      );
    } else if (c.line) pts = lineOf(c.line, `crease ${c.name}`);
    else
      throw fail(
        `crease ${c.name} needs a line ([x, z] points or a top-view outline) or a side outline`,
        op,
        `{ "name": "${c.name}", "line": [[0.3, 4], [2.8, -1.5]] }`,
      );
    if (pts.length < 2) {
      words.push(`warning: crease ${c.name} has no part on the plan; left out`);
      continue;
    }
    if (c.as === "drawn") {
      drawnStated.push({
        name: `crease ${c.name}`,
        kind: !c.rise ? "seam" : c.rise > 0 ? "raised" : "sunk",
        ...(c.rise ? { by: Math.abs(c.rise) } : {}),
        surface: c.surface ?? "top",
        plan: pts,
        mirror: true,
      });
      continue;
    }
    if (c.as === "fold") {
      foldLines.add(pts);
      foldRidges.add(c.name);
      const w = c.width ?? 0.3;
      foldStated.push({ name: `crease ${c.name}`, pts, left: w, right: w });
    }
    conLines.push(pts);
    lineName.set(pts, `crease ${c.name}`);
    if (c.rise) lineSide.set(pts, c.surface === "bottom" ? -1 : 1);
    creaseNames.push(c.name);
    if (c.rise)
      field.ridges.push({
        name: c.name,
        pts,
        rise: c.rise,
        width: c.width ?? 0.3,
        surface: c.surface ?? "top",
      });
  }
  const offsetLine = (pts: V2[], d: number): V2[] =>
    pts.map((p, i) => {
      const a = pts[Math.max(0, i - 1)];
      const b = pts[Math.min(pts.length - 1, i + 1)];
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const L = Math.hypot(dx, dz) || 1;
      return [p[0] - (dz / L) * d, p[1] + (dx / L) * d] as V2;
    });
  for (const s of spec.spines ?? []) {
    let pts = lineOf(s.line, `spine ${s.name}`);
    // a spine on the centre line runs nose to tail here, so its offset lines (to the line's left)
    // stand at +x (stated tail to nose they fell at -x, off the half plan, and were lost)
    if (pts.every((p) => p[0] < 1e-6) && pts[0][1] < pts[pts.length - 1][1])
      pts = pts.slice().reverse();
    const width = s.width ?? 0.1;
    const flank = s.flank ?? width;
    if (s.as === "drawn") {
      const onC = pts.every((p) => p[0] < 1e-6);
      for (const d of onC ? [width] : [width, -width])
        drawnStated.push({
          name: `spine ${s.name}${onC ? "" : d > 0 ? " left" : " right"}`,
          kind: "raised",
          by: s.height ?? 0.1,
          surface: "top",
          plan: offsetLine(pts, d),
          mirror: true,
        });
      continue;
    }
    let topAt: ((z: number) => number | null) | null = null;
    if (s.top) {
      const r = res(s.top, `spine ${s.name}: top`, ["left", "right"]);
      const tb = profileTable(poly2(r, 2, 1, 1));
      topAt = (z) => tb.at(z)?.t ?? null;
    }
    field.spines.push({
      name: s.name,
      pts,
      width,
      flank,
      topAt,
      height: s.height ?? 0.1,
    });
    bands.push({ name: s.name, pts, width });
    const onCentre = pts.every((p) => p[0] < 1e-6);
    // each end is square: the top ends on a line across it, the end falls over the flank's width
    // as one sloped face, and a hip line runs from each corner of the top to the foot's corner
    const ends = [
      { at: 0, E: pts[0], o: pts[1] },
      { at: 1, E: pts[pts.length - 1], o: pts[pts.length - 2] },
    ].map(({ at, E, o }) => {
      const L = Math.hypot(E[0] - o[0], E[1] - o[1]) || 1;
      const u: V2 = [(E[0] - o[0]) / L, (E[1] - o[1]) / L];
      // the offset lines' positive side (left of the line's own direction)
      const dir: V2 = at === 1 ? u : [-u[0], -u[1]];
      const n: V2 = [-dir[1], dir[0]];
      const P = (a: number, b: number): V2 => [
        E[0] + u[0] * a + n[0] * b,
        E[1] + u[1] * a + n[1] * b,
      ];
      return { at, E, P };
    });
    // (with strips only: the P3.3e layout keeps its lines as they were)
    const sq = !!spec.facets && spec.facets.strips !== false;
    const extend = (l: V2[], sgn: 1 | -1, top: boolean): V2[] => {
      const out = l.slice();
      for (const e of sq ? ends : []) {
        const add: V2[] = top
          ? sgn > 0
            ? [onCentre ? e.E : e.P(0, -width)]
            : []
          : sgn > 0
            ? [
                e.P(flank, width + flank),
                onCentre ? e.P(flank, 0) : e.P(flank, -(width + flank)),
              ]
            : [e.P(flank, -(width + flank))];
        if (e.at === 0) out.unshift(...add.reverse());
        else out.push(...add);
      }
      return out;
    };
    for (const d of [width, width + flank]) {
      const ls = onCentre
        ? [extend(offsetLine(pts, d), 1, d === width)]
        : [
            extend(offsetLine(pts, d), 1, d === width),
            extend(offsetLine(pts, -d), -1, d === width),
          ];
      for (const l of ls) {
        conLines.push(l);
        lineSide.set(l, 1);
        if (s.as === "fold") {
          foldLines.add(l);
          // the top edge: outward (the offset's side) down the flank, inward across the top
          if (d === width)
            foldStated.push({
              name: `spine ${s.name}`,
              pts: l,
              left: l === ls[1] ? width : flank,
              right: l === ls[1] ? flank : width,
            });
        }
        if (onCentre && sq) toCentre.add(l);
        lineName.set(l, `spine ${s.name} ${d === width ? "top edge" : "foot"}`);
      }
    }
    for (const e of sq ? ends : [])
      for (const sg of onCentre ? [1] : [1, -1]) {
        const hip = [e.P(0, sg * width), e.P(flank, sg * (width + flank))];
        conLines.push(hip);
        lineSide.set(hip, 1);
        lineName.set(hip, `spine ${s.name} end`);
      }
    words.push(
      `spine ${s.name}: flat top ${r3(2 * width)} m wide, flanks ${r3(flank)} m, top ${s.top ? `from the side outline's upper line` : `${s.height ?? 0.1} m above the skin`}; each end square, falling over ${r3(flank)} m as one sloped face`,
    );
  }
  for (const s of spec.steps ?? []) {
    const pts = lineOf(s.line, `step ${s.name}`);
    const width = s.width ?? 0.03;
    const side = s.side === "right" ? -1 : 1;
    if (s.as === "drawn") {
      drawnStated.push({
        name: `step ${s.name}`,
        kind: s.height >= 0 ? "raised" : "sunk",
        by: Math.abs(s.height),
        surface: "top",
        plan: pts,
        mirror: true,
      });
      continue;
    }
    field.steps.push({ name: s.name, pts, height: s.height, side, width });
    // the ramp's far edge on the raised side (offsetLine's positive side is the line's left)
    const ramp = offsetLine(pts, side * width);
    conLines.push(pts, ramp);
    lineSide.set(pts, 1);
    lineSide.set(ramp, 1);
    lineName.set(pts, `step ${s.name}`);
    lineName.set(ramp, `step ${s.name} ramp`);
    words.push(
      `step ${s.name}: the skin on its ${s.side ?? "left"} raised ${s.height} m over ${width} m`,
    );
  }
  // sculpting: character lines (a hard crease with a step on one side), hollows and raised panels
  // (their rim and floor edge panel lines: hard for a hard rim, soft for a soft one)
  const softLines: V2[][] = [];
  // character lines whose step strip closes to a point at its ends (panels)
  const sculptTips: string[] = [];
  // sculpted lines come in close pairs on purpose (a rim and its floor's edge): never merged
  // (and spaced to their width, their points kept: a rim strip of long thin panels is no panel)
  const noSnap = new Map<V2[], number>();
  const rimStep = (w: number) => (facet ? Math.min(facet.size, 3.5 * w) : 0);
  // a loop as two open halves meeting at their ends (a layout line is open)
  const halves = (l: V2[]): V2[][] => {
    const m = Math.max(1, Math.floor(l.length / 2));
    return [l.slice(0, m + 1), [...l.slice(m), l[0]]];
  };
  for (const s of spec.sculpt ?? []) {
    if (s.kind === "character") {
      if (!s.line)
        throw fail(
          `character line ${s.name} needs a line ([x, z] points or a top-view outline)`,
          op,
          `{ "kind": "character", "name": "${s.name}", "line": [[0.5, 3], [2.4, -1]], "height": 0.03, "side": "left" }`,
        );
      const pts = lineOf(s.line, `character line ${s.name}`);
      const height = s.height ?? 0.03;
      const width = s.width ?? 0.05;
      if (s.as === "drawn") {
        drawnStated.push({
          name: `character line ${s.name}`,
          kind: height >= 0 ? "raised" : "sunk",
          by: Math.abs(height),
          surface: "top",
          plan: pts,
          mirror: true,
        });
        continue;
      }
      const side = s.side === "right" ? -1 : 1;
      const fade = s.fade ?? 0.25;
      field.steps.push({ name: s.name, pts, height, side, width, fade });
      // the step's two edges as one loop (in two halves), so the strip is closed; with panels the
      // strip closes to a point at each end (its edges meet at the crease's end), so no end edge
      // as short as the step's width stands beside long panels as a pair of thin triangles
      const dpts = facet ? densify(pts, rimStep(width)) : pts;
      const o = offsetLine(dpts, side * width);
      const strip =
        facet && o.length > 2
          ? [...dpts, ...o.slice(1, -1).reverse()]
          : [...pts, ...offsetLine(pts, side * width).reverse()];
      if (facet && o.length > 2) sculptTips.push(s.name);
      for (const h of halves(strip)) {
        conLines.push(h);
        lineSide.set(h, 1);
        lineName.set(h, `character line ${s.name}`);
        noSnap.set(h, rimStep(width));
      }
      softLines.push(offsetLine(pts, side * (width + fade)));
      words.push(
        `character line ${s.name}: a hard crease over ${pts.length} points (${r3(polyLen(pts))} m), the skin on its ${s.side ?? "left"} raised ${height} m over ${width} m and back to the skin over ${fade} m beyond (and past its ends); both edges of the step are hard panel lines, the fade's end a soft one${sculptTips.includes(s.name) ? `; as panels the strip closes to a point at each end (no end edge ${width} m short beside the panels)` : ""}`,
      );
      continue;
    }
    if (s.kind !== "hollow" && s.kind !== "raised") continue;
    if (!s.outline)
      throw fail(
        `${s.kind} ${s.name} needs an outline (closed [x, z] points or a top-view outline)`,
        op,
        `{ "kind": "${s.kind}", "name": "${s.name}", "outline": [[0.6, 1], [0.9, 1], [0.9, -1], [0.6, -1]], "depth": 0.04, "rim": "hard" }`,
      );
    const given = lineRaw(s.outline, `${s.kind} ${s.name}`);
    if (
      given.length > 2 &&
      Math.hypot(
        given[0][0] - given[given.length - 1][0],
        given[0][1] - given[given.length - 1][1],
      ) < 1e-9
    )
      given.pop();
    if (s.as === "drawn") {
      // the outline as given, closed; one side only is mirrored
      const crosses =
        given.some((q) => q[0] < -1e-6) && given.some((q) => q[0] > 1e-6);
      drawnStated.push({
        name: `${s.kind === "raised" ? "raised panel" : "hollow"} ${s.name}`,
        kind: s.kind === "raised" ? "raised" : "sunk",
        by: Math.abs(s.depth ?? 0.03),
        surface: s.surface ?? "top",
        plan: [...given, given[0]],
        mirror: !crosses,
      });
      continue;
    }
    // on the centre line: an outline across x 0 is cut there, one closing on x 0 has no rim there
    let co: CentreOutline;
    try {
      co = centreOutline(given);
    } catch (why) {
      throw fail(
        `${s.kind} ${s.name}: ${String(why)}`,
        op,
        `{ "kind": "${s.kind}", "name": "${s.name}", "outline": [[-0.3, 1], [0.3, 1], [0.3, -1], [-0.3, -1]] }`,
      );
    }
    const loop = co.loop;
    const onC = co.centre.some((c) => c) ? co.centre : undefined;
    const dep = Math.abs(s.depth ?? 0.03) * (s.kind === "raised" ? -1 : 1);
    const width = s.width ?? 0.04;
    const hard = (s.rim ?? "hard") === "hard";
    const surface = s.surface ?? "top";
    const outside = loop.filter((q) => !inPlan(q)).length;
    field.hollows.push({
      name: s.name,
      loop,
      depth: dep,
      width,
      hard,
      surface,
      ...(onC ? { centre: onC } : {}),
    });
    const inner = onC
      ? insetOnCentre(loop, onC, width, offsetLoop)
      : offsetLoop(loop, width);
    const rings = onC
      ? [...rimRuns(loop, onC), ...rimRuns(inner, onC)]
      : [...halves(loop), ...halves(inner)];
    for (const r of rings) {
      lineSide.set(r, surface === "bottom" ? -1 : 1);
      if (onC) toCentre.add(r);
      noSnap.set(r, rimStep(width));
      lineName.set(
        r,
        `${s.kind === "raised" ? "raised panel" : "hollow"} ${s.name}`,
      );
    }
    if (hard) conLines.push(...rings);
    else softLines.push(...rings);
    const xs = loop.map((q) => q[0]);
    const zs = loop.map((q) => q[1]);
    words.push(
      `${s.kind === "raised" ? "raised panel" : "hollow"} ${s.name}: ${r3(Math.abs(dep))} m ${s.kind === "raised" ? "out of" : "into"} the ${surface} inside an outline ${r3(Math.max(...xs) - Math.min(...xs))} by ${r3(Math.max(...zs) - Math.min(...zs))} m (x ${r3(Math.min(...xs))} to ${r3(Math.max(...xs))}, z ${r3(Math.min(...zs))} to ${r3(Math.max(...zs))}), ${hard ? "hard" : "soft"} rim falling over ${width} m; its rim and the floor's edge are ${hard ? "hard" : "soft"} panel lines${co.how === "crosses" ? `; it crosses the centre line: taken whole, its half at x >= 0 kept and mirrored (the given part at x < 0 lies within ${r3(co.mismatch)} m of that mirror)` : co.how === "closes" ? "; it closes on the centre line: no rim there, the mirror carries it on" : co.how === "mirrored" ? "; given at x < 0: its mirror taken" : ""}${outside ? `; warning: ${outside} of its points lie off the plan` : ""}`,
    );
  }
  for (const p of profiles)
    if (p.st.tangent === "crease")
      for (const [z0, z1] of chordsAt(half, p.st.x))
        conLines.push([
          [p.st.x, z0],
          [p.st.x, z1],
        ]);
  // the mesh
  const least = facet ? facet.size : spacing / 4;
  const tol = facet
    ? (facet.tol ?? facet.size / 12)
    : Math.min(0.004, spacing / 25);
  const maxEdge = facet ? facet.size * 4 : spacing;
  const edgeD = (q: V2) => {
    let d = Infinity;
    for (const s of segs) d = Math.min(d, segDist(q, s.a, s.b));
    return d;
  };
  // extra hard lines (a faceted canopy's foot on this body: a shared edge row)
  for (const l of facet?.lines ?? []) {
    const pts = l.pts.map((p) => [Math.abs(p[0]), p[1]] as V2);
    conLines.push(pts);
    lineName.set(pts, l.name);
    lineSide.set(pts, 1);
    keepLines.add(pts);
    if (pts[0][0] < 1e-6 || pts[pts.length - 1][0] < 1e-6) toCentre.add(pts);
    words.push(
      `panel line ${l.name}: ${pts.length} points (${r3(polyLen(pts))} m), a hard panel line`,
    );
  }
  // soft layout lines (ridge bands' sides, station lines) give way to sculpted lines: broken where
  // they come within 0.3 x the panel size of one (a crossing there would sit beside a rim point)
  const giveWay = (pts: V2[]): V2[][] => {
    const fixedL = [...noSnap.keys()];
    if (!facet || !fixedL.length) return [pts];
    const gap = 0.3 * facet.size;
    const dense: V2[] = [];
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const n = Math.max(
        1,
        Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (facet.size / 5)),
      );
      for (let k = 0; k < n; k++)
        dense.push([
          a[0] + ((b[0] - a[0]) * k) / n,
          a[1] + ((b[1] - a[1]) * k) / n,
        ]);
    }
    dense.push(pts[pts.length - 1]);
    const out: V2[][] = [];
    let cur: V2[] = [];
    const flush = () => {
      if (cur.length > 1 && polyLen(cur) > 0.5 * facet.size) out.push(cur);
      cur = [];
    };
    for (const q of dense) {
      const near = fixedL.some((l) => lineDist(q, l).d < gap);
      if (near) flush();
      else cur.push(q);
    }
    flush();
    return out;
  };
  // facets: the panel layout (rows along the edge, lines, columns and rows across the length)
  const panels = facet
    ? panelMesh(
        field,
        border,
        holes,
        [
          ...conLines.map((pts, i) => ({
            pts,
            hard: true,
            src: i,
            snap: !noSnap.has(pts),
            name: lineName.get(pts),
            toCentre: toCentre.has(pts),
            keep: keepLines.has(pts) || foldLines.has(pts),
            ...(lineSide.has(pts) ? { side: lineSide.get(pts) } : {}),
            ...(noSnap.has(pts) ? { step: noSnap.get(pts), fixed: true } : {}),
          })),
          ...softLines.map((pts) => ({
            pts,
            hard: false,
            src: -1,
            snap: false,
            name: lineName.get(pts),
            toCentre: toCentre.has(pts),
            ...(lineSide.has(pts) ? { side: lineSide.get(pts) } : {}),
            ...(noSnap.has(pts) ? { step: noSnap.get(pts), fixed: true } : {}),
          })),
          // where a ridge or groove fades out: panel lines, so the band is two flat strips
          ...field.ridges.flatMap((r) =>
            [r.width, -r.width].flatMap((d) =>
              giveWay(offsetLine(r.pts, d)).map((pts) => ({
                pts,
                hard: false,
                src: -1,
                // (a fold's band: kept at any panel size, so the fold keeps its turn)
                ...(foldRidges.has(r.name) ? { keep: true, snap: false } : {}),
              })),
            ),
          ),
          ...profiles.flatMap((p) =>
            p.st.x > 1e-6 && p.st.tangent !== "crease"
              ? chordsAt(half, p.st.x).flatMap(([z0, z1]) =>
                  giveWay([
                    [p.st.x, z0],
                    [p.st.x, z1],
                  ]).map((pts) => ({ pts, hard: false, src: -1, col: true })),
                )
              : [],
          ),
        ],
        profiles.map((p) => p.st.x),
        {
          size: facet.size,
          tol,
          rows: spec.edge_rows ?? [...FACET_ROWS, CORNER_ROW],
          roundOnly: spec.edge_rows ? 0 : 0.3,
          angle: facet.angle ?? 12,
          strips: facet.strips !== false,
          cutDepth: Object.fromEntries(
            (spec.cuts ?? []).map((c) => [
              c.name,
              (c.recess ?? 0) + (c.inset ?? 0),
            ]),
          ),
        },
      )
    : null;
  // rows along the edge where it closes: long strips, not scattered triangles
  const rows = panels
    ? { rows: [], margins: [] }
    : edgeRows(
        segs,
        inPlan,
        edgeD,
        spec.edge_rows ?? (facet ? [0.4, 1] : [0.12, 0.35, 0.7]),
        least,
        Math.max(least, 0.02),
      );
  const cl = panels
    ? {
        lines: panels.hardChains.map((c) => c.pts),
        src: panels.hardChains.map((c) => c.src),
      }
    : constraintLines(
        [...conLines, ...rows.rows],
        inPlan,
        edgeD,
        [...conLines.map(() => Math.max(least * 0.6, 0.01)), ...rows.margins],
        Math.max(least, 0.02),
      );
  let lines = cl.lines;
  let src = cl.src;
  if (!panels && !triangulates(border, holes, lines)) {
    // a line that touches the plan's edge or another line badly: kept only the lines that fit
    const kept: number[] = [];
    for (let i = 0; i < lines.length; i++)
      if (
        triangulates(
          border,
          holes,
          [...kept, i].map((k) => lines[k]),
        )
      )
        kept.push(i);
    const lost = lines
      .map((_, i) => i)
      .filter((i) => !kept.includes(i))
      .map((i) =>
        src[i] < creaseNames.length
          ? `crease ${creaseNames[src[i]]}`
          : src[i] < conLines.length
            ? "a spine or step edge"
            : "a row along the edge",
      );
    words.push(
      `warning: ${lost.length} line${lost.length > 1 ? "s" : ""} left out because they touch the plan's edge or each other: ${[...new Set(lost)].join(", ")}`,
    );
    lines = kept.map((k) => lines[k]);
    src = kept.map((k) => src[k]);
  }
  const meshOpts = {
    tol,
    least,
    maxEdge,
    goal: facet?.angle ?? 20,
    borderStep: facet ? facet.size * 1.2 : spacing,
  };
  const pm = panels ?? planMesh(field, border, holes, lines, meshOpts);
  if (!pm)
    throw fail(
      "the plan could not be triangulated (the outline crosses itself, or a line touches the edge)",
      `${op}: plan ${planR.o.name}`,
      "fair the plan (trace op fair), or keep crease and spine lines inside the plan",
    );
  const L = liftPlan(
    op,
    field,
    pm,
    (spec.cuts ?? []).map((c) => ({
      name: c.name,
      inset: c.inset ?? 0,
      recess: c.recess ?? 0,
      rake: c.rake ?? 0,
    })),
    bands,
    {
      wallStep: spec.facets ? spec.facets.size : 0,
      ...(panels ? { only: panels.only } : {}),
    },
  );
  for (const n of L.notes) words.push(`warning: ${n}`);
  const mesh: RegionMesh = makeMesh({
    positions: L.positions,
    triangles: L.triangles,
    region: L.region,
    regionNames: L.regionNames,
    hardEdges: L.hard,
  });
  mesh.check = checkMesh(mesh);
  // least angle in 3D
  let smallest = 180;
  let under5 = 0;
  {
    const P = mesh.positions;
    const T = mesh.triangles;
    const ang = (a: number, b: number, c: number) => {
      const u = [
        P[b * 3] - P[a * 3],
        P[b * 3 + 1] - P[a * 3 + 1],
        P[b * 3 + 2] - P[a * 3 + 2],
      ];
      const v = [
        P[c * 3] - P[a * 3],
        P[c * 3 + 1] - P[a * 3 + 1],
        P[c * 3 + 2] - P[a * 3 + 2],
      ];
      const l = Math.hypot(...u) * Math.hypot(...v);
      return l > 0
        ? (Math.acos(
            Math.max(
              -1,
              Math.min(1, (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / l),
            ),
          ) *
            180) /
            Math.PI
        : 0;
    };
    for (let t = 0; t < T.length; t += 3) {
      const a = T[t];
      const b = T[t + 1];
      const c = T[t + 2];
      const m = Math.min(ang(a, b, c), ang(b, c, a), ang(c, a, b));
      smallest = Math.min(smallest, m);
      if (m < 5) under5++;
    }
  }
  // strips: a planar panel cut by its diagonal is one face; the least angle is the faces'
  const byFace = panels?.stats.strip
    ? faceAngles(mesh.positions, mesh.triangles)
    : null;
  if (byFace) {
    smallest = byFace.least;
    under5 = byFace.under5;
  }
  const faces = flatFaces(mesh, 0.5);
  // drawn lines laid on the panels; per built line its thin faces and the roughness along it
  const drawn = drawLines(
    mesh,
    drawnStated.map((d) => ({ ...d, name: `${op}:${d.name}` })),
  );
  const foldMeasured = foldStated.length
    ? measureFolds(mesh, foldStated, (x, z) => field.heights(x, z).top)
    : [];
  const lineWords = facet
    ? lineCosts(
        mesh,
        conLines
          .filter((l) => lineName.has(l))
          .map((l) => ({ name: lineName.get(l)!, pts: l })),
        drawn,
        facet.size,
      )
    : [];
  // named lines: creases and spine edges on the top surface, mirrored
  const named: NamedLine[] = [];
  const lift = (pts: V2[], sx: number): Vec3[] =>
    pts.map((q) => [sx * q[0], field.heights(q[0], q[1]).top, q[1]] as Vec3);
  lines.forEach((l, i) => {
    if (src[i] >= conLines.length) return;
    const nm =
      src[i] < creaseNames.length
        ? `crease.${creaseNames[src[i]]}`
        : `edge.${i}`;
    named.push({ name: `${op}:${nm}_l`, kind: "crease", points: lift(l, 1) });
    if (l.some((q) => q[0] > 1e-6))
      named.push({
        name: `${op}:${nm}_r`,
        kind: "crease",
        points: lift(l, -1),
      });
  });
  // numbers per view
  const checks: OutlineGap[] = [];
  const trace = (r: Resolved): Resolved => {
    // measured against the trace when the body was built on its fair version
    const nm =
      r.o.fair_of ??
      (r.o.name.endsWith(".fair") ? r.o.name.slice(0, -5) : null);
    if (!nm) return r;
    const o = refs.outlines.find(
      (q) => q.name === nm && q.picture === r.o.picture,
    );
    return o ? { o, f: r.f } : r;
  };
  const gap = (r: Resolved, also: Resolved[] = []) => {
    const t = trace(r);
    checks.push(
      silhouetteGap(mesh, t.f, outlinePoints(t.o, 1) as P2[], {
        tolerance,
        outline: t.o.name,
        also: also.map((a) => outlinePoints(trace(a).o, 1) as P2[]),
      }),
    );
  };
  gap(planR);
  // the side silhouette of the blended body, when stated (each station is checked on its own below)
  if (spec.views?.side)
    gap(res(spec.views.side, "views.side", ["left", "right"]));
  if (fr) gap(fr);
  if (br) gap(br);
  // each outline station: the built section at its x against its profile
  const stations: PlanformInfo["stations"] = [];
  for (const p of profiles) {
    if (!p.table) continue;
    const d: { v: number; z: number }[] = [];
    for (
      let z = p.table.z0;
      z <= p.table.z1;
      z += Math.max(0.02, length / 300)
    ) {
      const v = p.table.at(z);
      if (!v || !inPlan([p.st.x, z])) continue;
      const h = field.heights(p.st.x, z);
      d.push({ v: Math.abs(h.top - v.t), z }, { v: Math.abs(h.bot - v.b), z });
    }
    if (!d.length) continue;
    const s = d.map((q) => q.v).sort((a, b) => a - b);
    const w = d.reduce((a, q) => (q.v > a.v ? q : a));
    stations.push({
      name: p.st.name,
      x: r3(p.st.x),
      median: r3(s[Math.floor(s.length / 2)]),
      largest: r3(w.v),
      at: r3(w.z),
    });
  }
  // per section: the bottom as built against the side profile and the front/rear views there
  for (const sr of sectionRanges)
    for (const p of profiles) {
      if (!p.table || p.st.x < sr.x0 - 1e-6 || p.st.x > sr.x1 + 1e-6) continue;
      let built = Infinity;
      let side = Infinity;
      for (let z = p.table.z0; z <= p.table.z1; z += 0.02) {
        if (!inPlan([p.st.x, z])) continue;
        built = Math.min(built, field.heights(p.st.x, z).bot);
        const v = p.table.at(z);
        if (v) side = Math.min(side, v.b);
      }
      const ev = [envF?.(p.st.x), envB?.(p.st.x)].filter(
        (v): v is { t: number; b: number } => !!v,
      );
      const view = ev.length
        ? ev.reduce((a, v) => a + v.b, 0) / ev.length
        : null;
      if (!Number.isFinite(built) || !Number.isFinite(side)) continue;
      words.push(
        `section ${sr.s.name} at station ${p.st.name} (x ${r3(p.st.x)} m): bottom built at ${r3(built)} m; the side profile ${p.r!.o.name} has ${r3(side)} m (missed by ${r3(Math.abs(built - side))} m)${view !== null ? `, the front/rear views ${r3(view)} m (missed by ${r3(Math.abs(built - view))} m); the station's "views" weight (${p.st.views}) decides between them` : ""}`,
      );
    }
  // per section: how it meets the body inboard (where the plan goes on inside its inner line):
  // the top and bottom slope across the span on both sides of the line, and the turn between
  for (const sr of sectionRanges) {
    const dx = 0.08;
    const za = Number.isFinite(sr.z0) ? sr.z0 : -Infinity;
    const zb = Number.isFinite(sr.z1) ? sr.z1 : Infinity;
    const zs: number[] = [];
    for (let z = Math.max(za, -1e3); z <= Math.min(zb, 1e3); z += 0.05)
      if (
        inPlan([sr.x0 - 2 * dx, z]) &&
        inPlan([sr.x0 + 2 * dx, z]) &&
        field.edge(sr.x0, z).d > 2 * dx
      )
        zs.push(z);
    if (!zs.length) continue;
    const z = zs[Math.floor(zs.length / 2)];
    const H = (x: number) => field.heights(x, z);
    const sl = (k: "top" | "bot", x1: number, x2: number) =>
      (H(x2)[k] - H(x1)[k]) / (x2 - x1);
    const tin = sl("top", sr.x0 - 2 * dx, sr.x0 - dx);
    const tout = sl("top", sr.x0 + dx, sr.x0 + 2 * dx);
    const bin = sl("bot", sr.x0 - 2 * dx, sr.x0 - dx);
    const bout = sl("bot", sr.x0 + dx, sr.x0 + 2 * dx);
    const turn = (a: number, b: number) =>
      Math.round((Math.abs(Math.atan(b) - Math.atan(a)) * 180) / Math.PI);
    words.push(
      `section ${sr.s.name} meets the body inboard at x ${r3(sr.x0)} m (z ${r3(z)}): top slope ${r3(tin)} inside, ${r3(tout)} in the section (a turn of ${turn(tin, tout)} deg), bottom ${r3(bin)} and ${r3(bout)} (${turn(bin, bout)} deg); the tangent there is the stations' (${sr.s.flat === false ? "as stated per station" : "flat"}): a station with "tangent": "crease" at the line makes it a hard turn`,
    );
  }
  const tris = mesh.triangles.length / 3;
  const ok = mesh.check.ok;
  // the faceted skin against the smooth one: across the skin, from the smooth skin's points
  let sg: SkinGap | null = null;
  if (facet) {
    let zLo = Infinity;
    let zHi = -Infinity;
    for (const q of half)
      ((zLo = Math.min(zLo, q[1])), (zHi = Math.max(zHi, q[1])));
    const L = zHi - zLo;
    sg = skinGap(
      mesh,
      (x, z) => field.heights(x, z),
      Math.max(0.02, facet.size / 6),
      Math.max(0.03, tol),
      (q) => {
        const sr = sectionRanges.find(
          (r) => q[0] >= r.x0 && q[0] <= r.x1 && q[1] >= r.z0 && q[1] <= r.z1,
        );
        if (sr) return `section ${sr.s.name}`;
        return q[1] > zHi - 0.2 * L
          ? "nose"
          : q[1] < zLo + 0.2 * L
            ? "tail"
            : "middle";
      },
    );
  }
  const report = [
    `planform ${op}: one skin for hull, wings and pods from plan ${planR.o.name} and ${profiles.length} span station${profiles.length > 1 ? "s" : ""}; ${ok ? "closed and valid" : `NOT valid: ${mesh.check.message}`}; ${tris} triangles, ${faces} flat faces${facet && sg ? ` (facets: least size ${facet.size} m, aimed within ${r3(tol)} m of the smooth skin; largest gap ${r3(sg.err)} m at plan [${sg.at.map(r3).join(", ")}] (${sg.surface}), ${Math.round(sg.within * 100)} % of the skin within ${r3(Math.max(0.03, tol))} m)` : ""}; smallest angle ${r3(smallest)} deg${byFace ? ` (of a flat face: a planar panel split by its diagonal counts as one), ${under5} faces` : `, ${under5} triangles`} under 5 deg`,
    ...(sg
      ? [
          `gap to the smooth skin (across it, every ${r3(Math.max(0.02, facet!.size / 6))} m of the plan, top and bottom): ${sg.parts.map((p: SkinGap["parts"][number]) => `${p.name} largest ${r3(p.err)} m at [${p.at.map(r3).join(", ")}] (${p.surface})${p.over ? `, ${p.over} places over ${r3(Math.max(0.03, tol))} m` : ""}`).join("; ")}`,
        ]
      : []),
    ...checks.map(
      (g) =>
        `${g.view} ${g.outline}: median ${g.median_m} m, worst ${g.worst_m} m (${g.worst_side}) at [${g.worst_at.join(", ")}], ${Math.round(g.within * 100)} % within ${g.tolerance} m, overlap ${Math.round(g.overlap * 100)} %`,
    ),
    ...stations.map(
      (s) =>
        `station ${s.name} at x ${s.x} m: built section against its profile median ${s.median} m, largest ${s.largest} m at z ${s.at}`,
    ),
    ...viewWords,
    ...words,
    ...foldWords(foldMeasured),
    ...lineWords,
    `edge: ${baseEdge.kind}${baseEdge.kind === "cut" ? "" : `, closing over ${baseEdge.r} m`}${spec.edges?.length ? `; ${spec.edges.length} stretch${spec.edges.length > 1 ? "es" : ""} stated` : ""}`,
    panels
      ? `panels: ${panels.stats.points} plan points; ${panels.stats.rows} rows along the edge (at ${(spec.edge_rows ?? FACET_ROWS).join(", ")} of its closing distance${spec.edge_rows ? "" : ", the first on round edges only; on a designed edge also where its smaller corner meets its flat"}), ${panels.stats.lines} crease, spine, step and station lines, ${panels.stats.columns} columns and ${panels.stats.lengthRows} rows across the length; quads split along the flatter diagonal (${panels.stats.flips} flips); ${panels.stats.crossings ? `${panels.stats.crossings} crossings of two lines moved onto a point of the first beside them (nearer than ${r3(Math.max(0.01, 0.3 * facet!.size))} m); ` : ""}${panels.stats.removed} points left out for thin triangles, ${panels.stats.added} added where the panels left the skin by over ${r3(2 * tol)} m; least angle ${r3(panels.stats.least3d)} deg at plan [${panels.stats.leastAt.map(r3).join(", ")}], ${panels.stats.under10} triangles under 10 deg, ${panels.stats.under15} under 15 deg (top and bottom skin, before the edge walls and cut faces)`
      : `mesh: ${pm.pts.length} plan points after ${pm.rounds} rounds (a point where the facets left the skin by over ${r3(tol)} m, none nearer than ${r3(least)} m); ${src.filter((k) => k < conLines.length).length} crease and spine lines and ${src.filter((k) => k >= conLines.length).length} rows along the edge kept as edges`,
    ...(panels?.stats.strip ? stripWords(panels.stats.strip) : []),
    ...(panels?.stats.snapped ?? [])
      .filter((s) => s.src >= 0 && s.onto >= 0)
      .map((s) => {
        const nm = (k: number) =>
          k < creaseNames.length
            ? `crease ${creaseNames[k]}`
            : "a spine or step edge";
        return `${nm(s.src)} runs within ${r3(panels!.stats.snap)} m of ${nm(s.onto)} at ${s.points} points: it takes that line's points there (one panel line; the ridge itself is where stated)`;
      }),
    ...(facet && !panels
      ? [
          "warning: the panel layout could not be triangulated; the facets were placed point by point instead",
        ]
      : []),
    `regions: ${mesh.regions.map((r) => r.name.split(":")[1]).join(", ")}`,
    ...(ok
      ? []
      : [
          "next: fair the plan, or keep lines away from its edge, and build again",
        ]),
  ];
  return {
    mesh,
    lines: named,
    landmarks: [],
    report,
    ...(drawn.length ? { drawn } : {}),
    planform: {
      checks,
      stations,
      faces,
      triangles: tris,
      smallest: r3(smallest),
      under5,
      views: viewWords,
      heights: (x: number, z: number) => field.heights(Math.abs(x), z),
      plan: {
        pts: pm.pts,
        tris: pm.tris,
        hard: pm.hard,
        ...(panels ? { layout: panels.layout } : {}),
      },
    },
  };
}

/** For callers that need it: the half plan's chords at x (several where hull and pod are apart). */
export { chordsAt, lineDist };
