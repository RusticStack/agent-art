// The hair statement and its builder. A statement is a list of parts in the scalp coordinate
// (frame.ts): a cap (a shell offset from the scalp, thickness by zone), locks and clumps (solid
// faceted tubes with a root, a flow, a length, lift, taper and a tip), masses (bun, lumps), curls
// (scattered faceted lumps), braids (a faceted rope of lobes) and, on the jaw coordinate, beard
// patches. Parts off the midline are mirrored unless `mirror: false`. The builder unites the
// parts into one closed solid (manifold-3d, through backends/mesh.ts) and cuts the body out of it,
// so the hair is closed, never self-crossing and never through the scalp, then colours each facet.
import type { FixedMesh } from "../../soft/fixed/mesh.ts";
import {
  loadMesh,
  type MeshData,
  type MeshLib,
  type SolidRef,
} from "../../backends/mesh.ts";
import { crossings } from "../../rig/measure.ts";
import type { ScalpPaint } from "./paint.ts";
import {
  type HairlineSpec,
  type JawLevel,
  type ScalpFrame,
  type JawFrame,
  scalpFrame,
  jawFrame,
  frameLine,
} from "./frame.ts";
import {
  type Piece,
  sheetShell,
  ringTube,
  blob,
  frameAt,
  sectionRing,
  signedVolume,
} from "./parts.ts";
import { type HairColour, facetColour } from "./colour.ts";
import {
  type ClumpPart,
  type ClumpsPart,
  type PlaitPart,
  type Guide,
  plaitPieces,
  clumpPieces,
  clumpsOf,
  clumpProfile,
  scalpGround,
  jawGround,
} from "./flow.ts";
export type { ClumpPart, ClumpsPart, PlaitPart } from "./flow.ts";
import { type DrapePart, type HairTip, drapePiece, TIP_MIN } from "./mass.ts";
export type { DrapePart, HairTip } from "./mass.ts";
import { type LoftsPart, loftsOf, loftPiece } from "./loft.ts";
export type { LoftsPart } from "./loft.ts";
import { hairEdges } from "./edges.ts";
import {
  type V3,
  add,
  sub,
  scl,
  dot,
  norm,
  len,
  dist,
  rotate,
  along,
  hash01,
  smooth,
  clamp,
  DEG,
  cross,
  pt,
} from "./vec.ts";

/** A scalp coordinate: [u azimuth degrees, v from crown 0 to hairline 1]. */
export type UV = [number, number];

/** Where a lock heads at its root (projected on the scalp's tangent plane). */
export type Flow =
  | "out"
  | "crown"
  | "back"
  | "down"
  | "forward"
  | "side"
  | "up"
  | { to: UV }
  | V3;

export interface CapPart {
  part: "cap";
  /** Thickness over the crown, metres (default 0.012). */
  top?: number;
  /** Thickness at the hairline zones: front, side, back, nape (default top x 0.7). */
  front?: number;
  side?: number;
  back?: number;
  nape?: number;
  /** v range where the crown thickness gives way to the zone values (default [0.3, 0.95]). */
  blend?: [number, number];
  /** Share of the thickness kept at the hairline rim (default 0.55; a hard step). */
  edge?: number;
  /** v of the cap's edge (default 1, the hairline). */
  reach?: number;
  /**
   * A parting: a valley at azimuth u from v `from` to `to` (default 0 to 0.9), `width` degrees
   * each side (default 1: a groove; 6 to 10 a real valley), `depth` the share of the thickness
   * taken out at its floor (default 0.85). Paint it with paintScalp's `parting`.
   */
  parting?: {
    u: number;
    from?: number;
    to?: number;
    width?: number;
    depth?: number;
  };
  /**
   * A feathered hairline: the thickness runs to nothing over this band in v before the cap's edge
   * (e.g. 0.12). Replaces `edge` (the hard step). Blend it with paintScalp's `feather`.
   */
  feather?: number;
  /**
   * Wedge tips past the edge: per azimuth range [from, to] degrees, `count` tips `length` metres
   * long (thin wedges lying on the skin: forehead, temples, sideburns, nape).
   */
  tips?: { u: [number, number]; count: number; length: number }[];
  /**
   * Rounding passes of a feathered edge (default 10 without wedge tips, else 0): the hairline's
   * corners are drawn in so the edge is one calm line; the scalp paint keeps the stated shape.
   */
  round?: number;
  /** Radial lumps, share of the thickness (default 0.12; curls and coils use more). */
  lumps?: number;
  /** How deep the inner surface sinks under the scalp before the body is cut out, metres (default 0.006). */
  sink?: number;
}

export interface LockPart {
  part: "lock";
  at: UV;
  flow?: Flow;
  /** Degrees about the scalp normal, from the flow (left side; mirrored on the right). */
  turn?: number;
  length: number;
  /** Full width and thickness at the root, metres. */
  width: number;
  thick: number;
  /** Rise off the head at the middle of the lock, metres (default 0). */
  lift?: number;
  /** Rise at the root that fades along the lock (a quiff), metres (default 0). */
  rise?: number;
  /** Gravity share 0 to 1 (default 0.6). */
  fall?: number;
  /** How far below the ear top the lock follows the head before it hangs, metres (default 0.02). */
  hug?: number;
  /** Width kept at the tip, share (default 0.35). */
  taper?: number;
  tip?: "point" | "blunt" | "chisel";
  sides?: 3 | 4 | 5 | 6;
  segments?: number;
  /** Degrees per segment about the lock's width axis (curls the lock under, negative out). */
  curl?: number;
  /** Degrees the section turns from root to tip. */
  twist?: number;
  /** A band round the lock at this share of its length (a tail's tie), or none. */
  tie?: number;
  /** Hair bones along it (a tail), 0 to 4 (default 0). */
  bones?: number;
  mirror?: boolean;
}

export interface LocksPart extends Omit<LockPart, "part" | "at"> {
  part: "locks";
  /** A row of `count` locks between two scalp points. */
  from: UV;
  to: UV;
  count: number;
  /** Seeded spread of length and width, share (default 0.12). */
  jitter?: number;
}

export interface MassPart {
  part: "mass";
  at: UV;
  /** Across, out from the head, along the flow; metres (full sizes). */
  size: V3;
  /** Centre off the scalp, metres (default half the out size). */
  out?: number;
  flow?: Flow;
  rings?: number;
  segs?: number;
  jitter?: number;
  mirror?: boolean;
}

export interface CurlsPart {
  part: "curls";
  /** Lump size, metres. */
  size: number;
  /** Lumps on one half (mirrored), default from the size. */
  count?: number;
  /** v range covered (default [0, 1]). */
  v?: [number, number];
  /** Centre off the scalp, metres (default the cap thickness there). */
  out?: number;
  jitter?: number;
}

export interface BraidPart {
  part: "braid";
  at: UV;
  flow?: Flow;
  turn?: number;
  length: number;
  width: number;
  thick: number;
  /** Lobes along it (default from the length, one per width). */
  lobes?: number;
  fall?: number;
  hug?: number;
  /** End tuft length, metres (default 0.04; 0 none). */
  tuft?: number;
  bones?: number;
  mirror?: boolean;
}

/** A beard patch on the jaw coordinate (a azimuth, elevation by named levels). */
export interface PatchPart {
  part: "patch";
  /** Azimuth range, degrees (default [-90, 90]). */
  a?: [number, number];
  /** Top and bottom lines: a level or degrees, or [at the front, at the ends]. */
  top: JawLevel | number | [JawLevel | number, JawLevel | number];
  bottom: JawLevel | number | [JawLevel | number, JawLevel | number];
  thick: number;
  /** Thickness at the front centre (default thick). */
  front?: number;
  /** Leave the mouth bare: half width in degrees (default 0: no hole). */
  mouth?: number;
  /** How deep the inner surface sinks under the skin before the body is cut out, metres (default 0.004). */
  sink?: number;
  /**
   * Grows out of the skin: the thickness runs to nothing over this share of the patch at its top
   * line, bottom line and ends (e.g. 0.35); the paint (paintBeard) carries on past the edge.
   */
  feather?: number;
}

export type HairPart =
  | CapPart
  | LockPart
  | LocksPart
  | MassPart
  | CurlsPart
  | BraidPart
  | PatchPart
  | ClumpPart
  | ClumpsPart
  | PlaitPart
  | DrapePart
  | LoftsPart;

export interface HairStatement {
  name: string;
  /** "hair" (head, default) or "beard". */
  kind?: "hair" | "beard";
  hairline?: HairlineSpec;
  parts: HairPart[];
  colour?: HairColour;
  /** Plane size, metres (default 0.04: about the scalp's own facets, 38 mm). */
  facet?: number;
  /** Triangle budget [least, most] (default [150, 900]). */
  budget?: [number, number];
  seed?: number;
  /** Paint on the scalp under or instead of the hair (a buzz, a fade): paintScalp (paint.ts). */
  paint?: ScalpPaint;
  /** The most clump tips the style shows (strong tips, each at least TIP_MIN long). */
  tips?: number;
}

