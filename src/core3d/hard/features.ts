// Features on any face of an exact part, along that face's normal: pocket, step, slot,
// through-opening, boss, recessed panel, raised plate with a gap, framed opening. One recipe
// step per feature (plain JSON, metres). The feature is positioned on its host face by the
// placement relations (`centred_on`, `inset_from`, `gap_to`, `along`, `aligned_to`), follows
// the face's normal at its centre (flat, raked or curved faces alike), is checked before it is
// cut, mirrored across X = 0 by default when it is off that plane, and names its own faces:
//   <id>:floor, <id>:wall.<n> (cut walls), <id>:top (raised top), <id>:rim (a frame's top),
//   <id>:rim.out.<n> / rim.in.<n> (a frame's outer and inner slopes), <id>:panel.<n> (a
//   recessed panel's sides), <id>:plate.<n> (a raised plate's sides);
// a mirrored pair ends each role with .left (on +X) or .right (on -X).

import type { Cad } from "../backends/cad.ts";
import type { EvalArgs, EvalOutput } from "../doc/rebuild.ts";
import { KernelError } from "../kernel/exact/errors.ts";
import { Part } from "../kernel/exact/part.ts";
import { PLANES, resolveSection } from "../kernel/exact/section.ts";
import { offsetPrims } from "../kernel/exact/loop-clean.ts";
import type { LoopSpec, Prim, V2 } from "../kernel/exact/section.ts";
import type { RegionMesh } from "../kernel/mesh/types.ts";
import {
  Geometry,
  add,
  cross,
  describeDirection,
  dot,
  fmtM,
  fmtP,
  nearestNames,
  partMesh,
  place,
  scale,
  sub,
  unit,
} from "../place/index.ts";
import type { FaceInfo, Relation, Vec3 } from "../place/index.ts";
import {
  bounds2,
  insetOutline,
  edgeDistance,
  insidePoly,
  largestShrink,
  outlinePoints,
  outlinePrims,
  primsToLoop,
  transformPrims,
} from "./features-outline.ts";
import type { OutlineSpec } from "./features-outline.ts";
import { facesByWay } from "./face-words.ts";
import { roundFrame } from "./round-features.ts";
import { checking, notePrint } from "./check-mode.ts";
import { facesLine } from "./face-names.ts";
import { turnedAxis } from "./turned.ts";
import type { RoundFrame } from "./round-features.ts";

export type { OutlineSpec };

export const FEATURE_KINDS = [
  "pocket",
  "step",
  "slot",
  "opening",
  "boss",
  "panel",
  "plate",
  "framed",
] as const;
export type FeatureKind = (typeof FEATURE_KINDS)[number];

/** The params of one feature step. Metres and degrees. */
export interface FeatureSpec {
  /** Host face, by name (`body:side.3`, or an earlier feature's `p1:floor`). */
  face: string;
  outline?: OutlineSpec;
  /** Into the face: metres, "through", or up to another face. */
  depth?: number | "through" | { up_to: string };
  /** Out of the face (boss, plate). */
  height?: number;
  /** Wall slope from the normal, degrees: a pocket narrows going in, a boss going out. */
  slope?: number;
  /** Corner radius for rect, polygon and drawn loops (straight corners). */
  corner?: number;
  /** Position on the face by placement relations; default centred on the face. */
  at?: Relation[];
  /** Turn on the face, degrees, anticlockwise seen from outside. */
  turn?: number;
  /** "x" (default): mirrored across X = 0 when off it; "none": no twin. */
  symmetry?: "x" | "none";
  one_side?: boolean;
  /** On a curved face: "flat" floor (default) or "follow" (constant depth under the face). */
  floor?: "flat" | "follow";
  /** Plate: gap round it; panel: gap between panel and walls. */
  gap?: number;
  /** Plate: groove depth (default the gap). */
  groove?: number;
  /** Panel: how far the panel's top sits under the face (default half the depth). */
  inset?: number;
  /** Framed opening: the frame. */
  rim?: {
    width: number;
    height: number;
    /** How far the inner slope runs under the face (default 0). */
    depth?: number;
    slope_out?: number;
    slope_in?: number;
    /** "near" (default): on the face it stands on; "both": a frame at each end of a through opening. */
    faces?: "near" | "both";
  };
  /** Step: the host face's edge it runs along, and its width in from that edge. */
  edge?: string;
  width?: number;
  /** Skip the overlap check. */
  allow_overlap?: boolean;
  /** The outline is a band round an opening (its centre lies in the opening); set by a ref with ring: true. */
  ring?: boolean;
  /**
   * An outline that may run past the face's border: a cut (pocket, slot, opening) cuts
   * through the edge there; a boss is clipped to the face there.
   */
  off_face?: boolean;
  /** Openings inside the outline a raised band keeps out of (a ring ref gives its opening). */
  holes?: OutlineSpec[];
  /**
   * An outline that misses its face by a small move (a bevel edge under it) is moved onto the
   * face: true (up to 3 mm) or the most metres to move; the reply says how far.
   */
  fit?: boolean | number | { max_mm: number };
  /** Boss: a section across its top edges (a bead): round or chamfer, metres. */
  across?: { round?: number; chamfer?: number };
}

/** Kinds whose outline may run past the face (off_face: true). */
const OFF_FACE_KINDS: readonly string[] = ["pocket", "slot", "opening", "boss"];

export class FeatureError extends KernelError {}

const FRONT = {
  origin: [0, 0, 0] as Vec3,
  xDir: [1, 0, 0] as Vec3,
  normal: [0, 0, 1] as Vec3,
};
const EPS = 1e-4; // metres a tool starts outside or inside the face
const TOL = 1e-5;
const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;
const M = (v: Vec3): Vec3 => [-v[0], v[1], v[2]];
const r5 = (v: number) => Number(v.toFixed(5));
/** Metres with enough digits that a small number never prints as 0.000. */
const fmtSmall = (v: number): string =>
  v >= 0.001 ? fmtM(v) : String(Number(v.toPrecision(2)));

/** A small length in millimetres with two significant digits at least ("0.64 mm"). */
export const fmtMm = (v: number): string => {
  const mm = Math.abs(v) * 1000;
  return `${mm >= 10 ? mm.toFixed(1) : mm >= 1 ? mm.toFixed(2) : String(Number(mm.toPrecision(2)))} mm`;
};
/** A point in metres with enough digits (3 to 6) that it prints apart from `other`. */
export function fmtPApart(p: Vec3, other: Vec3): string {
  for (let d = 3; d <= 6; d++) {
    const f = (q: Vec3) =>
      q
        .map((x) => (Math.abs(x) < 0.5 * 10 ** -d ? 0 : x).toFixed(d))
        .join(", ");
    if (f(p) !== f(other) || d === 6) return `(${f(p)})`;
  }
  return fmtP(p);
}

/** Points a refusal names (body coordinates): a traced ref turns them into picture pixels. */
export interface RefusalPoint {
  label: string;
  at: Vec3;
}

function fail(
  code: KernelError["code"],
  cause: string,
  where: string,
  retry: string,
  points: RefusalPoint[] = [],
  move?: RefusalMove,
): never {
  const e = new FeatureError(code, cause, where, retry);
  if (points.length)
    (e as FeatureError & { points?: RefusalPoint[] }).points = points;
  if (move) (e as FeatureError & { move?: RefusalMove }).move = move;
  throw e;
}

/**
 * The move a refusal advises, centre before and after (body coordinates): a statement placed
 * by picture points gets the same move in that picture's pixels.
 */
export interface RefusalMove {
  from: Vec3;
  to: Vec3;
}

/** A move in a site's own axes (u along the outline's first axis, v across), metres. */
const inAxes = (x: Vec3, y: Vec3, mv: Vec3): string => {
  const f = (v: number) => `${v >= 0 ? "+" : ""}${Number(v.toFixed(5))}`;
  return `[${f(dot(mv, x))}, ${f(dot(mv, y))}] m in the outline's own axes (u, v)`;
};

// ---------- the mesh the checks read ----------

interface Hit {
  t: number;
  tri: number;
  region: number;
}