export interface HairRecord {
  part: number;
  along: number;
  facet: number;
  /** "tie" for bands; the rest are hair ("cap", "lock", "mass", "curl", "braid", "patch", "root" for faces cut against the body). */
  kind: string;
}

/** sRGB per triangle from the records (facet tone, ramp, grey, ties). */
export function paintFacets(
  spec: HairColour,
  records: HairRecord[],
  record: Uint32Array,
): Float32Array {
  const colour = new Float32Array(record.length * 3);
  record.forEach((i, t) => {
    const r = records[i];
    colour.set(
      facetColour(spec, {
        along: r.along,
        facet: r.facet,
        kind: r.kind === "tie" ? "tie" : "hair",
      }),
      t * 3,
    );
  });
  return colour;
}

export interface HairFacts {
  triangles: number;
  vertices: number;
  closed: boolean;
  genus: number;
  pieces: number;
  volume_cm3: number;
  /** Smallest gap to the body, mm (0 where the hair rests on it). */
  gap_mm: number;
  /** Hair inside the body, cm3 (0 by construction). */
  inside_cm3: number;
  ears: "clear" | "covered";
  eyes: "clear" | "covered";
  budget: [number, number];
  inBudget: boolean;
  /** Clump tips stated by the parts (each at least TIP_MIN long). */
  tips: number;
  /** Sharp tips that are not a stated clump tip (saw teeth): 0 for a clean edge. */
  spikes: number;
  /** Plane size, mm: the area-weighted median of sqrt(area) over the flat planes of the outside. */
  plane_mm: number;
  /** Triangle pairs that cross inside one piece (the united cap and each loft): 0. */
  crossings: number;
}

export interface Hair {
  name: string;
  kind: "hair" | "beard";
  positions: Float64Array;
  triangles: Uint32Array;
  /** Per triangle: index into `records`. */
  record: Uint32Array;
  records: HairRecord[];
  parts: {
    name: string;
    kind: string;
    bones: number;
    path?: V3[];
    /** A clump's guide curve (points, outward directions, length shares). */
    guide?: Guide;
    /** A loft's chain: its joints (start, then each bone's tail) and collision radii. */
    joints?: V3[];
    radius?: number[];
    /** A loft without a chain: the chained lofts it follows (part indices) and their shares. */
    follow?: [number, number][];
  }[];
  /** Per vertex: its loft ring's place in bone units (-1 in the cap; NaN off the lofts). */
  loftX?: Float32Array;
  /** The stated clump tips: where each ends and its free length, metres. */
  tips: HairTip[];
  /** sRGB per triangle. */
  colour: Float32Array;
  roughness: number;
  statement: HairStatement;
  frame: ScalpFrame;
  facts: HairFacts;
  reply: string;
  ms: number;
}

// ---------------------------------------------------------------- statement checks

const PART_KINDS = [
  "cap",
  "lock",
  "locks",
  "mass",
  "curls",
  "braid",
  "patch",
  "clump",
  "clumps",
  "plait",
  "drape",
  "lofts",
];

function checkStatement(st: HairStatement) {
  if (!st || typeof st.name !== "string" || !Array.isArray(st.parts))
    throw new Error(
      'hair: give { name, parts: [...] }, e.g. { name: "crop", parts: [{ part: "cap", top: 0.008 }] }',
    );
  st.parts.forEach((p, i) => {
    if (!PART_KINDS.includes((p as { part: string }).part))
      throw new Error(
        `hair ${st.name}: part ${i} "${(p as { part: string }).part}" is unknown; use ${PART_KINDS.join(", ")}`,
      );
    const q = p as unknown as Record<string, unknown>;
    for (const k of ["length", "width", "thick", "top", "size"]) {
      const v = q[k];
      if (typeof v === "number" && !(v > 0 && v < 1.2))
        throw new Error(
          `hair ${st.name}: part ${i} (${p.part}) ${k} ${v} m is outside 0 to 1.2 m`,
        );
    }
  });
}

// ---------------------------------------------------------------- mirroring

const mirrorFlow = (f: Flow | undefined): Flow | undefined => {
  if (!f || typeof f === "string") return f;
  if (Array.isArray(f)) return [-f[0], f[1], f[2]];
  return { to: [-f.to[0], f.to[1]] };
};

function expand(parts: HairPart[]): { part: HairPart; side: 1 | -1 }[] {
  const out: { part: HairPart; side: 1 | -1 }[] = [];
  for (const p of parts) {
    out.push({ part: p, side: 1 });
    if (p.part === "cap" || p.part === "curls" || p.part === "patch") continue;
    if (p.part === "clumps" || p.part === "lofts") {
      if (p.mirror === false) continue;
      const mid =
        Math.abs(p.from[0]) < 1e-6 &&
        Math.abs(p.to[0]) < 1e-6 &&
        p.mirror !== true;
      if (mid) continue;
      out.push({
        part: {
          ...p,
          from: [-p.from[0], p.from[1]] as ClumpPart["at"],
          to: [-p.to[0], p.to[1]] as ClumpPart["at"],
          flow: mirrorFlow(p.flow as Flow) as ClumpPart["flow"],
          turn: -(p.turn ?? 0),
          ...(p.wave ? { wave: -p.wave } : {}),
        } as HairPart,
        side: -1,
      });
      continue;
    }
    if (p.part === "drape") {
      // a mass whose root line lies on the midline (or spans it, stated with mirror: false) is
      // one piece; any other is mirrored
      const mid = p.root.every(
        (a) => Math.abs(a[0]) < 1e-6 || Math.abs(Math.abs(a[0]) - 180) < 1e-6,
      );
      if (p.mirror === false || (mid && p.mirror !== true)) continue;
      out.push({
        part: {
          ...p,
          root: p.root.map((a) => [-a[0], a[1]]) as DrapePart["root"],
          flow: mirrorFlow(p.flow as Flow) as DrapePart["flow"],
          turn: -(p.turn ?? 0),
          ...(p.wave ? { wave: -p.wave } : {}),
        },
        side: -1,
      });
      continue;
    }
    if (p.part === "clump" || p.part === "plait") {
      const u = p.at[0];
      const onMid = Math.abs(u) < 1e-6 || Math.abs(Math.abs(u) - 180) < 1e-6;
      if (p.mirror === false || (onMid && p.mirror !== true)) continue;
      out.push({
        part: {
          ...p,
          at: [-u, p.at[1]] as ClumpPart["at"],
          flow: mirrorFlow(p.flow as Flow) as ClumpPart["flow"],
          turn: -(p.turn ?? 0),
          ...(p.part === "clump" && p.wave ? { wave: -p.wave } : {}),
        } as HairPart,
        side: -1,
      });
      continue;
    }
    if (p.part === "locks") {
      if (p.mirror === false) continue;
      const mid = Math.abs(p.from[0]) < 1e-6 && Math.abs(p.to[0]) < 1e-6;
      if (mid) continue;
      out.push({
        part: {
          ...p,
          from: [-p.from[0], p.from[1]],
          to: [-p.to[0], p.to[1]],
          flow: mirrorFlow(p.flow),
          turn: -(p.turn ?? 0),
          twist: -(p.twist ?? 0),
        },
        side: -1,
      });
      continue;
    }
    const u = p.at[0];
    const onMid = Math.abs(u) < 1e-6 || Math.abs(Math.abs(u) - 180) < 1e-6;
    if (p.mirror === false || (onMid && p.mirror !== true)) continue;
    const m = { ...p, at: [-u, p.at[1]] as UV, flow: mirrorFlow(p.flow) };
    if ("turn" in m) (m as LockPart).turn = -((p as LockPart).turn ?? 0);
    if ("twist" in m) (m as LockPart).twist = -((p as LockPart).twist ?? 0);
    out.push({ part: m as HairPart, side: -1 });
  }
  return out;
}

// ---------------------------------------------------------------- the cap

/** Thickness of a cap at (u, v), metres (0 without a cap). */
export function capThickness(cap: CapPart | undefined, u: number, v: number) {
  if (!cap || v > (cap.reach ?? 1) + 0.04) return 0;
  const top = cap.top ?? 0.012;
  const z = (x: number | undefined) => x ?? top * 0.7;
  const a = Math.abs(((((u + 180) % 360) + 360) % 360) - 180); // 0 front .. 180 back
  // zone value round the head: front 0, side 90, back 180; the nape under the back
  const fs = a <= 90 ? a / 90 : 1;
  const sb = a > 90 ? (a - 90) / 90 : 0;
  let zone =
    a <= 90
      ? z(cap.front) + (z(cap.side) - z(cap.front)) * smooth(0, 1, fs)
      : z(cap.side) + (z(cap.back) - z(cap.side)) * smooth(0, 1, sb);
  if (a > 120 && cap.nape !== undefined)
    zone += (cap.nape - zone) * smooth(0.75, 1, v) * smooth(120, 180, a);
  const [b0, b1] = cap.blend ?? [0.3, 0.95];
  let t = top + (zone - top) * smooth(b0, b1, v);
  const reach = cap.reach ?? 1;
  // feathered: a ramp that stays thin near the edge (the last millimetres read as paint)
  if (cap.feather)
    t *= (1 - 0.97 * smooth(reach - cap.feather, reach + 0.01, v)) ** 1.8;
  else t *= 1 - (1 - (cap.edge ?? 0.55)) * smooth(reach - 0.12, reach, v);
  if (cap.parting) {
    const p = cap.parting;
    const du = Math.abs(((((u - p.u + 180) % 360) + 360) % 360) - 180);
    const inV = v >= (p.from ?? 0) - 0.05 && v <= (p.to ?? 0.9) + 0.05;
    if (p.width === undefined) {
      if (inV && du < 1) t = Math.min(t, 0.0025);
    } else if (inV) {
      const ends =
        smooth((p.from ?? 0) - 0.05, (p.from ?? 0) + 0.05, v) *
        (1 - smooth((p.to ?? 0.9) - 0.05, (p.to ?? 0.9) + 0.05, v));
      t *= 1 - (p.depth ?? 0.85) * ends * (1 - smooth(0, p.width, du));
    }
  }
  return t;
}

/** Thinnest cap shell, metres: a feathered edge goes thinner than a hard one. */
const capMin = (cap: CapPart) => (cap.feather ? 0.0005 : 0.0012);

/** The cap's tip ranges with their mirrors (a range on one side is stated once). */
function tipList(cap: CapPart): NonNullable<CapPart["tips"]> {
  const out: NonNullable<CapPart["tips"]> = [];
  for (const tp of cap.tips ?? []) {
    out.push(tp);
    const [a, b] = tp.u;
    if (Math.min(a, b) >= 0 && Math.max(a, b) > 0 && Math.max(a, b) < 180)
      out.push({ ...tp, u: [-b, -a] });
  }
  return out;
}

/** Extra azimuths a cap needs: the parting's valley and the wedge tips' points and notches. */
function capColumns(cap: CapPart, us: number[]): number[] {
  const add1: number[] = [];
  if (cap.parting?.width) {
    const { u, width } = cap.parting;
    for (const k of [-1, -0.5, 0, 0.5, 1]) add1.push(u + k * width);
  }
  for (const tp of tipList(cap)) {
    const [a, b] = tp.u;
    const n = Math.max(1, Math.round(tp.count));
    for (let i = 0; i <= 2 * n; i++) add1.push(a + ((b - a) * i) / (2 * n));
  }
  const wrap = (x: number) => ((((x + 180) % 360) + 360) % 360) - 180;
  const all = [...us];
  for (const x0 of add1) {
    const x = wrap(x0);
    // the stated column replaces a near one
    let k = -1;
    all.forEach((y, j) => {
      const d = Math.abs(wrap(y - x));
      if (d < 2.5 && (k < 0 || d < Math.abs(wrap(all[k] - x)))) k = j;
    });
    if (k >= 0 && !add1.some((z) => Math.abs(wrap(z - all[k])) < 1e-9))
      all[k] = x;
    else if (k < 0) all.push(x);
  }
  return [...new Set(all.map((x) => Math.round(wrap(x) * 1e6) / 1e6))].sort(
    (a, b) => a - b,
  );
}

/** How far past the cap's edge the wedge tips reach at azimuth u, metres (0 between them). */
function tipReach(cap: CapPart, u: number): number {
  const wrap = (x: number) => ((((x + 180) % 360) + 360) % 360) - 180;
  let best = 0;
  for (const tp of tipList(cap)) {
    const [a, b] = tp.u;
    const n = Math.max(1, Math.round(tp.count));
    const lo = Math.min(a, b),
      hi = Math.max(a, b);
    const x = wrap(u);
    if (x < lo - 1e-6 || x > hi + 1e-6) continue;
    const s = ((x - lo) / (hi - lo || 1)) * n;
    const f = s - Math.floor(s);
    const k = Math.min(n - 1, Math.floor(s));
    // tips of slightly different lengths
    const L = tp.length * (0.75 + 0.5 * hash01(7, k, Math.round(lo)));
    best = Math.max(best, L * (1 - Math.abs(f - 0.5) * 2));
  }
  return best;
}

function buildCap(
  fr: ScalpFrame,
  cap: CapPart,
  facet: number,
  seed: number,
): Piece {
  const reach = cap.reach ?? 1;
  const gap = cap.sink ?? 0.006;
  // columns round the hairline at about the facet size; a column on the parting
  const ring = Array.from(
    { length: 48 },
    (_, i) => fr.point(-180 + i * 7.5, reach).at,
  );
  let per = 0;
  ring.forEach((p, i) => (per += dist(p, ring[(i + 1) % ring.length])));
  const N0 = Math.max(8, Math.round(per / facet / 2) * 2);
  let us = Array.from({ length: N0 }, (_, j) => -180 + (360 * j) / N0);
  if (cap.parting && cap.parting.width === undefined) {
    const pu = cap.parting.u;
    let k = 0;
    us.forEach((u, j) => {
      if (Math.abs(u - pu) < Math.abs(us[k] - pu)) k = j;
    });
    us[k] = pu;
  }
  us = capColumns(cap, us);
  const N = us.length;
  const minT = capMin(cap);
  const feathered = !!cap.feather || !!cap.tips?.length;
  // rows by the longest meridian (the back runs further than the front)
  let arc = 0;
  for (const u of [0, 90, 180]) {
    let s = 0;
    for (let i = 0; i < 6; i++)
      s += dist(
        fr.point(u, (reach * i) / 6).at,
        fr.point(u, (reach * (i + 1)) / 6).at,
      );
    arc = Math.max(arc, s);
  }
  const K = Math.max(2, Math.round(arc / facet));
  const lumps = cap.lumps ?? 0.12;
  const outer: V3[] = [];
  const inner: V3[] = [];
  const want: number[] = [];
  const nrm: V3[] = [];
  const vtx = (
    u: number,
    v: number,
    k: number,
    j = 0,
    edgeRow = false,
    vt = v,
  ) => {
    const h = fr.point(u, v);
    // a feathered cap's lumps run along the meridians (ridges from the crown out)
    const r = feathered
      ? 0.7 * (hash01(seed, j, 3) * 2 - 1) + 0.3 * (hash01(seed, k, j) * 2 - 1)
      : hash01(seed, k, Math.round(u * 10)) * 2 - 1;
    const t = edgeRow ? 0 : capThickness(cap, u, vt) * (1 + lumps * r);
    outer.push(add(h.at, scl(h.normal, Math.max(minT, t))));
    // the inner surface sinks under the scalp: the body cut makes it the scalp itself
    inner.push(add(h.at, scl(h.normal, -gap)));
    want.push(Math.max(minT, t));
    nrm.push(h.normal);
    return outer.length - 1;
  };
  const pole = vtx(0, 0, 0);
  const rows: number[][] = [];
  // a feathered edge is rounded: the hairline's corners (sideburns, temples) are drawn in along
  // the surface so the edge reads as one calm line; the scalp paint keeps the stated shape
  const ve = us.map(() => reach);
  const passes = cap.round ?? (cap.feather && !cap.tips?.length ? 10 : 0);
  if (passes) {
    let E = us.map((u) => fr.point(u, reach).at);
    for (let it = 0; it < passes; it++)
      E = E.map((p, j) =>
        add(scl(p, 0.5), scl(add(E[(j + N - 1) % N], E[(j + 1) % N]), 0.25)),
      );
    E.forEach((p, j) => (ve[j] = Math.min(reach, fr.uvOf(p)[1])));
  }
  for (let k = 1; k <= K; k++)
    rows.push(
      us.map((u, j) =>
        vtx(u, (ve[j] * k) / K, k * 1000 + j, j, false, (reach * k) / K),
      ),
    );
  // the wedge tips (and a thin lip all round a feathered edge): one row past the edge
  if (feathered) {
    rows.push(
      us.map((u, j) => {
        const a = fr.point(u, ve[j]).at,
          b = fr.point(u, ve[j] + 0.05).at;
        const perV = dist(a, b) / 0.05 || 0.1;
        const dv = (tipReach(cap, u) + 0.002) / perV;
        return vtx(u, ve[j] + dv, (K + 1) * 1000 + j, j, true);
      }),
    );
  }
  const KR = rows.length;
  const tris: [number, number, number][] = [];
  const al: number[] = [];
  const stripOf: number[] = [];
  for (let j = 0; j < N; j++) {
    tris.push([pole, rows[0][j], rows[0][(j + 1) % N]]);
    al.push(0.1);
    stripOf.push(j);
  }
  for (let k = 0; k + 1 < KR; k++)
    for (let j = 0; j < N; j++) {
      const a = rows[k][j],
        b = rows[k][(j + 1) % N],
        c = rows[k + 1][(j + 1) % N],
        d = rows[k + 1][j];
      const t = (k + 1) / K;
      // the diagonal whose middle stands further off the scalp (the flatter fit)
      const clear = (x: number, y: number) => {
        const m = scl(add(outer[x], outer[y]), 0.5);
        const d = sub(m, fr.centre);
        return len(d) - fr.ray(d).r;
      };
      if (clear(a, c) >= clear(b, d)) tris.push([a, d, c], [a, c, b]);
      else tris.push([a, d, b], [b, d, c]);
      al.push(t, t);
      stripOf.push(j, j);
    }
  liftChords(fr, outer, nrm, want, tris, minT);
  const sh = sheetShell(outer, inner, tris, al);
  // strips: a sheet triangle i keeps its column; the walls and the inside take column 0
  const strip: number[] = [];
  tris.forEach((_, i) => strip.push(stripOf[i], stripOf[i]));
  while (strip.length < sh.triangles.length / 3) strip.push(0);
  return { ...sh, strip };
}