class Hull {
  readonly m: RegionMesh;
  readonly diag: number;
  constructor(m: RegionMesh) {
    this.m = m;
    const p = m.positions;
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < p.length; i++) {
      lo[i % 3] = Math.min(lo[i % 3]!, p[i]!);
      hi[i % 3] = Math.max(hi[i % 3]!, p[i]!);
    }
    this.diag = Math.hypot(hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!);
  }
  pt(v: number): Vec3 {
    const p = this.m.positions;
    return [p[v * 3]!, p[v * 3 + 1]!, p[v * 3 + 2]!];
  }
  tri(t: number): [Vec3, Vec3, Vec3] {
    const T = this.m.triangles;
    return [this.pt(T[t * 3]!), this.pt(T[t * 3 + 1]!), this.pt(T[t * 3 + 2]!)];
  }
  /** Regions carrying this name, or its pieces `#k`. */
  regionsOf(name: string): Set<number> {
    const out = new Set<number>();
    this.m.regions.forEach((r, i) => {
      if (r.name === name || r.name.replace(/#\d+$/, "") === name) out.add(i);
    });
    return out;
  }
  /** Every crossing of the ray o + t d (t > 0), nearest first. */
  ray(o: Vec3, d: Vec3, only: Set<number> | null): Hit[] {
    const hits: Hit[] = [];
    const T = this.m.triangles.length / 3;
    const E = this.edges();
    const [dx, dy, dz] = d;
    for (let t = 0; t < T; t++) {
      const reg = this.m.region[t]!;
      if (only && !only.has(reg)) continue;
      const i = t * 9;
      const ax = E[i]!,
        ay = E[i + 1]!,
        az = E[i + 2]!;
      const e1x = E[i + 3]!,
        e1y = E[i + 4]!,
        e1z = E[i + 5]!;
      const e2x = E[i + 6]!,
        e2y = E[i + 7]!,
        e2z = E[i + 8]!;
      const px = dy * e2z - dz * e2y;
      const py = dz * e2x - dx * e2z;
      const pz = dx * e2y - dy * e2x;
      const det = e1x * px + e1y * py + e1z * pz;
      if (Math.abs(det) < 1e-18) continue;
      const sx = o[0] - ax,
        sy = o[1] - ay,
        sz = o[2] - az;
      const u = (sx * px + sy * py + sz * pz) / det;
      if (u < -1e-9 || u > 1 + 1e-9) continue;
      const qx = sy * e1z - sz * e1y;
      const qy = sz * e1x - sx * e1z;
      const qz = sx * e1y - sy * e1x;
      const v = (dx * qx + dy * qy + dz * qz) / det;
      if (v < -1e-9 || u + v > 1 + 1e-9) continue;
      const k = (e2x * qx + e2y * qy + e2z * qz) / det;
      if (k > 1e-9) hits.push({ t: k, tri: t, region: reg });
    }
    return hits.sort((x, y) => x.t - y.t);
  }
  private edgeCache: Float64Array | null = null;
  /** Per triangle: corner a, then b - a, then c - a. */
  private edges(): Float64Array {
    if (this.edgeCache) return this.edgeCache;
    const T = this.m.triangles.length / 3;
    const E = new Float64Array(T * 9);
    for (let t = 0; t < T; t++) {
      const [a, b, c] = this.tri(t);
      E.set([...a, ...sub(b, a), ...sub(c, a)], t * 9);
    }
    this.edgeCache = E;
    return E;
  }
  normal(t: number): Vec3 {
    const [a, b, c] = this.tri(t);
    return unit(cross(sub(b, a), sub(c, a)));
  }
  /** Area-weighted normal of the region's triangles within `r` of `p`. */
  normalNear(p: Vec3, only: Set<number>, r: number, fallback: Vec3): Vec3 {
    let n: Vec3 = [0, 0, 0];
    const T = this.m.triangles.length / 3;
    for (let t = 0; t < T; t++) {
      if (!only.has(this.m.region[t]!)) continue;
      const [a, b, c] = this.tri(t);
      const ctr = scale(add(add(a, b), c), 1 / 3);
      if (Math.hypot(...sub(ctr, p)) > r) continue;
      n = add(n, cross(sub(b, a), sub(c, a)));
    }
    return Math.hypot(...n) > 0 ? unit(n) : fallback;
  }
}

// ---------- one placed copy of a feature ----------

interface Site {
  /** Origin on the face, normal out of the solid, across (outline u), up (outline v). */
  o: Vec3;
  n: Vec3;
  x: Vec3;
  y: Vec3;
  /** Outline in this site's u, v (mirrored on a twin). */
  prims: Prim[];
  /** Openings a raised band keeps out of, in the same u, v. */
  holes?: Prim[][];
  sfx: string;
  twin: boolean;
  /** Highest and lowest face point under the outline along n (metres from o). */
  lift: number;
  sink: number;
  /** Solid under the outline to the far side (smallest), and largest. */
  thick: number;
  thickMax: number;
  /** Smallest distance from the face itself to the far side. */
  under: number;
  /** Per sample: face height over the origin's plane and distance to the far side. */
  col: { h: number; far: number }[];
  /** The far frame of a through opening framed on both faces. */
  far?: boolean;
  /** A raised feature past the face (off_face): the face it is clipped to. */
  clip?: string;
  /** A cut over pieces of one side at different heights: each piece and its height over o. */
  pieces?: { name: string; h: number }[];
}

const world = (s: { o: Vec3; x: Vec3; y: Vec3 }, q: V2): Vec3 =>
  add(add(s.o, scale(s.x, q[0])), scale(s.y, q[1]));

function loopOf(prims: Prim[], offset: number, flipV: boolean): LoopSpec {
  const t = transformPrims(prims, 0, false, flipV);
  if (!offset) return primsToLoop(t);
  // straight outlines keep the library's offset (round corners outward, as before). Outlines
  // with arcs (traced loops) use our own exact offset: the library's leaves near-tangent arcs
  // as slivers or refuses an arc that shrinks past nothing; ours drops that arc and joins
  // round. The library's when ours refuses, so its refusal names the place.
  const lib = { ...primsToLoop(t), offset };
  const loop = primsToLoop(t);
  const arcs = loop.segments.some((s) => "through" in s);
  if (!arcs) return lib;
  try {
    return primsToLoop(offsetPrims(t, offset, "round"));
  } catch {
    return lib;
  }
}

/** A tool solid on a site: `dir` in (cut, from `start` above the face) or out (boss, from `start` below). */
function tool(
  cad: Cad,
  id: string,
  s: Site,
  a: {
    inward: boolean;
    start: number;
    length: number;
    offset?: number;
    slope?: number;
    roles: (role: string) => string;
  },
): Part {
  const slope = a.slope ?? 0;
  const t = Math.tan(rad(slope));
  const n = a.inward ? scale(s.n, -1) : s.n;
  const origin = a.inward
    ? add(s.o, scale(s.n, a.start))
    : add(s.o, scale(s.n, -a.start));
  const loop = loopOf(
    s.prims,
    (a.offset ?? 0) + (slope ? a.start * t : 0),
    a.inward,
  );
  const part = Part.extrude(cad, {
    id,
    section: { ...loop, frame: { origin, normal: n, xDir: s.x } },
    distance: a.length,
    ...(slope ? { draft: slope } : {}),
  });
  part.rename((f) => (f.op === id ? a.roles(f.role) + s.sfx : null), {
    merge: true,
  });
  return part;
}

const sideTo =
  (prefix: string, capEnd: string, capStart: string) => (role: string) =>
    role.startsWith("side.")
      ? `${prefix}.${role.slice(5)}`
      : role === "cap.end"
        ? capEnd
        : role === "cap.start"
          ? capStart
          : role;

/** A point well inside the outline: its centre when inside, else the inside point farthest from its border. */
function insidePoint(prims: Prim[]): V2 {
  const poly = outlinePoints(prims);
  if (insidePoly(poly, [0, 0]) && edgeDistance(poly, [0, 0]) > TOL)
    return [0, 0];
  const b = bounds2(poly);
  let best: V2 = [0, 0];
  let bestD = -1;
  for (let i = 1; i < 24; i++)
    for (let j = 1; j < 24; j++) {
      const q: V2 = [
        b.min[0] + (b.size[0] * i) / 24,
        b.min[1] + (b.size[1] * j) / 24,
      ];
      if (!insidePoly(poly, q)) continue;
      const d = edgeDistance(poly, q);
      if (d > bestD) {
        bestD = d;
        best = q;
      }
    }
  return best;
}

/**
 * After a through cut: a ray through each opening, from over its near frame to past the far
 * side and whatever stands on it, meets nothing of the part. A skin left across an opening is
 * refused with its place and thickness (never "built" alone).
 */
function openCheck(
  cad: Cad,
  body: Part,
  label: string,
  ready: Site[],
  rise: number,
  across: boolean,
): void {
  const mesh = partMesh(cad, body);
  const hasFar = ready.some((r) => r.far);
  for (const s of across ? ready.slice(0, 1) : ready.filter((r) => !r.far)) {
    const P = world(s, insidePoint(s.prims));
    const n = across ? acrossSite(s).n : s.n;
    const lifts = Math.max(...ready.map((r) => r.lift));
    const over = s.lift + rise + 0.001;
    // to the far side (across: the twin's face and its frame; framed on both faces: the far
    // frame), not to material beyond it
    const far = across
      ? 2 * Math.abs(P[0]) + rise + lifts
      : s.thickMax + (hasFar ? rise + lifts : 0);
    const left = throughLeft(
      mesh,
      add(P, scale(n, over)),
      scale(n, -1),
      over + far + 2e-4,
    );
    if (!left) continue;
    const past = left.t - over - far + (across || hasFar ? rise + lifts : 0);
    fail(
      "boolean.failed",
      `${label}: the opening is not open: a ray through it meets the part at ${fmtP(left.at)} m, on face "${left.face}"${left.thick > 0 ? `, ${fmtMm(left.thick)} of material across it` : ""}${past > -1e-4 ? ` (${fmtMm(Math.max(0, past))} past the far side)` : ""}${s.twin ? " (twin)" : ""}.`,
      `opening's centre ${fmtP(P)} m, cut along ${describeDirection(scale(n, -1))}`,
      `cut it from the other side: an opening of the same outline on the face that holds "${left.face}"; or give symmetry: "none"`,
      [{ label: "the material across the opening", at: left.at }],
    );
  }
}

/**
 * The first material a ray meets within `len` metres (the mesh of a part): where, on which
 * face, and how thick it is along the ray (0 when the ray ends inside it). Null when it meets
 * nothing: the check a through feature's opening passes.
 */
export function throughLeft(
  mesh: RegionMesh,
  from: Vec3,
  dir: Vec3,
  len: number,
): { at: Vec3; t: number; face: string; thick: number } | null {
  const hits = new Hull(mesh).ray(from, dir, null).filter((h) => h.t <= len);
  if (!hits.length) return null;
  const h = hits[0]!;
  return {
    at: add(from, scale(dir, h.t)),
    t: h.t,
    face: mesh.regions[h.region]!.name,
    thick: hits[1] ? hits[1].t - h.t : 0,
  };
}

/** A site turned so its normal is square to the plane X = 0: a bore through both twins stays symmetric. */
function acrossSite(s: Site): Site {
  const n: Vec3 = [Math.sign(s.n[0]) || 1, 0, 0];
  const x = unit(sub(s.x, scale(n, dot(s.x, n))));
  return { ...s, n, x, y: cross(n, x), sfx: "" };
}

export { faceOrPiece, hostPiece } from "./face-piece.ts";
import { hostPiece, zoneFamily } from "./face-piece.ts";

const isWorld = (v: unknown): v is { world: Vec3 } =>
  !!v &&
  typeof v === "object" &&
  !Array.isArray(v) &&
  Array.isArray((v as { world?: unknown }).world);
function hasWorld(v: unknown): boolean {
  if (isWorld(v)) return true;
  if (Array.isArray(v)) return v.some(hasWorld);
  if (v && typeof v === "object") return Object.values(v).some(hasWorld);
  return false;
}
function collectWorld(v: unknown, out: Vec3[]): void {
  if (isWorld(v)) out.push(v.world);
  else if (Array.isArray(v)) for (const x of v) collectWorld(x, out);
  else if (v && typeof v === "object")
    for (const x of Object.values(v)) collectWorld(x, out);
}
function mapWorld(v: unknown, f: (p: Vec3) => V2): unknown {
  if (isWorld(v)) return f(v.world);
  if (Array.isArray(v)) return v.map((x) => mapWorld(x, f));
  if (v && typeof v === "object")
    return Object.fromEntries(
      Object.entries(v).map(([k, x]) => [k, mapWorld(x, f)]),
    );
  return v;
}

// ---------- the feature ----------

export interface FeatureResult {
  /** The one-line reply. */
  text: string;
  /** Names the feature made. */
  names: string[];
}

const replies = new WeakMap<Part, string>();
/** The reply of the feature step that made this part. */
export const featureReply = (p: Part): string | undefined => replies.get(p);
/** Sets the feature reply of a part a step made outside `applyFeature` (a kit item). */
export const setFeatureReply = (p: Part, text: string): void => {
  replies.set(p, text);
};
/** Gives `to` the feature reply of `from` (a body gathered back into its union). */
export const carryFeatureReply = (from: Part, to: Part): void => {
  const r = replies.get(from);
  if (r !== undefined) replies.set(to, r);
};

/**
 * Applies one feature to `body` (changed in place). Throws a FeatureError (or a kernel or
 * placement error) with the number that would work.
 */
export function applyFeature(
  cad: Cad,
  body: Part,
  id: string,
  kind: FeatureKind,
  spec: FeatureSpec,
): FeatureResult {
  if (!FEATURE_KINDS.includes(kind))
    fail(
      "library",
      `Unknown feature kind "${kind}".`,
      "",
      `use one of ${FEATURE_KINDS.join(", ")}`,
    );
  const label = `${kind} "${id}"`;
  if (!spec || typeof spec.face !== "string")
    fail(
      "query.name",
      `${label}: no host face.`,
      "",
      'give face: "<face name>", for example "body:side.3"',
    );
  const mesh = partMesh(cad, body);
  const geo = new Geometry(mesh);
  const hull = new Hull(mesh);
  // a face in several pieces (a swelled side, a side a cut split) is one host: the piece
  // under the feature's stated point (else the largest) gives the frame, and every piece
  // counts as the face for the checks, so a feature spanning pieces is cut through all
  // a bare side name ("side_left") is the side of the one body that has it
  if (!spec.face.includes(":") && !geo.hasFace(spec.face)) {
    const bases = [
      ...new Set(
        geo
          .faceNames()
          .map((n) => n.replace(/#\d+$/, ""))
          .filter((n) => n.endsWith(`:${spec.face}`)),
      ),
    ];
    if (bases.length === 1) spec = { ...spec, face: bases[0]! };
  }
  // a place round a round face: at { angle, station | along } instead of placement relations
  const roundAt =
    spec.at && !Array.isArray(spec.at) && typeof spec.at === "object"
      ? (spec.at as unknown as {
          angle?: number;
          station?: number;
          along?: number;
        })
      : null;
  if (roundAt) spec = { ...spec, at: undefined };
  const asked = spec.face;
  const piece = hostPiece(geo, mesh, spec);
  if (piece) spec = { ...spec, face: piece };
  if (!geo.hasFace(spec.face))
    fail(
      "query.name",
      `${label}: no face is named "${spec.face}".`,
      `nearest faces: ${nearestNames(spec.face, geo.faceNames()).join(", ")}; the faces by the way they face: ${facesByWay(geo)}`,
      'use one of those names, or a direction word (face: "top")',
    );
  let host: FaceInfo = geo.face(spec.face, label);
  const hostSet = hull.regionsOf(
    piece ? asked : spec.face.replace(/#\d+$/, ""),
  );
  // a flat side whose parts zones moved in or out: the zone tops and floors that face the same
  // way stand where the side was, so a feature named on the side lands on what lies under it
  const zoneOnly = new Set<number>();
  if (host.planar)
    for (const r of zoneFamily(mesh, asked, host.normal))
      if (!hostSet.has(r)) {
        hostSet.add(r);
        zoneOnly.add(r);
      }
  // a round face (a turned segment, a tube): the feature stands square to the radius at its
  // place; the face's size is its length along the axis and its girth round it
  let rsite: { o: Vec3; ax: Vec3 } | null = null;
  let roundLine = "";
  if (!host.planar && kind !== "step") {
    let F: RoundFrame | null = null;
    try {
      F = roundFrame(
        cad,
        body,
        (piece ? asked : spec.face).replace(/#\d+$/, ""),
        label,
      );
    } catch {
      F = null;
    }
    if (F && F.cover >= 0.5) {
      const pt = (spec.at ?? []).find(
        (r) =>
          r.rel === "offset_from" &&
          Array.isArray((r as { point?: unknown }).point),
      ) as { point: Vec3 } | undefined;
      let angle = 0;
      let s = 0;
      let how = "the face's middle, angle 0";
      if (roundAt) {
        angle = roundAt.angle ?? 0;
        if (typeof roundAt.station === "number") {
          if (!F.turned)
            fail(
              "section.plane",
              `${label}: station counts along a turned body's axis; "${asked}" is not a turned body's face.`,
              "",
              "give at: { angle, along } (along: metres from the face's middle)",
            );
          s = F.fromStation(roundAt.station);
          how = `angle ${angle}, station ${roundAt.station} m`;
        } else {
          s = roundAt.along ?? 0;
          how = `angle ${angle}, ${s} m from the face's middle`;
        }
      } else if (pt) {
        ({ angle, s } = F.placeOf(pt.point));
        how = "the stated point";
      }
      const L = F.R.along[1] - F.R.along[0];
      if (s < F.R.along[0] - 1e-6 || s > F.R.along[1] + 1e-6)
        fail(
          "section.plane",
          `${label}: its place lies ${fmtMm(s < F.R.along[0] ? F.R.along[0] - s : s - F.R.along[1])} past the end of round face "${asked}" (${fmtMm(L)} long).`,
          `face from ${fmtM(F.R.along[0] + F.mid)} to ${fmtM(F.R.along[1] + F.mid)} m along the axis${F.turned ? " (stations)" : " about its middle"}`,
          F.turned
            ? `give station between ${fmtM(F.R.along[0] + F.mid)} and ${fmtM(F.R.along[1] + F.mid)} m`
            : `give along between ${fmtM(F.R.along[0])} and ${fmtM(F.R.along[1])} m`,
        );
      const q = F.at(angle, s);
      const girth = 2 * Math.PI * F.R.radius;
      host = {
        ...host,
        normal: q.n,
        frame: { origin: q.point, across: F.R.axis, up: q.t, normal: q.n },
        across: [F.R.along[0] - s, F.R.along[1] - s],
        up: [-girth / 2, girth / 2],
        width: L,
        height: girth,
      };
      rsite = { o: q.point, ax: F.R.axis };
      roundLine = `on round face "${asked}" (radius ${fmtMm(F.R.radius)}, ${fmtMm(L)} long, ${fmtMm(girth)} round) at angle ${Math.round(angle * 10) / 10} (0 points ${describeDirection(F.up)}), placed by ${how}`;
    }
  }
  if (roundAt && !rsite)
    fail(
      "section.plane",
      `${label}: at { angle, ... } places a feature round a round face; "${asked}" is not round.`,
      "",
      "name a round face (a turned segment's <id>:seg<k>.round), or give at as placement relations",
    );
  const BIG = hull.diag * 2 + 1;
  const slope = spec.slope ?? 0;
  const follow = !host.planar && spec.floor === "follow";
  if (!(slope >= 0 && slope < 80))
    fail(
      "extrude.draft",
      `${label}: slope ${slope} deg is outside 0 to 80.`,
      "",
      "give slope in degrees, 0 for straight walls",
    );

  // corners of a drawn outline given as world points (picture points): into the face's metres
  // on the axes the outline is placed with; the place, when not stated, is their middle
  if (spec.outline && hasWorld(spec.outline)) {
    if (rsite)
      fail(
        "point.outline",
        `${label}: outline corners by picture point are taken on flat faces; "${asked}" is round.`,
        "",
        "give the outline in metres and its place as at: { angle, station }",
      );
    const flat = /^([^:]+):seg\d+\.flat\d+(#\d+)?$/.exec(spec.face);
    const T = flat ? turnedAxis(cad, flat[1]!) : undefined;
    const n = host.normal;
    const uRaw = T ? (T.u as Vec3) : host.frame.across;
    const u = unit(sub(uRaw, scale(n, dot(uRaw, n))));
    const v = cross(n, u);
    const W: Vec3[] = [];
    collectWorld(spec.outline, W);
    const C = scale(
      W.reduce((s, p) => add(s, p), [0, 0, 0] as Vec3),
      1 / W.length,
    );
    const q = (p: Vec3): V2 => [r5(dot(sub(p, C), u)), r5(dot(sub(p, C), v))];
    const outline = mapWorld(spec.outline, q) as OutlineSpec;
    const b = bounds2(outlinePoints(outlinePrims(outline, spec.corner ?? 0)));
    const mid = add(
      add(C, scale(u, (b.min[0] + b.max[0]) / 2)),
      scale(v, (b.min[1] + b.max[1]) / 2),
    );
    spec = {
      ...spec,
      outline,
      ...(spec.at?.length
        ? {}
        : { at: [{ rel: "offset_from", point: mid, by: [0, 0] } as Relation] }),
    };
  }

  // ----- outline and its place on the face -----
  let prims: Prim[];
  let o0: Vec3;
  let ax: Vec3;
  let stepped = false;
  let shapeOf: ((o: OutlineSpec, corner: number) => Prim[]) | null = null;
  if (kind === "step") {
    if (typeof spec.edge !== "string" || !(spec.width! > 0))
      fail(
        "query.name",
        `${label}: a step needs edge and width.`,
        "",
        'give edge: "<face>|<face>" (an edge of the host face) and width: 0.01',
      );
    const e = geo.edge(spec.edge, label);
    if (
      !e.faces.some(
        (f) => f.replace(/#\d+$/, "") === host.name.replace(/#\d+$/, ""),
      )
    )
      fail(
        "query.name",
        `${label}: edge "${spec.edge}" is not on face "${spec.face}".`,
        `its faces: ${e.faces.join(", ")}`,
        `name an edge of ${spec.face}`,
      );
    const mid = e.at(e.length / 2).point;
    const d = unit(
      sub(e.direction, scale(host.normal, dot(e.direction, host.normal))),
    );
    const toC = sub(host.frame.origin, mid);
    let inw = sub(toC, scale(d, dot(toC, d)));
    inw = unit(sub(inw, scale(host.normal, dot(inw, host.normal))));
    const w = spec.width!;
    const margin = Math.max(0.002, w);
    const endMargin = 5e-4;
    // the origin sits in the middle of the step's width on the face
    o0 = add(mid, scale(inw, w / 2));
    ax = d;
    // u along the edge, v from outside (-) to inside (+)
    const vIn = dot(cross(host.normal, d), inw) > 0 ? 1 : -1;
    const L = e.length + 2 * endMargin;
    const v0 = -w / 2 - margin;
    const v1 = w / 2;
    prims = outlinePrims({
      loop: {
        start: [-L / 2, v0],
        segments: [
          { to: [L / 2, v0] },
          { to: [L / 2, v1] },
          { to: [-L / 2, v1] },
        ],
        close: true,
      },
    });
    if (vIn < 0) prims = transformPrims(prims, 0, false, true);
    stepped = true;
  } else {
    let ol = spec.outline;
    if (kind === "slot" && ol && !("slot" in ol))
      fail(
        "section.zero",
        `${label}: a slot takes outline {slot: [length, width]}.`,
        "",
        "use kind pocket for other outlines",
      );
    if (!ol)
      fail(
        "section.zero",
        `${label}: no outline.`,
        "",
        "give outline: {rect: [0.03, 0.02]} (or rounded, circle, slot, polygon, loop)",
      );
    prims = transformPrims(
      outlinePrims(ol!, spec.corner ?? 0),
      spec.turn ?? 0,
      false,
      false,
    );
    const b = bounds2(outlinePoints(prims));
    const c: V2 = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2];
    shapeOf = (o, corner) =>
      shiftPrims(
        transformPrims(outlinePrims(o, corner), spec.turn ?? 0, false, false),
        c,
      );
    prims = shiftPrims(prims, c);
    const rels = (spec.at ?? [])
      .filter(
        (r) =>
          r.rel !== "proud_of" &&
          r.rel !== "flush_with" &&
          r.rel !== "seated_in",
      )
      .map((r) => viewCarried(r, hull, hostSet, host, BIG));
    if (rsite) {
      o0 = rsite.o;
      ax = rsite.ax;
    } else {
      const placed = place(geo, {
        name: id,
        size: [Math.max(b.size[0], 1e-5), Math.max(b.size[1], 1e-5), 1e-4],
        relations: [
          { rel: "proud_of", face: spec.face },
          ...(rels.length
            ? rels
            : [{ rel: "centred_on", face: spec.face } as Relation]),
        ],
        symmetry: "none",
      }).parts[0]!;
      o0 = placed.centre;
      ax = placed.axes[0];
      // a flat of a faceted turned segment: the outline's u runs along the axis on every flat
      // (its v across the flat), so one outline reads the same on each flat
      const flat = /^([^:]+):seg\d+\.flat\d+(#\d+)?$/.exec(spec.face);
      const T = flat ? turnedAxis(cad, flat[1]!) : undefined;
      if (T) ax = T.u as Vec3;
    }
  }

  // ----- onto the face: point and normal there -----
  const hitAt = (p: Vec3, n: Vec3, only: Set<number> | null) =>
    hull.ray(add(p, scale(n, BIG)), scale(n, -1), only)[0];
  const h0 = hitAt(o0, host.normal, hostSet);
  if (!h0) {
    // the centre falls into fine detail cut into the face before (texture cells): say so
    const under = hitAt(o0, host.normal, null);
    const op = under
      ? mesh.regions[under.region]!.name.split(":")[0]!.replace(
          /\.[ar]?\d+$/,
          "",
        )
      : "";
    const fineKind = op ? body.fine.get(op) : undefined;
    if (fineKind)
      fail(
        "section.plane",
        `${label}: its centre ${fmtP(o0)} m falls on the ${fineKind} cut by "${op}" into "${spec.face}" before it.`,
        `face centre ${fmtP(host.frame.origin)} m, ${fmtM(host.width)} x ${fmtM(host.height)} m`,
        `cut it before the ${fineKind}: moveOp(doc, "${id}", { before: "${op}" }) and swap the two steps' inputs; or move its centre off the ${fineKind} with at: [...]`,
      );
  }
  // a centre over an opening of the face (nothing under it): its outline's points say what is
  // round it. On the face (a ring round an opening, or a cut that widens one): the face's plane
  // there (the mean of those points' heights) stands in for the face at the centre. None on the
  // face: a cut has nothing left to cut (open already).
  let ringAt: Vec3 | null = null;
  if (!h0 && kind !== "step") {
    const n = host.normal;
    const ux = unit(sub(ax, scale(n, dot(ax, n))));
    const uy = cross(n, ux);
    const pts = outlinePoints(prims).map((q) =>
      add(add(o0, scale(ux, q[0])), scale(uy, q[1])),
    );
    const hs = pts
      .map((p) => hitAt(p, n, hostSet))
      .filter((h): h is Hit => !!h)
      .map((h) => BIG - h.t);
    // open: nothing under the centre, and the centre inside the face's extents (a centre off
    // the face is told to move, below)
    const d0 = sub(o0, host.frame.origin);
    const qa = dot(d0, host.frame.across);
    const qu = dot(d0, host.frame.up);
    const inside =
      qa >= host.across[0] &&
      qa <= host.across[1] &&
      qu >= host.up[0] &&
      qu <= host.up[1];
    const centreOpen = inside && !hitAt(o0, n, null);
    // a stated ring on a flat face: that face's plane (as before)
    if (spec.ring === true && host.planar)
      ringAt = sub(
        o0,
        scale(host.normal, dot(sub(o0, host.frame.origin), host.normal)),
      );
    else if (centreOpen && hs.length >= Math.max(3, pts.length / 2))
      ringAt = add(o0, scale(n, hs.reduce((a, b) => a + b, 0) / hs.length));
    else if (centreOpen && !hs.length && kind !== "boss")
      fail(
        "boolean.miss",
        `${label}: the place is open already: nothing of the part lies under its outline on "${spec.face}" (an earlier cut opened it).`,
        `centre ${fmtP(o0)} m, outline ${bounds2(outlinePoints(prims))
          .size.map(fmtM)
          .join(" x ")} m`,
        "leave it out; or give an outline larger than the opening to widen it",
      );
  }
  // a ring round an opening (outline: { ref, offset, ring: true }): its centre lies in the
  // opening, so the face's plane round it stands in for the face there
  const ring = !h0 && ringAt !== null;
  if (!h0 && !ring) {
    // how far off, which way, the nearest place on the face and the face the centre does lie on
    const fo = host.frame;
    const d0 = sub(o0, fo.origin);
    const qa = dot(d0, fo.across);
    const qu = dot(d0, fo.up);
    const clampIn = (v: number, r: [number, number]) => {
      const m = Math.min(0.25 * (r[1] - r[0]), 0.002);
      return Math.min(r[1] - m, Math.max(r[0] + m, v));
    };
    const ca = clampIn(qa, host.across);
    const cu = clampIn(qu, host.up);
    const target = add(
      add(add(fo.origin, scale(fo.across, ca)), scale(fo.up, cu)),
      scale(host.normal, dot(d0, host.normal)),
    );
    const mv = sub(target, o0);
    const dist = Math.hypot(...mv);
    const under = hitAt(o0, host.normal, null);
    const there = under ? mesh.regions[under.region]!.name : "";
    // the centre within 0.05 mm of the face: no move to advise; say what it lies on instead
    if (dist < 5e-5) {
      const inward = sub(host.frame.origin, o0);
      const k = Math.hypot(...inward) || 1;
      const by = Math.min(0.0005, k);
      const other = there && there.replace(/#\d+$/, "") !== spec.face;
      // advice that changes something: never the stated place again, never off_face when it is
      // given already or does nothing for this kind
      const offOk = OFF_FACE_KINDS.includes(kind) && spec.off_face !== true;
      const offAgain =
        spec.off_face === true
          ? "; off_face does not help here: it lets the outline run past the face, but the centre must stand on it"
          : "";
      const moved = add(o0, scale(inward, by / k));
      fail(
        "section.plane",
        other
          ? `${label}: its centre ${fmtP(o0)} m lies on face "${there}" (cut into or standing on "${spec.face}" before it), not on "${spec.face}" itself.`
          : !there
            ? `${label}: its centre ${fmtP(o0)} m lies over an opening inside face "${spec.face}": nothing of the part is under it.`
            : `${label}: its centre ${fmtP(o0)} m lies on the border of face "${spec.face}" (within 0.05 mm).`,
        `face centre ${fmtP(host.frame.origin)} m, ${fmtM(host.width)} x ${fmtM(host.height)} m`,
        other
          ? `name face "${there}" (the feature then stands on it), or move its centre off it; or say allow_overlap: true with its centre moved onto "${spec.face}"`
          : !there
            ? `${kind === "boss" ? 'a band round the opening: outline: { ref: "<opening>", offset: <band width>, ring: true } (most of its outline must stand on the face)' : "an outline that reaches the face round the opening (it then widens the opening)"}; or move its centre onto the face (toward the face centre ${fmtP(host.frame.origin)} m)${offAgain}`
            : `move its centre ${fmtMm(by)} toward ${describeDirection(inward)}, to ${fmtPApart(moved, o0)} m (now ${fmtPApart(o0, moved)} m)${offOk ? ", or give off_face: true" : ""}; or make the outline smaller${offAgain}`,
      );
    }
    fail(
      "section.plane",
      `${label}: its centre ${fmtP(o0)} m is not on face "${spec.face}": it lies ${fmtMm(dist)} past the face's border${there ? `, on face "${there}"` : ", over nothing of the part"}.`,
      `face centre ${fmtP(host.frame.origin)} m, ${fmtM(host.width)} x ${fmtM(host.height)} m`,
      spec.ring
        ? "a ring needs a flat host face; give the face of the opening's side"
        : `move its centre ${fmtMm(dist)} toward ${describeDirection(mv)}, to ${fmtPApart(target, o0)} m${there ? `, or name face "${there}"` : ""}; for a band round an opening give outline: { ref: "<opening>", offset: <band width>, ring: true }${(spec.at ?? []).some((r) => r.rel === "offset_from" && !("view" in r)) ? `; a point read off a picture takes view: "<its view>" (offset_from with view is carried along that view onto the face)` : ""}`,
    );
  }
  const pm = ring
    ? ringAt!
    : add(add(o0, scale(host.normal, BIG)), scale(host.normal, -h0!.t));
  // the mesh lies within its tolerance of the face: step onto the exact surface, take its normal
  const on = ring
    ? null
    : body.onFace(mesh.regions[h0!.region]!.name, pm, host.normal);
  const p0 = on ? on.point : pm;
  const nx: Vec3 | null = on ? on.normal : null;
  const sz = bounds2(outlinePoints(prims)).size;
  const n0 = host.planar
    ? host.normal
    : (nx ??
      hull.normalNear(
        p0,
        hostSet,
        Math.max(1e-3, 0.1 * Math.min(sz[0], sz[1])),
        host.normal,
      ));
  const x0 = unit(sub(ax, scale(n0, dot(ax, n0))));
  const y0 = cross(n0, x0);

  // ----- the sites: this one and its mirrored twin -----
  const wantMirror =
    (spec.symmetry ?? "x") === "x" && !spec.one_side && Math.abs(p0[0]) > 1e-6;
  // the twin needs the mirror image of the face: a body that lies on one side of X = 0 (a round
  // body's end face, a bolt off the middle) has none there, and the ray from the twin's centre
  // would meet the body's other end instead: the twin is left out and the reply says so
  let twinNote = "";
  // (a ring's centre lies in its opening: no surface there on either side, so it is not tested)
  if (wantMirror && !ring && !spec.ring) {
    const tw0 = hitAt(M(p0), M(n0), null);
    const off = tw0 ? BIG - tw0.t : Infinity;
    if (Math.abs(off) > Math.max(0.001, 0.25 * Math.max(sz[0], sz[1])))
      twinNote = `no mirrored twin: the part has no face at the mirror image ${fmtP(M(p0))} m of the centre across X = 0 (${tw0 ? `the nearest surface along the normal there is ${fmtMm(Math.abs(off))} away, on "${mesh.regions[tw0.region]!.name}"` : "nothing of the part there"}); placed on "${spec.face}" only (symmetry: "none" says the same)`;
  }
  const mirror = wantMirror && !twinNote;
  const sites: Omit<
    Site,
    "lift" | "sink" | "thick" | "thickMax" | "under" | "col"
  >[] = [{ o: p0, n: n0, x: x0, y: y0, prims, sfx: "", twin: false }];
  // a raised band round an opening keeps out of the opening (a cut needs nothing: it is open)
  const bandHoles =
    kind === "boss" && shapeOf && spec.holes?.length
      ? spec.holes.map((h) => shapeOf!(h, 0))
      : undefined;
  if (bandHoles) sites[0]!.holes = bandHoles;
  if (mirror) {
    const own = p0[0] > 0 ? ".left" : ".right";
    sites[0]!.sfx = own;
    sites.push({
      o: M(p0),
      n: M(n0),
      x: scale(M(x0), -1),
      y: M(y0),
      prims: transformPrims(prims, 0, true, false),
      ...(bandHoles
        ? { holes: bandHoles.map((h) => transformPrims(h, 0, true, false)) }
        : {}),
      sfx: own === ".left" ? ".right" : ".left",
      twin: true,
    });
  }
  // a frame on both faces of a through opening (rim: { faces: "both" }): a second frame where
  // the bore leaves the body, its outline the same opening seen from that side
  const rimFaces = kind === "framed" ? (spec.rim?.faces ?? "near") : "near";
  if (rimFaces !== "near" && rimFaces !== "both")
    fail(
      "query.name",
      `${label}: rim faces "${rimFaces}" is not a choice.`,
      "",
      'give rim: { faces: "near" } (the face it stands on) or { faces: "both" } (both ends of the opening)',
    );
  if (
    rimFaces === "both" &&
    !mirror &&
    (spec.depth ?? "through") === "through"
  ) {
    const exit = hull
      .ray(add(p0, scale(n0, -1e-6)), scale(n0, -1), null)
      .find((h) => h.t > 1e-6);
    const nF = exit ? hull.normal(exit.tri) : null;
    if (!exit || !nF || dot(nF, n0) > -0.5)
      fail(
        "section.plane",
        `${label}: rim faces "both": ${exit ? `the face where the opening leaves the body ("${mesh.regions[exit.region]!.name}") is not across from "${spec.face}"` : `the opening leaves the body nowhere along ${describeDirection(scale(n0, -1))}`}.`,
        `centre ${fmtP(p0)} m`,
        "leave faces out (the near face only), and stand a ring on the far face: boss with outline { ref, offset, ring: true }",
      );
    const oF = add(p0, scale(n0, -exit!.t - 1e-6));
    const xF = unit(sub(x0, scale(nF!, dot(x0, nF!))));
    sites.push({
      o: oF,
      n: nF!,
      x: xF,
      y: cross(nF!, xF),
      prims: transformPrims(prims, 0, false, true),
      sfx: ".far",
      twin: true,
      far: true,
    });
  }

  // ----- sizes of this kind -----
  const grow =
    kind === "plate"
      ? (spec.gap ?? 0)
      : kind === "framed"
        ? (spec.rim?.width ?? 0)
        : 0;
  const raised = kind === "boss" || kind === "plate" || kind === "framed";
  if ((kind === "boss" || kind === "plate") && !(spec.height! > 0))
    fail(
      "extrude.zero",
      `${label}: no height.`,
      "",
      `give height: 0.005 (metres out of the face)`,
    );
  if (kind === "plate" && !(spec.gap! > 0))
    fail(
      "extrude.zero",
      `${label}: a raised plate needs gap (metres round it).`,
      "",
      "give gap: 0.001",
    );
  if (
    kind === "framed" &&
    !(spec.rim && spec.rim.width > 0 && spec.rim.height >= 0)
  )
    fail(
      "extrude.zero",
      `${label}: a framed opening needs rim {width, height}.`,
      "",
      "give rim: {width: 0.004, height: 0.002, slope_out: 30, slope_in: 30}",
    );
  const depthSpec =
    spec.depth ??
    (kind === "opening" || kind === "framed"
      ? "through"
      : kind === "plate"
        ? (spec.groove ?? spec.gap)
        : undefined);
  if (kind === "opening" && depthSpec !== "through")
    fail(
      "extrude.zero",
      `${label}: a through-opening goes through.`,
      "",
      "leave depth out, or use kind pocket for a blind hole",
    );
  const cuts = kind !== "boss";
  if (cuts && depthSpec === undefined)
    fail(
      "extrude.zero",
      `${label}: no depth.`,
      "",
      'give depth: 0.005, "through", or {up_to: "<face>"}',
    );
  // check mode: the box this feature reaches (its outline with its depth or height)
  if (checking()) {
    const below = cuts
      ? typeof depthSpec === "number"
        ? depthSpec
        : hull.diag
      : 0;
    const above = raised ? (spec.height ?? spec.rim?.height ?? 0) : 0;
    notePrint(
      id,
      sites.map((s) => ({
        o: s.o,
        x: s.x,
        y: s.y,
        n: s.n,
        poly: outlinePoints(s.prims),
        below: below + grow,
        above: above + grow,
      })),
    );
  }

  if (kind === "framed") {
    const rim = spec.rim!;
    const rh = rim.height;
    const si = rim.slope_in ?? 0;
    const run = rh + (rim.depth ?? 0);
    const t = run * Math.tan(rad(si));
    const room = rim.width - rh * Math.tan(rad(rim.slope_out ?? 0));
    if (t >= room - TOL)
      fail(
        "extrude.draft",
        `${label}: the inner slope ${si} deg over ${fmtM(run)} m is wider than the rim's top (${fmtM(t)} m against ${fmtM(room)} m).`,
        `rim width ${fmtM(rim.width)} m, height ${fmtM(rh)} m, slope_out ${rim.slope_out ?? 0} deg`,
        `give slope_in at most ${deg(Math.atan((Math.max(room, 0) * 0.9) / run)).toFixed(1)}, or a wider rim`,
      );
  }
  // ----- overlap with earlier features -----
  let recessNote = "";
  if (!spec.allow_overlap) {
    const reach = raised ? (spec.height ?? spec.rim?.height ?? 0) : 0;
    const dEff = cuts ? (typeof depthSpec === "number" ? depthSpec : BIG) : 0;
    const roleRe = /^(floor|wall\.|top|rim|panel\.|plate\.)/;
    // a raised part standing on a recess floor may touch that recess's own walls: they bound
    // the room it stands in, so they are not an overlap (said in the reply)
    const hostOp = /:floor/.test(host.name) ? host.name.split(":")[0]! : "";
    const inRecess = raised && hostOp !== "";
    const others = mesh.regions
      .map((r, i) => ({ r, i }))
      .filter(
        ({ r }) =>
          r.op !== id &&
          !(inRecess && r.op === hostOp) &&
          roleRe.test(r.name.slice(r.name.indexOf(":") + 1)),
      );
    if (inRecess)
      recessNote = `stands on the floor of recess "${hostOp}"; touching its walls is allowed`;
    if (others.length) {
      const set = new Set(others.map((o) => o.i));
      for (const s of sites) {
        const outer = grow
          ? outlinePoints(
              resolveSection({
                ...primsToLoop(s.prims),
                offset: grow,
                frame: FRONT,
              }).loops[0]!,
            )
          : outlinePoints(s.prims);
        // a frame's rim (the grown outline) stands only near its own face: deeper, only the
        // bore counts, so a feature on the far face round the opening is no overlap
        const bore = outlinePoints(s.prims);
        const rimDeep =
          kind === "framed" ? (spec.rim?.depth ?? 0) + 0.001 : Infinity;
        let worst = 0;
        let who = "";
        let where: Vec3 = [0, 0, 0];
        /** Points of other features inside the outline (outline axes), with their feature. */
        const inside: { q: V2; op: string }[] = [];
        const T = mesh.triangles.length / 3;
        for (let t = 0; t < T; t++) {
          if (!set.has(mesh.region[t]!)) continue;
          // corners, edge middles and the centre of each triangle (corners alone can sit on the outline)
          const [ta, tb, tc] = hull.tri(t);
          const mid = (a: Vec3, b: Vec3) => scale(add(a, b), 0.5);
          for (const p of [
            ta,
            tb,
            tc,
            mid(ta, tb),
            mid(tb, tc),
            mid(tc, ta),
            scale(add(add(ta, tb), tc), 1 / 3),
          ]) {
            const d = sub(p, s.o);
            const w = dot(d, s.n);
            if (Math.abs(w) < TOL || w < -dEff - TOL || w > reach + TOL)
              continue;
            const q: V2 = [dot(d, s.x), dot(d, s.y)];
            const poly = w < -rimDeep ? bore : outer;
            if (!insidePoly(poly, q)) continue;
            const e = edgeDistance(poly, q);
            // deep in the bore: the mesh's chords of a wall on the opening's outline (a ring
            // round it) stand up to 0.1 mm inside it
            if (e > (poly === bore && grow ? 1e-4 : TOL)) {
              const nm = mesh.regions[mesh.region[t]!]!.name;
              inside.push({ q, op: nm.split(":")[0]! });
              if (e > worst) {
                worst = e;
                who = nm;
                where = p;
              }
            }
          }
        }
        if (worst > 0) {
          // the move that clears every point of the feature it meets: away from those points'
          // middle, as far as the last of them needs to leave the outline
          const op = who.split(":")[0]!;
          const mine = inside.filter((x) => x.op === op).map((x) => x.q);
          const c: V2 = [
            mine.reduce((a, q) => a + q[0], 0) / mine.length,
            mine.reduce((a, q) => a + q[1], 0) / mine.length,
          ];
          const cl = Math.hypot(c[0], c[1]);
          const wq: V2 = [dot(sub(where, s.o), s.x), dot(sub(where, s.o), s.y)];
          const wl = Math.hypot(wq[0], wq[1]);
          const d: V2 =
            cl > 1e-6
              ? [-c[0] / cl, -c[1] / cl]
              : wl > 1e-6
                ? [-wq[0] / wl, -wq[1] / wl]
                : [1, 0];
          const span = Math.max(...bounds2(outer).size) * 2;
          let need = 0;
          for (const q of mine) {
            // the outline moves by t d: the point stands at q - t d in the moved outline
            let t = 0;
            while (
              t < span &&
              insidePoly(outer, [q[0] - d[0] * t, q[1] - d[1] * t])
            )
              t += Math.max(5e-5, span / 2000);
            need = Math.max(need, t);
          }
          const amt = need + 1e-4;
          const mvW = add(scale(s.x, d[0] * amt), scale(s.y, d[1] * amt));
          const to = add(s.o, mvW);
          const others = [...new Set(inside.map((x) => x.op))];
          fail(
            "boolean.pieces",
            `${label} overlaps feature "${op}"${
              others.length > 1
                ? ` (and ${others
                    .filter((x) => x !== op)
                    .map((x) => `"${x}"`)
                    .join(", ")})`
                : ""
            }: its face ${who} reaches ${fmtM(worst)} m inside the outline.`,
            `at ${fmtP(where)} m; the outline's centre ${fmtP(s.o)} m`,
            `move its centre ${fmtMm(amt)} toward ${describeDirection(mvW)} (away from "${op}"), to ${fmtPApart(to, s.o)} m, by ${inAxes(s.x, s.y, mvW)}; or make it ${fmtMm(2 * (worst + 1e-5))} smaller; or say allow_overlap: true`,
            [{ label: `the face ${who} inside the outline`, at: where }],
            s.twin ? undefined : { from: s.o, to },
          );
        }
      }
    }
  }

  // ----- per site: face heights under the outline and the solid behind it -----
  const ready: Site[] = [];
  const offNotes: string[] = twinNote ? [twinNote] : [];
  if (h0 && zoneOnly.has(h0.region))
    offNotes.push(
      `its centre lies on "${mesh.regions[h0.region]!.name}" (a zone moved that part of "${asked}"): it stands there`,
    );
  const refusalPoints: RefusalPoint[] = [];
  for (const s of sites) {
    const poly = outlinePoints(
      grow
        ? resolveSection({
            ...primsToLoop(s.prims),
            offset: grow,
            frame: FRONT,
          }).loops[0]!
        : s.prims,
    );
    const sample = (k: number) => [
      ...(spec.ring || ring ? [] : [[0, 0] as V2]),
      ...poly.map((q) => [q[0] * k, q[1] * k] as V2),
    ];
    // a twin reads the face under its own centre (the mirrored host)
    // (a ring's centre lies in the opening: its own outline finds the twin's face)
    let tw: Hit | undefined;
    if (s.twin) {
      if (spec.ring || ring) {
        for (const q of poly) {
          tw = hitAt(world(s, q), s.n, null);
          if (tw) break;
        }
      } else tw = hitAt(s.o, s.n, null);
    }
    const twinFace = tw
      ? mesh.regions[tw.region]!.name.replace(/#\d+$/, "")
      : `the mirror image of "${spec.face}"`;
    const only = s.twin
      ? tw
        ? new Set([
            ...hull.regionsOf(twinFace),
            ...(host.planar ? zoneFamily(mesh, twinFace, s.n) : []),
          ])
        : null
      : hostSet;
    const heights = (k: number) =>
      sample(k).map((q) => {
        const w = world(s, q);
        const h = hitAt(w, s.n, only);
        return h ? { q, w, h: BIG - h.t } : null;
      });
    let hs = heights(1);
    // an outline may be let run past the face's border (off_face: true): a cut cuts through
    // the edge there, a boss is clipped to the face there
    const offFace = spec.off_face === true && OFF_FACE_KINDS.includes(kind);
    // fit: an outline that misses its face (a bevel edge just under it) is moved onto the face
    // by the shortest move up to the stated metres (true: 3 mm); the reply says how far
    const fitAsked =
      spec.fit === true
        ? 0.003
        : typeof spec.fit === "number"
          ? spec.fit
          : spec.fit &&
              typeof spec.fit === "object" &&
              typeof (spec.fit as { max_mm?: unknown }).max_mm === "number"
            ? (spec.fit as { max_mm: number }).max_mm / 1000
            : 0;
    // an outline that reaches past its face onto a bevel, round or chamfer by under 1 mm is
    // moved onto the face without asking (fit: false refuses it instead)
    const bevelMiss =
      spec.fit === undefined &&
      !stepped &&
      !offFace &&
      hs.some((h, i) => {
        if (h) return false;
        const o = hitAt(world(s, sample(1)[i]!), s.n, null);
        return (
          !!o &&
          // a zone's or a border's chamfer or round counts as a bevel edge too
          /(^|[:.])(round|fillet|chamfer|shape\.|bevel|panel_edge|border_)/.test(
            mesh.regions[o.region]!.name,
          )
        );
      });
    const fitMax = fitAsked || (bevelMiss ? 0.001 : 0);
    if (fitMax > 0 && !stepped && !offFace && hs.some((h) => !h)) {
      const fitsAt = (d: V2, len: number) =>
        sample(1).every((q) =>
          hitAt(world(s, [q[0] + d[0] * len, q[1] + d[1] * len]), s.n, only),
        );
      let best: { d: V2; len: number } | null = null;
      for (let a = 0; a < 16; a++) {
        const d: V2 = [
          Math.cos((a * Math.PI) / 8),
          Math.sin((a * Math.PI) / 8),
        ];
        for (let k = 1; k <= 30; k++) {
          const len = (fitMax * k) / 30;
          if (best && len >= best.len) break;
          if (fitsAt(d, len)) {
            best = { d, len };
            break;
          }
        }
      }
      if (best) {
        const mv = add(
          scale(s.x, best.d[0] * best.len),
          scale(s.y, best.d[1] * best.len),
        );
        s.o = add(s.o, mv);
        hs = heights(1);
        offNotes.push(
          `moved ${fmtMm(best.len)} toward ${describeDirection(mv)} onto its face (${fitAsked ? "fit" : "it reached a bevel edge by under 1 mm; moved without asking, fit: false refuses instead"})${s.twin ? " (twin)" : ""}`,
        );
      }
    }
    if (!stepped && !offFace && hs.some((h) => !h)) {
      let lo = 0;
      let hi = 1;
      for (let i = 0; i < 14; i++) {
        const m = (lo + hi) / 2;
        if (heights(m).every(Boolean)) lo = m;
        else hi = m;
      }
      const miss = sample(1).find((_, i) => !hs[i])!;
      const g = bounds2(poly).size;
      // the search ends just under the size that fits; a margin keeps the advice strictly smaller
      const k = Math.max(0, lo - 0.02);
      const cw = Math.floor(g[0] * k * 1e5 - 1e-6) / 1e5;
      const ch = Math.floor(g[1] * k * 1e5 - 1e-6) / 1e5;
      // the advice is the largest scaled outline that fits, printed so it differs from the
      // size asked (never the refused size again); none fits when the centre is off the face
      const askedText = `${fmtSmall(g[0])} x ${fmtSmall(g[1])}`;
      let fits = `${fmtSmall(cw)} x ${fmtSmall(ch)}`;
      if (fits === askedText) fits = `${r5(cw)} x ${r5(ch)}`;
      const faceText = s.twin
        ? `"${twinFace}" (the mirrored twin's face)`
        : `"${piece ? asked : spec.face}"`;
      // what the outline reaches at the miss: another face (a round, a feature) or nothing
      const mw = world(s, miss);
      const other = hitAt(mw, s.n, null);
      const hits = other
        ? `face "${mesh.regions[other.region]!.name}"${/(^|[:.])(round|fillet|chamfer)/.test(mesh.regions[other.region]!.name) ? " (a round or chamfer of the body)" : ""}`
        : "nothing (past the body's border)";
      // the shortest move that fits: 16 directions in the face, each searched for its least
      // length; that length is also how far the outline reaches past the face
      let move: { d: V2; len: number } | null = null;
      {
        const maxLen = Math.max(g[0], g[1]);
        const fitsAt = (d: V2, len: number) =>
          sample(1).every((q) =>
            hitAt(world(s, [q[0] + d[0] * len, q[1] + d[1] * len]), s.n, only),
          );
        for (let a = 0; a < 16; a++) {
          const d: V2 = [
            Math.cos((a * Math.PI) / 8),
            Math.sin((a * Math.PI) / 8),
          ];
          // the first of 40 steps along d that fits (a far move may miss the face again)
          let hi2 = -1;
          for (let k = 1; k <= 40; k++)
            if (fitsAt(d, (maxLen * k) / 40)) {
              hi2 = (maxLen * k) / 40;
              break;
            }
          if (hi2 < 0) continue;
          let lo2 = hi2 - maxLen / 40;
          for (let i = 0; i < 16; i++) {
            const m = (lo2 + hi2) / 2;
            if (fitsAt(d, m)) hi2 = m;
            else lo2 = m;
          }
          if (!move || hi2 < move.len) move = { d, len: hi2 + 2e-5 };
        }
      }
      const over = move ? move.len : 0;
      const scaleText =
        cw > 0 && ch > 0 && (cw < g[0] || ch < g[1])
          ? `make the outline at most ${fits} m (${Math.round(k * 100)}% of it fits)`
          : "";
      // the move as a difference with its direction, and the new centre printed with enough
      // digits to differ from the present one
      const moveText = move
        ? `move its centre ${fmtMm(move.len)} toward ${describeDirection(add(scale(s.x, move.d[0]), scale(s.y, move.d[1])))}, to ${fmtPApart(world(s, [move.d[0] * move.len, move.d[1] * move.len]), s.o)} m (now ${fmtPApart(s.o, world(s, [move.d[0] * move.len, move.d[1] * move.len]))} m), by ${inAxes(s.x, s.y, add(scale(s.x, move.d[0] * move.len), scale(s.y, move.d[1] * move.len)))}`
        : "";
      // where the face ends under the miss: from the miss toward the centre to the first
      // point on the face (the edge the outline crosses), in the body's coordinates
      let border: Vec3 | null = null;
      {
        // along the advised move when there is one (the way the outline must go), else
        // toward the centre
        const L0 = Math.hypot(miss[0], miss[1]) || 1;
        const L = move ? Math.max(move.len * 2, 1e-4) : L0;
        const u: V2 = move ? move.d : [-miss[0] / L0, -miss[1] / L0];
        for (let d = 0; d <= L; d += Math.max(2e-5, L / 400)) {
          const w = world(s, [miss[0] + u[0] * d, miss[1] + u[1] * d]);
          if (hitAt(w, s.n, only)) {
            border = w;
            break;
          }
        }
      }
      const borderText = border
        ? `; the face ends at ${fmtPApart(border, mw)} m there, ${fmtMm(Math.hypot(...sub(mw, border)))} inside the outline`
        : "";
      if (border)
        refusalPoints.push(
          { label: "the face's border under the miss", at: border },
          { label: "the outline's point past it", at: mw },
        );
      // whichever changes the outline less: the move's length against the size lost
      const lost = Math.max(g[0] - cw, g[1] - ch);
      // a band round an opening: scaling about its centre (in the opening) means nothing; how
      // far inward the outline must come where it misses is the band width to take off
      let ringText = "";
      if (spec.ring) {
        let worstIn = 0;
        let missed = 0;
        const all = sample(1);
        all.forEach((q, i) => {
          if (hs[i]) return;
          missed++;
          // step inward (toward the centre) to the first point on the face; the band is
          // narrow, so the search stops well before the opening's far side
          const L = Math.hypot(q[0], q[1]) || 1;
          const u: V2 = [q[0] / L, q[1] / L];
          let d = 0;
          while (
            d < Math.min(0.02, L) &&
            !hitAt(world(s, [q[0] - u[0] * d, q[1] - u[1] * d]), s.n, only)
          )
            d += 0.0001;
          worstIn = Math.max(worstIn, d);
        });
        // off_face is named only where it works (and is not already set)
        const offText = OFF_FACE_KINDS.includes(kind)
          ? `off_face: true (${raised ? "the band is clipped to the face there" : "the band cuts through the edge there"})`
          : "";
        ringText =
          worstIn >= 0.0199
            ? `the band reaches past the face at ${missed} of ${all.length} outline points; there the opening itself meets the face's border, so no narrower band closes round it on this face: ${offText ? `give ${offText}, or ` : "give "}a band per side of the opening`
            : `the band reaches past the face at ${missed} of ${all.length} outline points, at most ${fmtSmall(Math.ceil(worstIn * 1e5) / 1e5)} m; give an offset that much smaller (a narrower band)${offText ? `, or ${offText}` : ""}`;
      }
      const noEffect =
        spec.off_face === true && !OFF_FACE_KINDS.includes(kind)
          ? `off_face has no effect on a ${kind} (it works on ${OFF_FACE_KINDS.join(", ")}); `
          : "";
      const viewHint = (spec.at ?? []).some(
        (r) =>
          r.rel === "offset_from" &&
          !("view" in r) &&
          Array.isArray((r as { point?: unknown }).point) &&
          Math.abs(
            dot(
              sub((r as { point: Vec3 }).point, host.frame.origin),
              host.normal,
            ),
          ) > 5e-4,
      )
        ? '; the stated point lies off the face and was carried along the face\'s normal: if it was read off a picture, give it view: "<its view>" to carry it along that view'
        : "";
      // fit was asked but its limit is short of the move: the limit that would do
      const fitShort =
        fitAsked > 0 && move && move.len > fitAsked
          ? `fit moves at most ${fmtMm(fitAsked)} and this outline needs ${fmtMm(move.len)}: give fit: { max_mm: ${Math.ceil(move.len * 1e4 + 1) / 10} }; or `
          : "";
      const advice =
        fitShort +
        noEffect +
        (ringText
          ? ringText
          : moveText && (!scaleText || move!.len <= lost)
            ? `${moveText}${scaleText ? `; or ${scaleText}` : ""}`
            : scaleText
              ? `${scaleText}${moveText ? `; or ${moveText}` : ", or move it inward"}`
              : `no size fits: its centre is at the face's border or off it; move it onto the face (face centre ${fmtP(host.frame.origin)} m), or put it on the face that holds that point`) +
        viewHint;
      fail(
        "section.zero",
        `${label}: the outline is larger than face ${faceText}: near ${fmtP(mw)} m it reaches ${hits}, ${over ? `${fmtMm(over)} past the face` : "past the face"}${borderText}.`,
        `outline ${fmtM(g[0])} x ${fmtM(g[1])} m, face ${fmtM(host.width)} x ${fmtM(host.height)} m, centre ${fmtP(s.o)} m`,
        advice,
        refusalPoints,
        move && !s.twin
          ? {
              from: s.o,
              to: world(s, [move.d[0] * move.len, move.d[1] * move.len]),
            }
          : undefined,
      );
    }
    const onFace = hs.filter(Boolean) as { q: V2; w: Vec3; h: number }[];
    // a raised feature past the face is clipped to the face: the face it stands on, by name
    let clip: string | undefined;
    if (offFace && hs.some((h) => !h)) {
      offNotes.push(
        `${hs.filter((h) => !h).length} of ${hs.length} outline points lie past the face${s.twin ? " (twin)" : ""}: ${raised ? "clipped to the face there" : "cut through its edge there"} (off_face)`,
      );
      if (raised) clip = s.twin ? twinFace : piece ? asked : spec.face;
    }
    if (stepped || offFace)
      hs = hs.map(
        (h, i) => h ?? { q: sample(1)[i]!, w: world(s, sample(1)[i]!), h: 0 },
      );
    const H = (hs as { q: V2; w: Vec3; h: number }[]).map((h) => h.h);
    // the mesh lies up to 0.2 mm off a curved face: margins cover it
    const margin = host.planar ? EPS : EPS + 3e-4;
    const lift = Math.max(0, ...H) + margin;
    let sink = Math.max(0, ...H.map((v) => -v)) + margin;
    // a sloped raised tool is wider at its foot: the face under the foot may fall further away
    const footSlope =
      kind === "boss"
        ? slope
        : kind === "framed"
          ? (spec.rim?.slope_out ?? 0)
          : 0;
    for (let pass = 0; pass < 2 && footSlope > 0; pass++) {
      const extra = sink * Math.tan(rad(footSlope)) + EPS;
      const foot = outlinePoints(
        resolveSection({
          ...primsToLoop(s.prims),
          offset: grow + extra,
          frame: FRONT,
        }).loops[0]!,
      );
      for (const q of foot) {
        const h = hitAt(world(s, q), s.n, null);
        if (h) sink = Math.max(sink, -(BIG - h.t) + margin);
      }
    }
    let thick = Infinity;
    let thickMax = 0;
    let under = Infinity;
    const col: { h: number; far: number }[] = [];
    for (const h of onFace) {
      const at = add(h.w, scale(s.n, h.h - 1e-7));
      const far = hull.ray(at, scale(s.n, -1), null).find((x) => x.t > 1e-6);
      const v = far ? far.t - h.h : Infinity;
      if (far) {
        col.push({ h: h.h, far: far.t });
        thick = Math.min(thick, v);
        thickMax = Math.max(thickMax, v);
        under = Math.min(under, far.t);
      }
    }
    // a cut on a side in pieces that stand at different heights (a side whose width steps
    // along the body): each piece under the outline gets its own floor, depth under that piece
    let pieces: { name: string; h: number }[] | undefined;
    if (
      (kind === "pocket" || kind === "slot") &&
      typeof depthSpec === "number" &&
      host.planar &&
      !follow &&
      only &&
      only.size > 1
    ) {
      const b = bounds2(poly);
      const at = new Map<string, number>();
      const pts: V2[] = [...sample(0.98)];
      for (let i = 1; i < 12; i++)
        for (let j = 1; j < 12; j++) {
          const q: V2 = [
            b.min[0] + (b.size[0] * i) / 12,
            b.min[1] + (b.size[1] * j) / 12,
          ];
          if (insidePoly(poly, q)) pts.push(q);
        }
      for (const q of pts) {
        const h = hitAt(world(s, q), s.n, only);
        if (!h) continue;
        const nm = mesh.regions[h.region]!.name;
        if (!at.has(nm)) at.set(nm, BIG - h.t);
      }
      const hs2 = [...at.values()];
      if (at.size > 1 && Math.max(...hs2) - Math.min(...hs2) > 5e-5)
        pieces = [...at].map(([name, h]) => ({ name, h }));
    }
    ready.push({
      ...s,
      lift,
      sink,
      thick,
      thickMax,
      under,
      col,
      ...(clip ? { clip } : {}),
      ...(pieces ? { pieces } : {}),
    });
  }
  const first = ready[0]!;

  // ----- depth -----
  let depth = 0;
  let through = false;
  if (cuts) {
    if (depthSpec === "through") {
      through = true;
      depth = first.thickMax;
    } else if (
      typeof depthSpec === "object" &&
      depthSpec &&
      "up_to" in depthSpec
    ) {
      const set = hull.regionsOf(depthSpec.up_to);
      if (!set.size)
        fail(
          "query.name",
          `${label}: depth up_to "${depthSpec.up_to}": no such face.`,
          `nearest faces: ${nearestNames(depthSpec.up_to, geo.faceNames()).join(", ")}`,
          "use one of those names",
        );
      const h = hull.ray(
        add(first.o, scale(first.n, 1e-7)),
        scale(first.n, -1),
        set,
      )[0];
      if (!h)
        fail(
          "query.name",
          `${label}: face "${depthSpec.up_to}" is not under the feature along its normal.`,
          `centre ${fmtP(first.o)} m, normal ${describeDirection(first.n)}`,
          "name a face behind the host face",
        );
      depth = h!.t;
    } else if (typeof depthSpec === "number" && depthSpec > 0)
      depth = depthSpec;
    else
      fail(
        "extrude.zero",
        `${label}: depth ${JSON.stringify(depthSpec)} is not a positive number.`,
        "",
        'give depth: 0.005, "through", or {up_to: "<face>"}',
      );
    // a flat floor only thins the solid where the face lies above it
    for (const s of ready) {
      const inSolid = s.col.filter((c) => c.h > -depth + 1e-9);
      // a cut over pieces: the depth counts under each piece, so the solid under each point
      if (s.pieces && s.col.length)
        s.thick = Math.min(...s.col.map((c) => c.far));
      else if (inSolid.length)
        s.thick = Math.min(...inSolid.map((c) => c.far - c.h));
    }
    if (!through)
      for (const s of ready)
        if (depth >= (follow ? s.under : s.thick) - TOL)
          fail(
            "boolean.pieces",
            `${label}: depth ${fmtM(depth)} m goes through the far side; the solid under it is ${fmtM(follow ? s.under : s.thick)} m.`,
            `on ${spec.face} at ${fmtP(s.o)} m`,
            `give depth at most ${fmtM(Math.max(0, (follow ? s.under : s.thick) - 0.0005))} (leaves 0.5 mm), or depth: "through"`,
          );
  }

  // ----- slope that closes the floor -----
  const loop0 = primsToLoop(first.prims);
  const span = Math.max(...bounds2(outlinePoints(first.prims)).size);
  const checkSlope = (sl: number, over: number, what: string, grownBy = 0) => {
    if (!(sl > 0)) return;
    const need = over * Math.tan(rad(sl));
    const can = largestShrink({ ...loop0, offset: grownBy }, need + span);
    if (need >= can - TOL)
      fail(
        "extrude.draft",
        `${label}: ${what} slope ${sl} deg over ${fmtM(over)} m closes the outline (it shrinks ${fmtM(need)} m a side; the outline takes ${fmtM(can)} m).`,
        `outline ${bounds2(outlinePoints(first.prims)).size.map(fmtM).join(" x ")} m`,
        `give slope at most ${r5(deg(Math.atan((can * 0.95) / over))).toFixed(1)}, or a shallower ${raised ? "height" : "depth"}`,
      );
  };
  if (kind === "boss") checkSlope(slope, spec.height! + first.sink, "the");
  else if (kind !== "framed" && kind !== "plate")
    checkSlope(
      slope,
      (through ? first.thickMax : depth) + first.lift,
      "the wall",
    );
  if (kind === "framed") {
    checkSlope(
      spec.rim!.slope_out ?? 0,
      spec.rim!.height + first.sink,
      "the rim's outer",
      spec.rim!.width,
    );
  }

  // ----- build -----
  // check mode: the place and sizes are checked, the body is left as it was
  if (checking()) {
    const text = `${kind} ${id} on ${spec.face}: checked (place and size), not cut (check mode).`;
    replies.set(body, text);
    return { text, names: [] };
  }
  // a through cut off the plane whose far end is its own twin: one hole through both sides
  const hasFar = ready.some((r) => r.far);
  const across =
    !hasFar &&
    ready.length > 1 &&
    through &&
    first.thickMax >= 2 * Math.abs(first.o[0]) - 1e-6;
  if (across && kind !== "framed") {
    ready.splice(1);
    ready[0]!.sfx = "";
  }
  const late: (() => void)[] = [];
  const acrossNotes: string[] = [];
  const piecesCut: string[] = [];
  const names = new Set<string>();
  for (const s of ready) {
    const sfx = s.sfx;
    const cutT = (part: Part) => {
      body.cut(part);
    };
    const joinT = (part: Part) => {
      body.join(part);
    };
    const pocketTool = (
      offset: number,
      d: number,
      roles: (r: string) => string,
      sl = slope,
    ) =>
      tool(cad, id, s, {
        inward: true,
        start: s.lift,
        length: s.lift + d,
        offset,
        slope: sl,
        roles,
      });
    const throughLen = s.thickMax + s.lift + 0.001;
    switch (kind) {
      case "pocket":
      case "slot":
      case "step":
      case "opening": {
        if (follow && !through) {
          cutT(followTool(cad, body, id, s, depth, slope));
        } else if (s.pieces && !through) {
          // one cut per piece, each `depth` under its own piece; the cuts meet at the borders
          const low = Math.min(0, ...s.pieces.map((p) => p.h));
          for (const p of s.pieces) {
            const prism = pocketTool(
              0,
              depth - low + 1e-4,
              sideTo("wall", "floor", "mouth"),
            );
            const slabId = `${id}_piece`;
            const slab = body.faceSlab(
              p.name,
              s.n,
              -depth,
              s.lift - p.h + 2e-3,
              slabId,
            );
            slab.rename((f) => (f.op === slabId ? `${id}:floor${sfx}` : null), {
              merge: true,
            });
            try {
              prism.intersect(slab);
            } catch (e) {
              // a piece the outline only touches at its border (the mesh's tolerance): nothing to cut
              if (/leaves nothing/.test((e as Error).message)) {
                prism.dispose();
                continue;
              }
              throw e;
            }
            try {
              cutT(prism);
            } catch (e) {
              // a sliver where the outline only grazes a piece (a narrow line across a step)
              if ((e as { code?: string }).code === "boolean.miss") {
                prism.dispose();
                continue;
              }
              throw e;
            }
            if (!s.twin) piecesCut.push(p.name);
          }
        } else
          cutT(
            pocketTool(
              0,
              through ? throughLen - s.lift : depth,
              sideTo("wall", "floor", "mouth"),
            ),
          );
        break;
      }
      case "boss": {
        const h = spec.height!;
        const t = tool(cad, id, s, {
          inward: false,
          start: s.sink,
          length: s.sink + h,
          slope,
          roles: sideTo("wall", "top", "base"),
        });
        // a band round an opening: the opening taken out of it (its walls `<id>:inner.<k>`)
        for (const hp of s.holes ?? [])
          t.cut(
            tool(
              cad,
              id,
              { ...s, prims: hp },
              {
                inward: false,
                start: s.sink + 1e-3,
                length: s.sink + h + 2e-3,
                roles: sideTo("inner", "inner_top", "inner_base"),
              },
            ),
          );
        // the section across first, on the whole closed band (no ends to stop at), then the
        // clip to the face cuts it square where the face ends
        if (spec.across) acrossNotes.push(bandAcross(t, id, sfx, spec.across));
        // past the face (off_face): kept to the face, so it ends where the face ends
        if (s.clip) {
          const clipId = `${id}_clip`;
          const slab = body.faceSlab(
            s.clip,
            s.n,
            -(s.sink + s.lift + 1e-3),
            h + s.sink + 1e-3,
            clipId,
          );
          try {
            t.intersect(slab);
          } catch (e) {
            if (!(e instanceof KernelError && e.code === "boolean.empty"))
              throw e;
            // the outline lies wholly where the face it names is not (covered by a feature
            // before it, or past its border): say which face is under it instead
            // the face most of the outline's points stand on (a ring's centre is open)
            const votes = new Map<string, number>();
            for (const q of [[0, 0] as V2, ...outlinePoints(s.prims)]) {
              const P = add(
                add(s.o, scale(s.x, q[0] * 0.98)),
                scale(s.y, q[1] * 0.98),
              );
              const u = hull.ray(
                add(P, scale(s.n, BIG)),
                scale(s.n, -1),
                null,
              )[0];
              if (!u) continue;
              const nm = mesh.regions[u.region]!.name;
              votes.set(nm, (votes.get(nm) ?? 0) + 1);
            }
            const there =
              [...votes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
            fail(
              "section.plane",
              `${label}: kept to face "${spec.face}" (off_face), nothing of its outline stays: the outline lies wholly off what is left of that face${there ? `; at its centre the part's face is "${there}"` : ""}.`,
              `centre ${fmtP(s.o)} m`,
              there
                ? `name face "${there}" (the feature stands on it), or leave off_face out`
                : "move the outline onto the face, or leave off_face out",
            );
          }
          t.rename((f) => (f.op === clipId ? `${id}:end${sfx}` : null), {
            merge: true,
          });
        }
        joinT(t);
        break;
      }
      case "panel": {
        const gap =
          spec.gap ?? Math.min(...bounds2(outlinePoints(s.prims)).size) / 8;
        const inset = spec.inset ?? depth / 2;
        if (!(inset > 0 && inset < depth))
          fail(
            "extrude.zero",
            `${label}: inset ${fmtM(inset)} m must lie between 0 and the depth ${fmtM(depth)} m.`,
            "",
            `give inset: ${fmtM(depth / 2)}`,
          );
        const g2 = bounds2(outlinePoints(s.prims)).size;
        const inner = insetOutline(spec.outline!, spec.corner ?? 0, gap);
        if (!inner || !(gap < Math.min(g2[0], g2[1]) / 2 - TOL))
          fail(
            "section.offset",
            `${label}: a gap of ${fmtM(gap)} m leaves no panel inside the ${fmtM(g2[0])} x ${fmtM(g2[1])} m outline.`,
            "",
            `give gap at most ${fmtM(Math.min(g2[0], g2[1]) * 0.4)}`,
          );
        let ip = shapeOf!(inner!.spec, inner!.corner);
        if (s.twin) ip = transformPrims(ip, 0, true, false);
        cutT(pocketTool(0, depth, sideTo("wall", "floor", "mouth")));
        // the panel stands on the floor (flat at the floor's depth)
        const floorSite = {
          ...s,
          o: add(s.o, scale(s.n, -depth)),
          sfx,
          prims: ip,
        };
        joinT(
          tool(cad, id, floorSite, {
            inward: false,
            start: s.sink,
            length: s.sink + depth - inset,
            slope: slope ? Math.min(slope, 45) : 0,
            roles: sideTo("panel", "top", "base"),
          }),
        );
        break;
      }
      case "plate": {
        const gap = spec.gap!;
        cutT(pocketTool(gap, depth, sideTo("wall", "floor", "mouth"), 0));
        const floorSite = { ...s, o: add(s.o, scale(s.n, -depth)), sfx };
        joinT(
          tool(cad, id, floorSite, {
            inward: false,
            start: s.sink,
            length: s.sink + depth + spec.height!,
            slope,
            roles: sideTo("plate", "top", "base"),
          }),
        );
        break;
      }
      case "framed": {
        const rim = spec.rim!;
        const rh = rim.height;
        if (rh > 0)
          joinT(
            tool(cad, id, s, {
              inward: false,
              // its foot goes below the inner slope, so the slope never meets it
              start: Math.max(s.sink, (rim.depth ?? 0) + s.sink),
              length: Math.max(s.sink, (rim.depth ?? 0) + s.sink) + rh,
              offset: rim.width,
              slope: rim.slope_out ?? 0,
              roles: sideTo("rim.out", "rim", "base"),
            }),
          );
        const top: Site = { ...s, lift: rh + EPS };
        const si = rim.slope_in ?? 0;
        const ld = rim.depth ?? 0;
        if (si > 0 && rh + ld > 0) {
          cutT(
            tool(cad, id, top, {
              inward: true,
              start: top.lift,
              // reaches the opening's outline at ld under the face, a little past it into the bore
              length: top.lift + ld + 5e-4,
              offset: ld * Math.tan(rad(si)),
              slope: si,
              roles: sideTo("rim.in", "rim.ledge", "mouth"),
            }),
          );
        }
        // across the plane the one bore runs past the twin's frame too: that rim stands rh
        // proud of the far face (on the twin's own lift), so the bore's end goes past its top
        // (a frame on both faces: the same past the far frame)
        const farRise =
          across || hasFar
            ? rh + Math.max(...ready.map((r) => r.lift)) + EPS
            : 0;
        // the far frame of a frame on both faces: its rim only; the near bore opens it
        if (s.far) break;
        const bore = () =>
          cutT(
            tool(cad, id, across ? acrossSite(top) : top, {
              inward: true,
              start: top.lift,
              length: through
                ? top.lift + throughLen + farRise
                : top.lift + depth,
              roles: sideTo("wall", "floor", "mouth"),
            }),
          );
        // across the plane (or framed on both faces): one bore, after both frames
        if (!across && !hasFar) bore();
        else if (!s.twin) late.push(bore);
        break;
      }
    }
  }
  for (const f of late) f();
  // through means through: a ray through the opening (from over the near frame to past the far
  // side and anything raised on it) meets nothing of the part; a skin left across it is refused
  if (cuts && through) {
    const rise = kind === "framed" ? spec.rim!.height : 0;
    openCheck(cad, body, label, ready, rise, across);
  }
  for (const n of body.names())
    if (n.startsWith(`${id}:`)) names.add(n.replace(/#\d+$/, ""));

  // ----- the reply -----
  const meas = body.measure();
  const d = sub(first.o, host.frame.origin);
  const a = dot(d, host.frame.across);
  const u = dot(d, host.frame.up);
  const word = (v: Vec3, k: number) =>
    `${fmtM(Math.abs(k))} m toward ${describeDirection(scale(v, k < 0 ? -1 : 1))}`;
  const where =
    Math.hypot(a, u) < 5e-7
      ? "at its centre"
      : [
          Math.abs(a) >= 5e-7 ? word(host.frame.across, a) : "",
          Math.abs(u) >= 5e-7 ? word(host.frame.up, u) : "",
        ]
          .filter(Boolean)
          .join(" and ") + " from its centre";
  const g = bounds2(outlinePoints(first.prims)).size;
  const sizeText =
    kind === "step"
      ? `${fmtM(spec.width!)} m wide along ${spec.edge}`
      : `${fmtM(g[0])} x ${fmtM(g[1])} m`;
  const how = cuts
    ? through
      ? "through"
      : `${r5(depth)} m deep`
    : `${r5(spec.height!)} m high`;
  const extra = [
    slope ? `walls ${slope} deg` : "",
    kind === "plate"
      ? `${fmtM(spec.height!)} m high, gap ${fmtM(spec.gap!)} m`
      : "",
    kind === "framed"
      ? `rim ${fmtM(spec.rim!.width)} m wide, ${fmtM(spec.rim!.height)} m high`
      : "",
    across ? "one opening through both sides" : "",
    cuts && through ? "open (a ray through it meets nothing)" : "",
    kind === "boss" && bandHoles ? "a band round the opening" : "",
    acrossNotes[0] ?? "",
    piecesCut.length
      ? `over ${new Set(piecesCut).size} pieces of the side at their own heights (${[...new Set(piecesCut)].join(", ")}${ready.length > 1 ? ", and the twin's" : ""}), each ${r5(depth)} m deep under its piece`
      : "",
    !host.planar
      ? follow && !through
        ? "floor follows the face"
        : cuts
          ? "floor flat"
          : "on a curved face"
      : "",
  ].filter(Boolean);
  const under =
    cuts && !through
      ? `; ${fmtM(Math.min(...ready.map((s) => (follow ? s.under : s.thick))) - depth)} m left under it`
      : "";
  const twin = hasFar
    ? `; framed on both faces (the far frame ${id}:*.far on "${spec.face}"'s opposite face)`
    : ready.length > 1
      ? `; mirrored (${id}:*${first.sfx} and ${id}:*${ready[1]!.sfx})`
      : "";
  const text = `${kind} ${id} on ${spec.face} ${where}, faces ${describeDirection(first.n)}: ${sizeText}, ${how}${extra.length ? `, ${extra.join(", ")}` : ""}${under}${twin}${recessNote ? `; ${recessNote}` : ""}${offNotes.length ? `; ${offNotes.join("; ")}` : ""}${roundLine ? `; ${roundLine}` : ""}${names.size ? `; ${facesLine(names, id)}` : ""}; ${meas.closed ? "closed" : "NOT closed"}, ${meas.faces} faces.`;
  replies.set(body, text);
  return { text, names: [...names].sort() };
}

/**
 * A section across a raised band: its top edges along the band (to the walls and the
 * opening's walls, not the clipped ends) rounded or chamfered on the tool before it joins.
 * A size the library refuses is halved down to an eighth; the reply says the size used.
 */
function bandAcross(
  t: Part,
  id: string,
  sfx: string,
  a: { round?: number; chamfer?: number },
): string {
  const round = a.round ?? 0;
  const kindWord = round > 0 ? "round" : "chamfer";
  const size = round > 0 ? round : (a.chamfer ?? 0);
  if (!(size > 0))
    fail(
      "finish.none",
      `boss "${id}": across needs round or chamfer in metres.`,
      `across ${JSON.stringify(a)}`,
      "give across: { round: 0.0008 } or { chamfer: 0.0005 }",
    );
  const top = `${id}:top${sfx}`;
  const names = t
    .edges({ of: top })
    .items.filter((e) =>
      e.faces.every(
        (f) => !f.startsWith(`${id}:end`) && !f.startsWith(`${id}:base`),
      ),
    )
    .map((e) => e.name);
  if (!names.length)
    fail(
      "finish.none",
      `boss "${id}": no top edge for the across ${kindWord}.`,
      `faces ${t.names().join(", ")}`,
      "leave across out",
    );
  const opId = `${id}_across`;
  let used = 0;
  let last: unknown = null;
  for (let k = 0; k < 4 && !used; k++) {
    const v = size / 2 ** k;
    try {
      // a refused finish leaves the part as it was
      if (round > 0)
        t.fillet({ id: opId, edges: { names }, radius: v, ask: true });
      else t.chamfer({ id: opId, edges: { names }, distance: v, ask: true });
      used = v;
    } catch (e) {
      last = e;
    }
  }
  if (used)
    t.rename((f) => (f.op === opId ? `${id}:across${sfx}` : null), {
      merge: true,
    });
  if (!used)
    fail(
      "finish.size",
      `boss "${id}": the library refused the across ${kindWord} of ${fmtSmall(size)} m and every half down to ${fmtSmall(size / 8)} m.`,
      `${names.length} top edge(s); ${(last as Error)?.message?.split(".")[0] ?? ""}`,
      `give a smaller ${kindWord} (under half the band's width and its height), or leave across out`,
    );
  return `${kindWord} ${fmtSmall(used)} m across the band${used < size ? ` (${fmtSmall(size)} m refused)` : ""}`;
}

/**
 * A picture point (`offset_from` with `view: "<plain view>"`) carried along that view's
 * direction onto the host face: on a face that is not parallel to the picture (a bevel), the
 * point lands where the picture shows it, not where the face's own normal would take it.
 */
function viewCarried(
  r: Relation,
  hull: Hull,
  hostSet: Set<number>,
  host: FaceInfo,
  BIG: number,
): Relation {
  const v = (r as { view?: unknown }).view;
  if (r.rel !== "offset_from" || typeof v !== "string") return r;
  const fr = (PLANES as Record<string, { normal: number[] } | undefined>)[v];
  if (!fr)
    fail(
      "query.name",
      `offset_from: view "${v}" is not a plain view.`,
      "",
      "give view: front, back, left, right, top or bottom (the view of the picture the point was read from)",
    );
  const n = fr!.normal as Vec3;
  const P = (r as { point: Vec3 }).point;
  const h = hull.ray(add(P, scale(n, BIG)), scale(n, -1), hostSet)[0];
  let Q: Vec3;
  if (h) Q = add(add(P, scale(n, BIG)), scale(n, -h.t));
  else {
    // past the face's border: its plane
    const d = dot(n, host.normal);
    if (Math.abs(d) < 1e-6)
      fail(
        "section.plane",
        `offset_from ${fmtP(P)} m seen from the ${v}: the face "${host.name}" is edge-on in that view.`,
        "",
        "read the point off a picture that sees the face, or give the point on the face",
      );
    const t = dot(sub(host.frame.origin, P), host.normal) / d;
    Q = add(P, scale(n, t));
  }
  const { view: _v, ...rest } = r as Relation & { view?: string };
  return { ...rest, point: Q } as Relation;
}

function shiftPrims(prims: Prim[], c: V2): Prim[] {
  const f = (p: V2): V2 => [p[0] - c[0], p[1] - c[1]];
  return prims.map((p) =>
    p.kind === "line"
      ? { ...p, a: f(p.a), b: f(p.b) }
      : p.kind === "arc"
        ? { ...p, a: f(p.a), b: f(p.b), m: f(p.m), c: f(p.c) }
        : { ...p, c: f(p.c) },
  );
}

/** A pocket whose floor stays `depth` under a curved face: the prism less the body shrunk by `depth`. */
function followTool(
  cad: Cad,
  body: Part,
  id: string,
  s: Site,
  depth: number,
  slope: number,
): Part {
  const prism = tool(cad, id, s, {
    inward: true,
    start: s.lift,
    length: s.lift + Math.min(s.thick - 1e-4, depth + s.sink + depth),
    slope,
    roles: sideTo("wall", "floor", "mouth"),
  });
  const shellId = `${id}_follow`;
  let inner: Part;
  try {
    // the shell opens through the face farthest from the feature (the library refuses a closed void)
    const far = body
      .faces({})
      .items.filter((f) => f.planar)
      .sort(
        (a, b) =>
          Math.hypot(...sub(b.centre, s.o)) - Math.hypot(...sub(a.centre, s.o)),
      )[0];
    if (!far) throw new Error("no flat face to open the shell through.");
    inner = body
      .copy()
      .shell({ id: shellId, thickness: depth, open: [far.name] });
    // the skin under the outline: prism and skin in common
    prism.intersect(inner);
  } catch (e) {
    prism.dispose();
    fail(
      "shell.thick",
      `${id}: a floor that follows the face needs the body shrunk by ${fmtM(depth)} m, and that failed (${(e as Error).message.split(".")[0]}).`,
      `on ${s.o.map(fmtM).join(", ")} m`,
      'say floor: "flat"',
    );
  }
  prism.rename((f) => (f.op === shellId ? `${id}:floor${s.sfx}` : null), {
    merge: true,
  });
  return prism;
}

/**
 * `label: true` on a plate, boss or panel: its top face becomes `<id>:label` (`.left` / `.right`
 * on a mirrored pair), a region kept for lettering. The lettering itself is a later phase.
 */
function labelTop(p: Part, id: string): void {
  let n = 0;
  p.rename(
    (f) => {
      if (f.op !== id) return null;
      const m =
        /^(top|panel\.top|plate\.top)(\.left|\.right)?(#\d+)?$/.exec(f.role) ??
        (/^top/.test(f.role) ? [f.role, "top", ""] : null);
      if (!m) return null;
      n++;
      return `${id}:label${m[2] ?? ""}`;
    },
    { merge: true },
  );
  const r = replies.get(p) ?? "";
  replies.set(
    p,
    `${r}${r ? " " : ""}Label region: "${id}:label" (${n} face${n === 1 ? "" : "s"}) is kept flat for lettering; the lettering itself is a later phase.`,
  );
}

// ---------- recipe steps ----------

/**
 * The feature kinds for a document evaluator (pattern of `placeKind`): each takes input 0 (the
 * body) and its params as a `FeatureSpec`, works on a copy, and reports every face name.
 */
export function featureKinds(
  cad: Cad,
): Record<FeatureKind, (a: EvalArgs<Part>) => EvalOutput<Part>> {
  const one = (kind: FeatureKind) => (a: EvalArgs<Part>) => {
    const src = a.inputs[0]?.value;
    if (!(src instanceof Part))
      throw new FeatureError(
        "library",
        `${kind} "${a.op.id}" needs input 0 to be an exact body.`,
        `inputs ${JSON.stringify(a.op.inputs)}`,
        `give inputs: ["<body op>"]`,
      );
    const p = src.copy();
    const spec = a.params as unknown as FeatureSpec & { label?: boolean };
    try {
      applyFeature(cad, p, a.op.id, kind, spec);
      if (
        spec.label &&
        (kind === "plate" || kind === "boss" || kind === "panel")
      )
        labelTop(p, a.op.id);
    } catch (e) {
      p.dispose();
      throw e;
    }
    return { value: p, names: [...new Set(p.names())] };
  };
  return Object.fromEntries(FEATURE_KINDS.map((k) => [k, one(k)])) as Record<
    FeatureKind,
    (a: EvalArgs<Part>) => EvalOutput<Part>
  >;
}