/**
 * A flat facet spanning a curved scalp dips toward it in the middle (a chord). Facets whose
 * centre or edge middles come nearer the scalp than 60 % of their corners' thickness (at least
 * 1.2 mm) are lifted, their corners moved out along their normals; three passes.
 */
function liftChords(
  fr: ScalpFrame,
  outer: V3[],
  nrm: V3[],
  want: number[],
  tris: [number, number, number][],
  minT = 0.0012,
) {
  for (let pass = 0; pass < 3; pass++) {
    const push = new Float64Array(outer.length);
    for (const [a, b, c] of tris) {
      const need = Math.max(minT, 0.6 * ((want[a] + want[b] + want[c]) / 3));
      const probes: V3[] = [
        scl(add(add(outer[a], outer[b]), outer[c]), 1 / 3),
        scl(add(outer[a], outer[b]), 0.5),
        scl(add(outer[b], outer[c]), 0.5),
        scl(add(outer[c], outer[a]), 0.5),
      ];
      let short = 0;
      for (const p of probes) {
        const d = sub(p, fr.centre);
        const r = len(d);
        const hit = fr.ray(d);
        short = Math.max(short, hit.r + need - r);
      }
      if (short > 0)
        for (const v of [a, b, c]) push[v] = Math.max(push[v], short);
    }
    let moved = 0;
    push.forEach((s, v) => {
      if (s > 0) {
        outer[v] = add(outer[v], scl(nrm[v], s * 1.05));
        moved++;
      }
    });
    if (!moved) break;
  }
}

// ---------------------------------------------------------------- locks

function flowDir(
  fr: ScalpFrame,
  flow: Flow | undefined,
  u: number,
  v: number,
  n: V3,
): V3 {
  const f = flow ?? "out";
  let d: V3;
  if (Array.isArray(f)) d = f as V3;
  else if (typeof f === "object") {
    const q = fr.point(f.to[0], f.to[1]).at;
    d = sub(q, fr.point(u, v).at);
  } else if (f === "out" || f === "crown") {
    const a = fr.point(u, Math.max(0, v - 0.04)).at,
      b = fr.point(u, v + 0.04).at;
    d = sub(b, a);
    if (len(d) < 1e-6) d = [Math.sin(u * DEG), 0, Math.cos(u * DEG)];
    if (f === "crown") d = scl(d, -1);
  } else if (f === "back") d = [0, 0, -1];
  else if (f === "down") d = [0, -1, 0];
  else if (f === "forward") d = [0, 0, 1];
  else if (f === "up") d = [0, 1, 0];
  else d = [Math.sign(Math.sin(u * DEG)) || 1, 0, 0];
  let t = along(norm(d), n);
  if (len(t) < 1e-6) t = along([0, -1, 0], n);
  return norm(t);
}

interface PathOpts {
  at: UV;
  flow?: Flow;
  turn?: number;
  length: number;
  lift?: number;
  rise?: number;
  fall?: number;
  hug?: number;
  curl?: number;
  segments: number;
  /** Offset of the path's centre off the scalp at the root, metres. */
  base: number;
  /** Offset along the way (follows the cap under the lock); default `base`. */
  baseAt?: (p: V3) => number;
}

/** The lock's centre line: hugs the head (at its offset) above the hug line, then hangs. */
export function lockPath(
  fr: ScalpFrame,
  o: PathOpts,
): { pts: V3[]; outs: V3[] } {
  const [u, v] = o.at;
  const root = fr.point(u, v);
  let dir = flowDir(fr, o.flow, u, v, root.normal);
  if (o.turn) dir = norm(rotate(dir, root.normal, o.turn));
  const S = o.segments;
  const step = o.length / S;
  const hugY = fr.marks.earTop[1] - (o.hug ?? 0.02);
  const fall = o.fall ?? 0.6;
  const off = (t: number, q?: V3) =>
    (q && o.baseAt ? o.baseAt(q) : o.base) +
    (o.lift ?? 0) * Math.pow(Math.sin(Math.PI * Math.min(1, t)), 0.8) +
    (o.rise ?? 0) * (1 - t) * (1 - t);
  let p = add(root.at, scl(root.normal, off(0)));
  const pts: V3[] = [p];
  const outs: V3[] = [root.normal];
  let hugging = true;
  for (let i = 1; i <= S; i++) {
    const t = i / S;
    if (o.curl) {
      const b = norm(cross(dir, outs[outs.length - 1]));
      dir = norm(rotate(dir, b, o.curl));
    }
    const free = !hugging;
    dir = norm(add(dir, [0, -fall * (free ? 0.55 : 0.12), 0]));
    let q = add(p, scl(dir, step));
    const c = fr.closest(q);
    const want = off(t, q);
    hugging = hugging && q[1] > hugY;
    if (hugging || c.d < want) q = add(c.at, scl(c.out, want));
    const moved = sub(q, p);
    if (len(moved) > 1e-6) dir = norm(moved);
    pts.push(q);
    outs.push(c.out);
    p = q;
  }
  return { pts, outs };
}

function lockPiece(
  fr: ScalpFrame,
  cap: CapPart | undefined,
  l: LockPart,
): Piece[] {
  const segs =
    l.segments ?? Math.max(2, Math.min(6, Math.round(l.length / 0.05) + 1));
  const capT = capThickness(cap, l.at[0], l.at[1]);
  // the root sinks into the cap; along the way the lock rides on the cap (its underside just
  // clear of it), so the union cuts the cap only round the root
  const base = capT * 0.4 + l.thick * 0.1;
  const baseAt = (q: V3) => {
    const [uu, vv] = fr.uvOf(q);
    return capThickness(cap, uu, vv) * 1.05 + l.thick * 0.6 * 0.45 + 0.0015;
  };
  const { pts, outs } = lockPath(fr, { ...l, segments: segs, base, baseAt });
  const sides = l.sides ?? 4;
  const taper = l.taper ?? 0.35;
  const tip = l.tip ?? "point";
  const rings: V3[][] = [];
  const alongs: number[] = [];
  const n = pts.length;
  const last = tip === "point" ? n - 1 : n;
  for (let i = 0; i < last; i++) {
    const t = i / (n - 1);
    const tan = norm(sub(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)]));
    let { b, n: nn } = frameAt(tan, outs[i]);
    if (l.twist) {
      b = rotate(b, tan, l.twist * t);
      nn = rotate(nn, tan, l.twist * t);
    }
    let w = (l.width / 2) * (1 - (1 - taper) * Math.pow(t, 1.1));
    const h = l.thick * (1 - 0.45 * (1 - taper) * t);
    if (tip === "chisel" && i === n - 1) w *= 0.12;
    rings.push(sectionRing(pts[i], b, nn, w, h * 0.6, sides));
    alongs.push(t);
  }
  const out: Piece[] = [
    ringTube(rings, alongs, tip === "point" ? pts[n - 1] : undefined),
  ];
  if (l.tie !== undefined)
    out.push(tieBand(pts, outs, l.tie, l.width * 0.42, l.thick));
  return out;
}

/** A band round a path at share s of its length. */
function tieBand(
  pts: V3[],
  outs: V3[],
  s: number,
  w: number,
  h: number,
): Piece {
  const n = pts.length;
  const x = clamp(s, 0, 1) * (n - 1);
  const i = Math.min(n - 2, Math.floor(x));
  const c = add(pts[i], scl(sub(pts[i + 1], pts[i]), x - i));
  const tan = norm(sub(pts[i + 1], pts[i]));
  const { b, n: nn } = frameAt(tan, outs[i]);
  const r = Math.max(w, h * 0.6) * 1.05;
  const ring = (dc: number) =>
    Array.from({ length: 6 }, (_, k) => {
      const a = (k / 6) * 2 * Math.PI;
      return add(
        add(c, scl(tan, dc)),
        add(scl(b, Math.cos(a) * r), scl(nn, Math.sin(a) * r * 0.85)),
      );
    });
  const p = ringTube([ring(-0.005), ring(0.005)], [0.5, 0.5]);
  return p;
}

function locksOf(p: LocksPart, seed: number): LockPart[] {
  const out: LockPart[] = [];
  const j = p.jitter ?? 0.12;
  for (let i = 0; i < p.count; i++) {
    const s = p.count === 1 ? 0.5 : i / (p.count - 1);
    const r1 = hash01(seed, i, 21) * 2 - 1,
      r2 = hash01(seed, i, 22) * 2 - 1;
    const { from, to, count, jitter, ...rest } = p;
    void count;
    void jitter;
    out.push({
      ...rest,
      part: "lock",
      at: [from[0] + (to[0] - from[0]) * s, from[1] + (to[1] - from[1]) * s],
      length: p.length * (1 + j * r1),
      width: p.width * (1 + j * 0.6 * r2),
      mirror: false,
    });
  }
  return out;
}

// ---------------------------------------------------------------- masses, curls, braids

function massPiece(fr: ScalpFrame, m: MassPart, seed: number): Piece {
  const h = fr.point(m.at[0], m.at[1]);
  const t = flowDir(fr, m.flow ?? "out", m.at[0], m.at[1], h.normal);
  const b = norm(cross(t, h.normal));
  const c = add(h.at, scl(h.normal, m.out ?? m.size[1] / 2));
  return blob(
    c,
    scl(b, m.size[0] / 2),
    scl(t, m.size[2] / 2),
    scl(h.normal, m.size[1] / 2),
    m.rings ?? 2,
    m.segs ?? 6,
    m.jitter ?? 0.12,
    seed,
    0.6,
  );
}

function curlPieces(
  fr: ScalpFrame,
  cap: CapPart | undefined,
  c: CurlsPart,
  seed: number,
): Piece[] {
  const [v0, v1] = c.v ?? [0, 1];
  const count =
    c.count ?? Math.round((0.018 / (c.size * c.size)) * (v1 - v0) + 2);
  const out: Piece[] = [];
  const gold = 137.508;
  for (let i = 0; i < count; i++) {
    const s = (i + 0.5) / count;
    const v = v0 + (v1 - v0) * Math.sqrt(s);
    // left half (u 0..180), mirrored
    const u = ((i * gold) % 180) + 2;
    for (const side of [1, -1]) {
      const uu = u * side;
      const h = fr.point(uu, v);
      const j = 1 + (c.jitter ?? 0.2) * (hash01(seed, i, 31) * 2 - 1);
      const r = (c.size / 2) * j;
      const o = c.out ?? capThickness(cap, uu, v) * 0.8;
      const t = flowDir(fr, "out", uu, v, h.normal);
      const b = norm(cross(t, h.normal));
      out.push(
        blob(
          add(h.at, scl(h.normal, o)),
          scl(b, r * 1.1),
          scl(t, r * 1.2),
          scl(h.normal, r * 0.7),
          2,
          5,
          0.18,
          seed + i * 7 + (side > 0 ? 0 : 3),
          0.4 + 0.5 * v,
        ),
      );
    }
  }
  return out;
}

function braidPieces(
  fr: ScalpFrame,
  cap: CapPart | undefined,
  br: BraidPart,
): Piece[] & { tie: number } {
  const lobes =
    br.lobes ?? Math.max(3, Math.round(br.length / (br.width * 0.85)));
  const capT = capThickness(cap, br.at[0], br.at[1]);
  const { pts, outs } = lockPath(fr, {
    at: br.at,
    flow: br.flow,
    turn: br.turn,
    length: br.length,
    fall: br.fall ?? 0.9,
    hug: br.hug,
    segments: lobes * 2,
    base: capT * 0.6 + br.thick * 0.35,
  });
  const out = [] as unknown as Piece[] & { tie: number };
  out.tie = lobes;
  const spacing = br.length / lobes;
  for (let k = 0; k < lobes; k++) {
    const i = 2 * k + 1;
    const tan = norm(sub(pts[i + 1], pts[i - 1]));
    const { b, n } = frameAt(tan, outs[i]);
    const tilt = (k % 2 ? 1 : -1) * 32;
    const shrink = 1 - 0.3 * (k / lobes);
    const ay = rotate(scl(tan, spacing * 0.72), n, tilt);
    const ax = rotate(scl(b, (br.width / 2) * shrink), n, tilt);
    out.push(
      blob(
        pts[i],
        ax,
        ay,
        scl(n, br.thick * 0.5 * shrink),
        1,
        4,
        0,
        0,
        k / lobes,
      ),
    );
  }
  out.push(tieBand(pts, outs, 1, br.width * 0.3, br.thick * 0.7));
  const tuft = br.tuft ?? 0.04;
  if (tuft > 0) {
    const e = pts[pts.length - 1];
    const d = norm(sub(e, pts[pts.length - 2]));
    const { b, n } = frameAt(d, outs[outs.length - 1]);
    const r0 = sectionRing(e, b, n, br.width * 0.28, br.thick * 0.4, 4);
    const mid = add(e, scl(d, tuft * 0.5));
    const r1 = sectionRing(mid, b, n, br.width * 0.36, br.thick * 0.35, 4);
    out.push(ringTube([r0, r1], [0.9, 0.95], add(e, scl(d, tuft))));
  }
  return out;
}

// ---------------------------------------------------------------- beard patches

/** Thickness of a feathered beard patch at a point (its jaw coordinate), metres; 0 outside. */
export function patchThickness(jf: JawFrame, p: PatchPart, q: V3): number {
  const d = sub(q, jf.centre);
  const a = Math.atan2(d[0], d[2]) / DEG;
  const e = Math.atan2(d[1], Math.hypot(d[0], d[2])) / DEG;
  const [a0, a1] = p.a ?? [-90, 90];
  if (a < a0 || a > a1) return 0;
  const lv = (x: PatchPart["top"]): [number, number] =>
    Array.isArray(x)
      ? [jf.level(x[0]), jf.level(x[1])]
      : [jf.level(x), jf.level(x)];
  const amax = Math.max(Math.abs(a0), Math.abs(a1)) || 1;
  const line = (l: [number, number]) =>
    l[0] + (l[1] - l[0]) * smooth(0, 1, Math.abs(a) / amax);
  const top = line(lv(p.top)),
    bot = line(lv(p.bottom));
  const s = (e - bot) / (top - bot || 1);
  if (s < 0 || s > 1) return 0;
  const front = p.front ?? p.thick;
  let t =
    p.thick + (front - p.thick) * (1 - smooth(0, 0.6, Math.abs(a) / amax));
  const fe = p.feather ?? 0;
  if (fe) {
    const sa = (a - a0) / (a1 - a0 || 1);
    t *=
      smooth(0, fe, s) *
      smooth(0, fe, 1 - s) *
      smooth(0, fe, Math.min(sa, 1 - sa) * 2);
  }
  return t;
}

function patchPiece(
  jf: JawFrame,
  p: PatchPart,
  facet: number,
  seed: number,
): Piece {
  const [a0, a1] = p.a ?? [-90, 90];
  const lv = (x: PatchPart["top"]): [number, number] =>
    Array.isArray(x)
      ? [jf.level(x[0]), jf.level(x[1])]
      : [jf.level(x), jf.level(x)];
  const top = lv(p.top),
    bot = lv(p.bottom);
  const amax = Math.max(Math.abs(a0), Math.abs(a1)) || 1;
  const line = (l: [number, number], a: number) =>
    l[0] + (l[1] - l[0]) * smooth(0, 1, Math.abs(a) / amax);
  // columns at about the facet size round a jaw of about 0.075 m
  const span = (a1 - a0) * DEG * 0.075;
  const C = Math.max(2, Math.round(span / facet));
  const midE = (top[0] - bot[0]) * DEG * 0.08;
  const fe = p.feather ?? 0;
  const R = Math.max(fe ? 4 : 1, Math.round(Math.abs(midE) / facet));
  const gap = p.sink ?? 0.004;
  const outer: V3[] = [];
  const inner: V3[] = [];
  const idx: number[][] = [];
  const mouthE = [jf.level("lip") - 2, jf.level("nose") + 1];
  // a feathered patch leaves the mouth as a smooth opening: inside an ellipse round the mouth
  // the outer side dips under the skin, so the body cut draws its edge (no stepped cells)
  const ellipse = (a: number, e: number) =>
    p.mouth
      ? Math.hypot(
          a / p.mouth,
          (e - (mouthE[0] + mouthE[1]) / 2) / ((mouthE[1] - mouthE[0]) / 2),
        )
      : Infinity;
  for (let j = 0; j <= C; j++) {
    const a = a0 + ((a1 - a0) * j) / C;
    const col: number[] = [];
    for (let i = 0; i <= R; i++) {
      const s = i / R;
      const e = line(bot, a) + (line(top, a) - line(bot, a)) * s;
      const h = jf.point(a, e);
      const front = p.front ?? p.thick;
      let t =
        p.thick + (front - p.thick) * (1 - smooth(0, 0.6, Math.abs(a) / amax));
      if (fe) {
        // grows out of the skin: nothing at the top line, the bottom line and the ends
        const sa = j / C;
        const fade =
          smooth(0, fe, s) *
          smooth(0, fe, 1 - s) *
          smooth(0, fe, Math.min(sa, 1 - sa) * 2);
        const m = ellipse(a, e);
        t *= fade * smooth(1, 1.5, m);
        t *= 1 + 0.12 * (hash01(seed, j, 5) * 2 - 1);
        // the border rows and the mouth dip under the skin: the cut follows a smooth line
        t -=
          0.0015 * Math.max(1 - smooth(0, 0.3, fade), 1 - smooth(0.85, 1.1, m));
        outer.push(add(h.at, scl(h.normal, Math.max(-0.0025, t))));
        inner.push(add(h.at, scl(h.normal, -gap)));
        col.push(outer.length - 1);
        continue;
      } else {
        // thinner at the top line and the ends
        if (i === R) t *= 0.45;
        if (j === 0 || j === C) t *= 0.5;
        t *= 1 + 0.12 * (hash01(seed, i, j) * 2 - 1);
      }
      outer.push(add(h.at, scl(h.normal, Math.max(fe ? 0.0004 : 0.001, t))));
      inner.push(add(h.at, scl(h.normal, -gap)));
      col.push(outer.length - 1);
    }
    idx.push(col);
  }
  const tris: [number, number, number][] = [];
  const al: number[] = [];
  const stripOf: number[] = [];
  for (let j = 0; j < C; j++)
    for (let i = 0; i < R; i++) {
      const a = a0 + ((a1 - a0) * (j + 0.5)) / C;
      const s = (i + 0.5) / R;
      const e = line(bot, a) + (line(top, a) - line(bot, a)) * s;
      if (
        !fe &&
        p.mouth &&
        Math.abs(a) < p.mouth &&
        e > mouthE[0] &&
        e < mouthE[1]
      )
        continue;
      const A = idx[j][i],
        B = idx[j + 1][i],
        Cc = idx[j + 1][i + 1],
        D = idx[j][i + 1];
      if ((i + j) % 2) tris.push([A, B, Cc], [A, Cc, D]);
      else tris.push([A, B, D], [B, Cc, D]);
      al.push(1 - s, 1 - s);
      stripOf.push(j, j);
    }
  if (!tris.length)
    throw new Error(
      "beard patch: no cells left (the mouth hole covers it all); narrow `mouth` or widen the lines",
    );
  const sh = sheetShell(outer, inner, tris, al);
  const strip: number[] = [];
  tris.forEach((_, i) => strip.push(stripOf[i], stripOf[i]));
  while (strip.length < sh.triangles.length / 3) strip.push(0);
  return { ...sh, strip };
}

// ---------------------------------------------------------------- the builder

export interface BuildOptions {
  /** Body positions (a morphed person); default the base's own. */
  positions?: Float64Array;
  /** The mesh library (tests pass the loaded one). */
  lib?: MeshLib;
}

const BODY_ID = 0xfffff0;
/** Hair vertices this near the body stay put in the reduction, metres. */
const LOCK_NEAR = 0.004;

/**
 * Builds a hair or beard statement on a base body (either sex, any morph) by one call.
 * Same statement and body, same mesh.
 */
export async function buildHair(
  st: HairStatement,
  f: FixedMesh,
  opts: BuildOptions = {},
): Promise<Hair> {
  const t0 = performance.now();
  checkStatement(st);
  const P = opts.positions ?? f.positions;
  const fr = scalpFrame(f, st.hairline ?? {}, P);
  const seed = st.seed ?? 1;
  const facet = st.facet ?? 0.04;
  const cap = st.parts.find((p): p is CapPart => p.part === "cap");
  let jf: JawFrame | null = null;
  const pieces: { piece: Piece; part: number; kind: string }[] = [];
  const parts: Hair["parts"] = [];
  const tips: HairTip[] = [];
  // lofts stay separate pieces (not united, the body not cut out): each with its ring places
  const lofts: {
    piece: Piece;
    part: number;
    vertX: number[];
    root: V3;
    chained: boolean;
  }[] = [];
  expand(st.parts).forEach(({ part: p, side }, k) => {
    const pi = parts.length;
    const name = `${p.part}${side < 0 ? "_r" : ""}_${k}`;
    const add1 = (piece: Piece, kind: string, part = pi) =>
      pieces.push({ piece, part, kind });
    const sd = seed * 131 + k * 17;
    try {
      if (p.part === "cap") {
        parts.push({ name, kind: "cap", bones: 0 });
        add1(buildCap(fr, p, facet, sd), "cap");
      } else if (p.part === "lock" || p.part === "locks") {
        const list = p.part === "lock" ? [p] : locksOf(p, sd);
        for (const l of list) {
          const li = parts.length;
          const segs =
            l.segments ??
            Math.max(2, Math.min(6, Math.round(l.length / 0.05) + 1));
          const path =
            (l.bones ?? 0) > 0
              ? lockPath(fr, {
                  ...l,
                  segments: segs,
                  base:
                    capThickness(cap, l.at[0], l.at[1]) * 0.55 + l.thick * 0.15,
                }).pts
              : undefined;
          parts.push({
            name: `${name}_${li}`,
            kind: "lock",
            bones: l.bones ?? 0,
            ...(path ? { path } : {}),
          });
          const ps = lockPiece(fr, cap, l);
          ps.forEach((q, i) => add1(q, i === 0 ? "lock" : "tie", li));
        }
      } else if (p.part === "mass") {
        parts.push({ name, kind: "mass", bones: 0 });
        add1(massPiece(fr, p, sd), "mass");
      } else if (p.part === "curls") {
        parts.push({ name, kind: "curls", bones: 0 });
        for (const q of curlPieces(fr, cap, p, sd)) add1(q, "curl");
      } else if (p.part === "braid") {
        const path = lockPath(fr, {
          at: p.at,
          flow: p.flow,
          turn: p.turn,
          length: p.length,
          fall: p.fall ?? 0.9,
          hug: p.hug,
          segments: 6,
          base: 0.01,
        }).pts;
        parts.push({ name, kind: "braid", bones: p.bones ?? 0, path });
        const ps = braidPieces(fr, cap, p);
        ps.forEach((q, i) => add1(q, i === ps.tie ? "tie" : "braid"));
      } else if (p.part === "patch") {
        jf ??= jawFrame(f, P);
        parts.push({ name, kind: "patch", bones: 0 });
        add1(patchPiece(jf, p, Math.min(facet, 0.024), sd), "patch");
      } else if (p.part === "clump" || p.part === "clumps") {
        const list = p.part === "clump" ? [p] : clumpsOf(p, sd);
        const jaw = p.on === "jaw";
        if (jaw) jf ??= jawFrame(f, P);
        const ground = jaw
          ? jawGround(jf!, fr, (q) => {
              let t = 0;
              for (const pp of st.parts)
                if (pp.part === "patch")
                  t = Math.max(t, patchThickness(jf!, pp, q));
              return t;
            })
          : scalpGround(fr, (u, v) => capThickness(cap, u, v));
        list.forEach((c, ci) => {
          const li = parts.length;
          const { pieces: ps, guide } = clumpPieces(ground, c, sd + ci * 13, 0);
          const bones = c.bones ?? 0;
          parts.push({
            name: `${name}_${li}`,
            kind: jaw ? "beard_clump" : "clump",
            bones,
            ...(bones > 0 ? { path: guide.pts } : {}),
            guide,
          });
          ps.forEach((q) => add1(q, jaw ? "patch" : "clump", li));
          // the stated tips: each tube that ends in a point
          const nt = Math.max(1, Math.min(3, Math.round(c.tips ?? 1)));
          const free =
            nt === 1 ? c.length * 0.45 : c.length * (1 - (c.split ?? 0.62));
          (nt === 1 ? ps.slice(0, 1) : ps.slice(1)).forEach((q) =>
            tips.push({
              at: pt(q.positions, q.positions.length / 3 - 1),
              length: free,
            }),
          );
          if (c.tie !== undefined) {
            const w = clumpProfile(c, c.tie).w;
            add1(
              tieBand(guide.pts, guide.outs, c.tie, w * 0.85, c.thick),
              "tie",
              li,
            );
          }
        });
      } else if (p.part === "lofts") {
        const g = scalpGround(fr, (u, v) => capThickness(cap, u, v));
        const capAt = (q: V3) => {
          const [u, v] = fr.uvOf(q);
          return capThickness(cap, u, v);
        };
        loftsOf(p).forEach((c, ci) => {
          const li = parts.length;
          const r = loftPiece(g, c, capAt, sd + ci * 13);
          parts.push({
            name: `${name}_${li}`,
            kind: "loft",
            bones: c.chained ? c.bones : 0,
            ...(c.chained ? { joints: r.joints, radius: r.radius } : {}),
          });
          lofts.push({
            piece: r.piece,
            part: li,
            vertX: r.vertX,
            root: r.rings[1],
            chained: c.chained,
          });
          tips.push({
            at: r.rings[r.rings.length - 1],
            length: c.length * 0.45,
          });
        });
      } else if (p.part === "drape") {
        const jaw = p.on === "jaw";
        if (jaw) jf ??= jawFrame(f, P);
        const patchUnder = (q: V3) => {
          let t = 0;
          for (const pp of st.parts)
            if (pp.part === "patch")
              t = Math.max(t, patchThickness(jf!, pp, q));
          return t;
        };
        const capUnder = (q: V3) => {
          const [u, v] = fr.uvOf(q);
          return capThickness(cap, u, v);
        };
        const ground = jaw
          ? jawGround(jf!, fr, patchUnder)
          : scalpGround(fr, (u, v) => capThickness(cap, u, v));
        const resolve = (a: ClumpPart["at"]): [number, number] =>
          jaw ? [a[0], jf!.level(a[1])] : [a[0], a[1] as number];
        const r = drapePiece(
          ground,
          p,
          resolve,
          jaw ? patchUnder : capUnder,
          jaw ? Math.min(facet, 0.024) : facet,
          sd,
        );
        const mid = r.guides[Math.floor(r.guides.length / 2)];
        const bones = p.bones ?? 0;
        parts.push({
          name,
          kind: jaw ? "beard_drape" : "drape",
          bones,
          ...(bones > 0 ? { path: mid.pts } : {}),
          guide: mid,
        });
        for (const q of r.pieces) add1(q, jaw ? "patch" : "drape");
        tips.push(...r.tips);
      } else if (p.part === "plait") {
        const { pieces: ps, guide } = plaitPieces(
          scalpGround(fr, (u, v) => capThickness(cap, u, v)),
          p,
          sd,
        );
        const bones = p.bones ?? 0;
        parts.push({
          name,
          kind: "braid",
          bones,
          ...(bones > 0 ? { path: guide.pts } : {}),
          guide,
        });
        ps.forEach((q) => add1(q, "braid"));
        if ((p.tuft ?? 0.04) > 0) {
          const q = ps[ps.length - 1];
          tips.push({
            at: pt(q.positions, q.positions.length / 3 - 1),
            length: p.tuft ?? 0.04,
          });
        }
        add1(
          tieBand(guide.pts, guide.outs, 0.97, p.width * 0.3, p.width * 0.55),
          "tie",
        );
      }
    } catch (e) {
      throw new Error(
        `hair ${st.name}: part ${k} (${p.part}${"at" in p ? ` at [${(p as LockPart).at.join(", ")}]` : ""}) failed: ${(e as Error).message}`,
      );
    }
  });
  if (!pieces.length)
    throw new Error(`hair ${st.name}: no parts; add { part: "cap" } or a lock`);
  // records: one per piece triangle (a facet keeps its tone when the union splits it)
  const records: HairRecord[] = [];
  const lib = opts.lib ?? (await loadMesh());
  const solids: SolidRef[] = [];
  pieces.forEach(({ piece, part, kind }, pi) => {
    const ids: number[] = [];
    for (let t = 0; t < piece.triangles.length / 3; t++) {
      ids.push(records.length);
      records.push({
        part,
        along: piece.along[t],
        // a strip keeps one tone from root to tip (planes along the flow)
        facet: piece.strip
          ? 1_000_000 + pi * 97 + piece.strip[t]
          : records.length,
        kind,
      });
    }
    try {
      solids.push(lib.solid(piece.positions, piece.triangles, ids));
    } catch (e) {
      throw new Error(
        `hair ${st.name}: piece ${pi} (${kind} of ${parts[part]?.name}) is not a closed solid (${(e as Error).message}); make it thicker or shorter`,
      );
    }
  });
  const union = solids.length === 1 ? solids[0] : lib.batch("union", solids);
  const body = lib.solid(
    P,
    f.triangles,
    new Uint32Array(f.triangles.length / 3).fill(BODY_ID),
  );
  let hair = lib.boolean(union, body, "difference");
  // drop crumbs the cut leaves (pieces under 0.05 cm3)
  const comps = lib.decompose(hair);
  const kept = comps.filter((c) => lib.volume(c) > 5e-8);
  const crumbs = comps.length - kept.length;
  if (crumbs && kept.length)
    hair = kept.length === 1 ? kept[0] : lib.batch("union", kept);
  let d = lib.data(hair);
  const budget = st.budget ?? [150, 900];
  const cutTris = d.triangles.length / 3;
  let reduced = "";
  const loftTris = lofts.reduce((s, l) => s + l.piece.triangles.length / 3, 0);
  if (cutTris + loftTris > budget[1]) {
    const r = reduceToBudget(
      lib,
      d,
      Math.max(100, Math.round(budget[1] * 0.97 - loftTris)),
      body,
      fr,
    );
    if (r) {
      d = r.data;
      hair = r.solid;
      reduced = `; reduced from ${cutTris} (planes kept within ${r.error} mm, the scalp side fixed)`;
    } else
      reduced = `; ${cutTris} triangles could not be reduced to the budget without a fold or an opening (fewer locks, fewer sides or segments, or a larger facet)`;
  }
  const ntCut = d.triangles.length / 3;
  // a face cut against the body (the scalp side) takes the root record
  const rootRec = records.length;
  records.push({ part: 0, along: 0, facet: rootRec, kind: "root" });
  const recordCut = new Uint32Array(ntCut);
  for (let t = 0; t < ntCut; t++)
    recordCut[t] = d.faceID[t] < rootRec ? d.faceID[t] : rootRec;
  // the lofts: appended as their own closed pieces (one tone each, a ramp root to tip)
  let crossCount = crossings(d.positions, d.triangles).count;
  let positions = d.positions;
  let triangles = d.triangles;
  let record = recordCut;
  let loftX: Float32Array | undefined;
  let loftInside = 0;
  let loftVol = 0;
  let loftsClosed = true;
  if (lofts.length) {
    const nv0 = d.positions.length / 3;
    const addV = lofts.reduce((s, l) => s + l.piece.positions.length / 3, 0);
    positions = new Float64Array((nv0 + addV) * 3);
    positions.set(d.positions);
    triangles = new Uint32Array((ntCut + loftTris) * 3);
    triangles.set(d.triangles);
    record = new Uint32Array(ntCut + loftTris);
    record.set(recordCut);
    loftX = new Float32Array(nv0 + addV).fill(NaN);
    let vo = nv0,
      to = ntCut;
    lofts.forEach((l, li) => {
      const q = l.piece;
      positions.set(q.positions, vo * 3);
      for (let t = 0; t < q.triangles.length; t++)
        triangles[to * 3 + t] = q.triangles[t] + vo;
      l.vertX.forEach((x, i) => (loftX![vo + i] = x));
      for (let t = 0; t < q.triangles.length / 3; t++) {
        record[to + t] = records.length;
        records.push({
          part: l.part,
          along: q.along[t],
          facet: 2_000_000 + li,
          kind: "loft",
        });
      }
      crossCount += crossings(
        Float64Array.from(q.positions),
        Uint32Array.from(q.triangles),
      ).count;
      try {
        const s = lib.solid(
          q.positions,
          q.triangles,
          new Uint32Array(q.triangles.length / 3),
        );
        if (lib.status(s) !== "NoError") loftsClosed = false;
        loftVol += lib.volume(s);
        loftInside += lib.volume(lib.boolean(s, body, "intersection"));
      } catch {
        loftsClosed = false;
      }
      vo += q.positions.length / 3;
      to += q.triangles.length / 3;
    });
    // a loft without a chain follows the two nearest chained lofts (by root), nearer more
    const chained = lofts.filter((l) => l.chained);
    for (const l of lofts) {
      if (l.chained || !chained.length) continue;
      const near = chained
        .map((o) => ({ part: o.part, d: dist(o.root, l.root) }))
        .sort((x, y) => x.d - y.d)
        .slice(0, 2);
      const w = near.map((x) => 1 / Math.max(0.005, x.d));
      const sw = w.reduce((s, x) => s + x, 0);
      parts[l.part].follow = near.map((x, i) => [x.part, w[i] / sw]);
    }
  }
  const nt = triangles.length / 3;
  const spec = st.colour ?? {};
  const colour = paintFacets(spec, records, record);
  // facts
  const vol = lib.volume(hair) + loftVol;
  const gap = lib.minGap(hair, body, 0.02);
  const inside =
    lib.volume(lib.boolean(hair, body, "intersection")) + loftInside;
  const ears = coversEars(fr, positions, triangles);
  const eyes = coversEyes(fr, positions, triangles);
  const longTips = tips.filter((t) => t.length >= TIP_MIN);
  const edge = hairEdges(
    positions,
    triangles,
    Uint8Array.from(record, (r) => (records[r].kind === "root" ? 1 : 0)),
    longTips.map((t) => t.at),
  );
  const facts: HairFacts = {
    triangles: nt,
    vertices: positions.length / 3,
    closed: lib.status(hair) === "NoError" && loftsClosed,
    genus: lib.genus(hair),
    pieces: (kept.length || comps.length) + lofts.length,
    volume_cm3: Math.round(vol * 1e7) / 10,
    gap_mm: Math.round(gap * 10000) / 10,
    inside_cm3: Math.max(0, Math.round(inside * 1e8) / 100),
    ears,
    eyes,
    budget,
    inBudget: nt >= budget[0] && nt <= budget[1],
    tips: longTips.length,
    spikes: edge.spikes.length,
    plane_mm: Math.round(edge.plane * 10000) / 10,
    crossings: crossCount,
  };
  const ms = Math.round(performance.now() - t0);
  const kindCount = (k: string) => parts.filter((p) => p.kind === k).length;
  const reply = [
    `${st.kind ?? "hair"} ${st.name}: ${nt} triangles (budget ${budget[0]} to ${budget[1]}${facts.inBudget ? "" : ": OUTSIDE"}), ${facts.closed ? "closed" : "NOT closed"}, ${facts.pieces} piece(s), ${facts.volume_cm3} cm3; ${ms} ms.`,
    `parts: ${[
      "cap",
      "clump",
      "lock",
      "mass",
      "curls",
      "braid",
      "patch",
      "beard_clump",
      "drape",
      "beard_drape",
      "loft",
    ]
      .filter(kindCount)
      .map((k) => `${kindCount(k)} ${k}`)
      .join(
        ", ",
      )}; body cut out (inside ${facts.inside_cm3} cm3), ears ${ears}, eyes ${eyes}${reduced}${crumbs ? `; ${crumbs} crumb(s) under 0.05 cm3 dropped` : ""}.`,
    `edges: ${facts.crossings ? `${facts.crossings} SELF-CROSSING(S) in a piece; ` : ""}${facts.tips} clump tip(s)${st.tips !== undefined ? ` (stated at most ${st.tips})` : ""}, ${facts.spikes} spike(s) (sharp tips under ${TIP_MIN * 1000} mm), planes ${facts.plane_mm} mm.`,
    frameLine(fr),
    ...(facts.inBudget
      ? []
      : [
          `next: ${nt > budget[1] ? "fewer or shorter locks, fewer segments, a larger facet" : "more locks or a cap"} to reach the budget.`,
        ]),
  ].join("\n");
  return {
    name: st.name,
    kind: st.kind ?? "hair",
    positions,
    triangles,
    record,
    ...(loftX ? { loftX } : {}),
    records,
    parts,
    tips: longTips,
    colour,
    roughness: spec.roughness ?? 0.55,
    statement: st,
    frame: fr,
    facts,
    reply,
    ms,
  };
}

/**
 * Quadric reduction of the united hair to the budget: the faces cut against the body (the scalp
 * side) never move, so the fit stays exact; the slivers the union left along its seams go first.
 * Each new triangle takes the record of the old one nearest it (same facing). Kept only when the
 * result is a closed solid without self-crossings and nothing went into the body; else null.
 */
function reduceToBudget(
  lib: MeshLib,
  d: MeshData,
  target: number,
  body: SolidRef,
  fr: ScalpFrame,
): { data: MeshData; solid: SolidRef; error: number } | null {
  const nv = d.positions.length / 3;
  const nt0 = d.triangles.length / 3;
  const lock = new Uint8Array(nv);
  for (let t = 0; t < nt0; t++)
    if (d.faceID[t] === BODY_ID)
      for (let k = 0; k < 3; k++) lock[d.triangles[t * 3 + k]] = 1;
  // vertices lying on the body (a lock on the shoulder) stay too, so nothing is pulled into it
  for (let v = 0; v < nv; v++)
    if (!lock[v] && fr.closest(pt(d.positions, v)).d < LOCK_NEAR) lock[v] = 1;
  const cen = (P: ArrayLike<number>, T: ArrayLike<number>, t: number): V3 => [
    (P[T[t * 3] * 3] + P[T[t * 3 + 1] * 3] + P[T[t * 3 + 2] * 3]) / 3,
    (P[T[t * 3] * 3 + 1] + P[T[t * 3 + 1] * 3 + 1] + P[T[t * 3 + 2] * 3 + 1]) /
      3,
    (P[T[t * 3] * 3 + 2] + P[T[t * 3 + 1] * 3 + 2] + P[T[t * 3 + 2] * 3 + 2]) /
      3,
  ];
  const nrmOf = (P: ArrayLike<number>, T: ArrayLike<number>, t: number): V3 => {
    const a: V3 = [P[T[t * 3] * 3], P[T[t * 3] * 3 + 1], P[T[t * 3] * 3 + 2]];
    const b: V3 = [
      P[T[t * 3 + 1] * 3],
      P[T[t * 3 + 1] * 3 + 1],
      P[T[t * 3 + 1] * 3 + 2],
    ];
    const c: V3 = [
      P[T[t * 3 + 2] * 3],
      P[T[t * 3 + 2] * 3 + 1],
      P[T[t * 3 + 2] * 3 + 2],
    ];
    return norm(cross(sub(b, a), sub(c, a)));
  };
  const oldC = Array.from({ length: nt0 }, (_, t) =>
    cen(d.positions, d.triangles, t),
  );
  const oldN = Array.from({ length: nt0 }, (_, t) =>
    nrmOf(d.positions, d.triangles, t),
  );
  // the least error that reaches the budget; a fold or an open result tries a lower count, then
  // a larger error
  const tries: [number, number][] = [];
  for (const err of [
    0.003, 0.006, 0.007, 0.008, 0.009, 0.01, 0.015, 0.02, 0.03,
  ])
    for (const share of [1, 0.9, 0.8, 0.7]) tries.push([err, share]);
  for (const [err, share] of tries) {
    // a reduction that crosses itself is tried again with the region round each crossing
    // held (its vertices stay), up to six times
    const held = Uint8Array.from(lock);
    let P = new Float64Array(0);
    let tris = new Uint32Array(0);
    let nt = 0;
    let ok = false;
    for (let pass = 0; pass < 6; pass++) {
      const r = lib.simplifyLocked(
        d.positions,
        d.triangles,
        Math.round(target * share),
        err,
        held,
        {},
      );
      nt = r.triangles.length / 3;
      if (nt > target * 1.03) break;
      const map = new Int32Array(nv).fill(-1);
      const pos: number[] = [];
      tris = new Uint32Array(r.triangles.length);
      r.triangles.forEach((v, i) => {
        if (map[v] < 0) {
          map[v] = pos.length / 3;
          pos.push(
            d.positions[v * 3],
            d.positions[v * 3 + 1],
            d.positions[v * 3 + 2],
          );
        }
        tris[i] = map[v];
      });
      P = Float64Array.from(pos);
      const cr = crossings(P, tris);
      if (cr.count === 0) {
        ok = true;
        break;
      }
      const spots = [...cr.triangles].map((t) => cen(P, tris, t));
      for (let v = 0; v < nv; v++) {
        if (held[v]) continue;
        const q = pt(d.positions, v);
        for (const s0 of spots)
          if (dist(q, s0) < 0.012) {
            held[v] = 1;
            break;
          }
      }
    }
    if (!ok) continue;
    const ids = new Uint32Array(nt);
    for (let t = 0; t < nt; t++) {
      const c = cen(P, tris, t),
        n = nrmOf(P, tris, t);
      let best = 0,
        bd = Infinity;
      for (let o = 0; o < nt0; o++) {
        const dd =
          (oldC[o][0] - c[0]) ** 2 +
          (oldC[o][1] - c[1]) ** 2 +
          (oldC[o][2] - c[2]) ** 2;
        const pen = dot(oldN[o], n) > 0.6 ? 0 : 1;
        if (dd + pen < bd) ((bd = dd + pen), (best = o));
      }
      ids[t] = d.faceID[best];
    }
    let solid: SolidRef;
    try {
      solid = lib.solid(P, tris, ids);
    } catch {
      continue;
    }
    // nothing may sink into the body (the outer side moved)
    if (lib.volume(lib.boolean(solid, body, "intersection")) > 1e-9) continue;
    return {
      data: {
        positions: P,
        triangles: tris,
        faceID: ids,
        originalID: new Int32Array(nt),
      },
      solid,
      error: Math.round(err * 300 * 10) / 10,
    };
  }
  return null;
}

/** Rays straight out from each ear (left and right) that hit the hair: "covered". */
function coversEars(
  fr: ScalpFrame,
  P: Float64Array,
  T: Uint32Array,
): "clear" | "covered" {
  const e = fr.marks.earTop;
  for (const s of [1, -1]) {
    const o: V3 = [e[0] * s, e[1] - 0.025, e[2]];
    if (hitsAny(P, T, o, [s, 0, 0], 0.08)) return "covered";
  }
  return "clear";
}
function coversEyes(
  fr: ScalpFrame,
  P: Float64Array,
  T: Uint32Array,
): "clear" | "covered" {
  const e = fr.marks.eye;
  for (const s of [1, -1]) {
    const o: V3 = [e[0] * s, e[1], e[2] - 0.004];
    if (hitsAny(P, T, o, [0, 0, 1], 0.1)) return "covered";
  }
  return "clear";
}
function hitsAny(
  P: Float64Array,
  T: Uint32Array,
  o: V3,
  d: V3,
  max: number,
): boolean {
  for (let t = 0; t < T.length; t += 3) {
    const a: V3 = [P[T[t] * 3], P[T[t] * 3 + 1], P[T[t] * 3 + 2]];
    const b: V3 = [P[T[t + 1] * 3], P[T[t + 1] * 3 + 1], P[T[t + 1] * 3 + 2]];
    const c: V3 = [P[T[t + 2] * 3], P[T[t + 2] * 3 + 1], P[T[t + 2] * 3 + 2]];
    const e1 = sub(b, a),
      e2 = sub(c, a);
    const p = cross(d, e2);
    const det = dot(e1, p);
    if (Math.abs(det) < 1e-14) continue;
    const s = sub(o, a);
    const u = dot(s, p) / det;
    if (u < 0 || u > 1) continue;
    const q = cross(s, e1);
    const v = dot(d, q) / det;
    if (v < 0 || u + v > 1) continue;
    const tt = dot(e2, q) / det;
    if (tt > 0 && tt < max) return true;
  }
  return false;
}

export { signedVolume };
