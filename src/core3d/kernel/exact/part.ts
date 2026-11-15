// Exact part: the interface every exact solid is built through. Sections become solids
// (extrude, revolve, loft, sweep), solids are shelled, cut, joined and intersected, edges
// are chamfered and filleted. Every face carries the id of the operation that made it and a
// role; every edge is named by the two faces it lies between. Names come from the library's
// own history (method proved in phase 0); a face history leaves unnamed is matched by
// geometry. A face a cut splits keeps its name on every piece, plus a piece index.
//
// Roles: `side.<segment>` (made by a section segment), `cap.start`, `cap.end`; a cut tool's
// faces become `wall.<segment>`, `floor` (its far end), `mouth` (its near end);
// `chamfer[<edge>]`, `fillet[<edge>]`; a shell's `inner[<face>]` and `rim[<face>]`.
//
// Pieces: when several faces share one name, each gets `#<k>`, ordered by its centre along
// the face's own frame (planes: x = xDirFor(normal), then y = normal x x; curved faces:
// world x, then y, then z), positions rounded to 10 micrometres.
//
// Memory: every part owns a scope; `dispose()` frees every library object it made.

import { CadError } from "../../backends/cad.ts";
import type {
  Cad,
  EdgeInfo,
  FaceInfo,
  Frame,
  History,
  Scope,
  ShapeRef,
  Vec3,
} from "../../backends/cad.ts";
import {
  KernelError,
  fmt,
  fmtP,
  isLibraryThrow,
  libraryLost,
  translate,
  unknownName,
} from "./errors.ts";
import {
  cross3,
  distanceToPrim,
  edges3,
  loopPolygon,
  resolveSection,
  signedArea,
  samples,
  to2,
  to3,
  xDirFor,
} from "./section.ts";
import type { Prim, ResolvedSection, SectionSpec, V2 } from "./section.ts";
import { offsetPrimsMatched } from "./loop-clean.ts";
import {
  filterEdges,
  filterFaces,
  glob,
  nearbyEdges,
  nearbyFaces,
  withoutOp,
} from "./query.ts";
import type {
  EdgeItem,
  EdgeQuery,
  FaceItem,
  FaceQuery,
  QueryResult,
} from "./query.ts";

export interface FaceName {
  op: string;
  role: string;
  via: "history" | "geometry";
}

/** A part as plain data, for another library instance (see `Part.pack`). */
export interface PackedPart {
  id: string;
  bytes: Uint8Array;
  /** Face names in the shape's face order. */
  names: (FaceName | null)[];
  fine: [string, string][];
  log: OpRecord[];
  /** A union's separate bodies (see `Part.group`). */
  separate?: boolean;
  /** Each face's piece and piece count, in face order (unpack then measures no face). */
  pieces?: [number, number][];
}

interface FaceRec {
  face: ShapeRef;
  name: FaceName | null;
  piece: number;
  pieces: number;
}

export type OpKind =
  | "extrude"
  | "revolve"
  | "loft"
  | "sweep"
  | "shell"
  | "cut"
  | "join"
  | "intersect"
  | "chamfer"
  | "fillet"
  | "rename"
  | "transform"
  | "mirror";

/** One face as a rename function sees it. */
export interface RenameFace {
  /** Index in the library's face order (as `names()`). */
  index: number;
  op: string;
  role: string;
  /** `<op>:<role>`, without a piece index. */
  name: string;
  /** How the face got its name: from the library's history or matched by geometry. */
  via: "history" | "geometry";
}

/** One edge of a finish set: its name and its size (chamfer distance or fillet radius), metres. */
export interface FinishEdge {
  edge: string;
  size: number;
}

/** Where a point lands on a named face: the point on the face and the face's outward normal there. */
export interface OnFace {
  point: Vec3;
  normal: Vec3;
}

/**
 * New roles by full name (`body:cap.end`) or by role (`cap.end`, every face with that role);
 * or a function returning a new role (or `<op>:<role>` to change the op too), null to keep.
 */
export type RenameSpec =
  Record<string, string> | ((face: RenameFace) => string | null);

/** A rigid motion: `turn` in degrees about X, then Y, then Z (around `about`, default the origin), then `move` in metres. */
export interface Motion {
  move?: Vec3;
  turn?: Vec3;
  about?: Vec3;
}

/** A mirror plane: `x` is the plane X = 0 (normal along X), likewise `y`, `z`; or any plane by a point and a normal. */
export type MirrorPlane = "x" | "y" | "z" | { normal: Vec3; point?: Vec3 };

export interface Bounds {
  min: Vec3;
  max: Vec3;
  size: Vec3;
}

export interface OpRecord {
  op: string;
  kind: OpKind;
  ms: number;
  faces: number;
  unnamed: number;
}

export interface PathSpec {
  start: Vec3;
  segments: ({ to: Vec3 } | { to: Vec3; through: Vec3 })[];
}

export interface PartMeasure {
  bounds: { min: Vec3; max: Vec3; size: Vec3 };
  /** Cubic metres. */
  volume: number;
  faces: number;
  edges: number;
  solids: number;
  /** A valid closed solid. */
  closed: boolean;
}

export interface FaceMeasure {
  name: string;
  planar: boolean;
  normal: Vec3;
  area: number;
  centre: Vec3;
}

export interface EdgeMeasure {
  name: string;
  length: number;
  kind: "line" | "arc" | "curve";
  radius?: number;
}

export interface TooShort {
  edge: string;
  at: Vec3;
  length: number;
  /** Largest finish size this edge allows by its faces, metres. */
  allows: number;
  /** Middle of the edge of one of its faces that sets the limit (absent when nothing does). */
  near?: Vec3;
}

/** A refused chamfer or fillet: the edges that are too short and the largest size that works. */
export class FinishError extends KernelError {
  readonly tooShort: TooShort[];
  readonly largestWorking: number | null;
  constructor(
    cause: string,
    place: string,
    retry: string,
    tooShort: TooShort[],
    largest: number | null,
  ) {
    super("finish.size", cause, place, retry);
    this.tooShort = tooShort;
    this.largestWorking = largest;
  }
}

const SAME_POINT = 1e-6;
/** Two edge ends this close are one corner when sizing a finish (library tolerance is 1e-7 to a few um). */
const END_POINT = 1e-5;
/** The fuzzy value (m) a one-call join is tried again with when the plain call fails. */
const JOIN_FUZZY = 1e-7;
/**
 * The largest vertex tolerance (m) a finish of size `size` may leave on the faces it makes or
 * changes: half its size, at least 10 um. Above it the library has bridged a gap it could not
 * close with the tolerance.
 */
export function looseLimit(size: number): number {
  return Math.max(1e-5, 0.5 * size);
}
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const dist = (a: Vec3, b: Vec3) =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const addv = (a: Vec3, b: Vec3, k = 1): Vec3 => [
  a[0] + b[0] * k,
  a[1] + b[1] * k,
  a[2] + b[2] * k,
];
/** Surfaces the library meshes coarser than asked (see `Part.mesh`). */
const FREE_FORM = new Set([
  "BEZIER_SURFACE",
  "BSPLINE_SURFACE",
  "OFFSET_SURFACE",
  "OTHER_SURFACE",
]);
const normv = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const round5 = (v: number) => Math.round(v * 1e5);
const nameText = (n: FaceName) => `${n.op}:${n.role}`;

/** Index of faces for "which face is this" lookups. */
class FaceIndex {
  readonly faces: ShapeRef[];
  private readonly buckets = new Map<number, number[]>();
  private readonly cad: Cad;
  constructor(cad: Cad, faces: ShapeRef[]) {
    this.cad = cad;
    this.faces = faces;
    faces.forEach((f, i) => {
      const h = cad.hash(f);
      const b = this.buckets.get(h);
      if (b) b.push(i);
      else this.buckets.set(h, [i]);
    });
  }
  find(f: ShapeRef): number {
    for (const i of this.buckets.get(this.cad.hash(f)) ?? [])
      if (this.cad.same(this.faces[i], f)) return i;
    return -1;
  }
}

interface Source {
  face: ShapeRef;
  name: FaceName;
}

const CUT_ROLE = (role: string): string => {
  if (role.startsWith("side.")) return "wall." + role.slice(5);
  if (role === "cap.end") return "floor";
  if (role === "cap.start") return "mouth";
  return role;
};

export class Part {
  readonly cad: Cad;
  readonly id: string;
  shape: ShapeRef;
  readonly log: OpRecord[] = [];
  /**
   * Operations that made fine detail (texture cells, knurl, teeth, rings): op id (faces
   * `<op>:...` and copies `<op>.<k>:...`) to its kind. Kept through copies, cuts, joins and
   * moves, so a finish can leave their edges out.
   */
  readonly fine = new Map<string, string>();
  /**
   * The part is a union's separate bodies (`Part.group`): a cut or a join works on the bodies
   * it reaches, each alone. A part a cut split in two is not.
   */
  separate = false;
  readonly scope: Scope;
  private recs: FaceRec[];
  private faceCache: FaceItem[] | null = null;
  private edgeCache: {
    items: EdgeItem[];
    refs: ShapeRef[];
    faceIdx: number[][];
  } | null = null;
  // library measures of faces and edges, kept while the face or edge is unchanged: a finish
  // or a cut changes a few faces of many, and every face measure costs a mesh of the face
  private faceInfos = new Map<number, { face: ShapeRef; info: FaceInfo }[]>();
  private edgeInfos = new Map<number, { edge: ShapeRef; info: EdgeInfo }[]>();
  private faceEdges = new Map<
    number,
    { face: ShapeRef; edges: ShapeRef[] }[]
  >();

  private constructor(
    cad: Cad,
    id: string,
    scope: Scope,
    shape: ShapeRef,
    recs: FaceRec[],
    pieces = true,
  ) {
    this.cad = cad;
    this.id = id;
    this.scope = scope;
    this.shape = shape;
    this.recs = recs;
    // every read of the library made by these runs inside this part's scope, so dispose() frees it
    const self = this as unknown as Record<
      string,
      (...args: unknown[]) => unknown
    >;
    for (const k of [
      "faceItems",
      "edgeTable",
      "fillConvexity",
      "limitsOf",
      "measure",
      "assignPieces",
    ]) {
      const fn = self[k];
      self[k] = (...args: unknown[]) => scope.run(() => fn.apply(this, args));
    }
    if (pieces) this.assignPieces();
  }

  // ---------- constructors ----------

  /** Extrude a section along its plane normal: `distance` forward, or [back, forward]; `draft` in degrees narrows it (forward only). */
  static extrude(
    cad: Cad,
    a: {
      id: string;
      section: SectionSpec;
      distance: number | [number, number];
      draft?: number;
    },
    on?: Part,
  ): Part {
    const t = performance.now();
    const scope = cad.scope();
    const [back, fwd] =
      typeof a.distance === "number" ? [0, a.distance] : a.distance;
    if (Math.abs(back + fwd) < SAME_POINT)
      throw new KernelError(
        "extrude.zero",
        `Extrude "${a.id}" has zero length.`,
        `distance ${JSON.stringify(a.distance)} m`,
        `give a distance, for example extrude({ id: "${a.id}", distance: 0.01 })`,
      );
    if (a.draft && back !== 0)
      throw new KernelError(
        "extrude.draft",
        `Extrude "${a.id}" has a draft and goes both ways.`,
        `distance [${fmt(back)}, ${fmt(fwd)}] m`,
        "extrude one way with the draft, then join a second extrude for the other side",
      );
    const sec = resolveOn(a.section, on);
    if (a.draft) {
      const shrink = -Math.abs(fwd) * Math.tan((a.draft * Math.PI) / 180);
      if (sec.loops.length > 1)
        throw new KernelError(
          "extrude.draft",
          `A drafted extrude takes a section without holes.`,
          `extrude "${a.id}"`,
          "cut the holes after the extrude",
        );
      let top: ResolvedSection | null = null;
      let firstError: KernelError | null = null;
      try {
        top = resolveSection(
          {
            ...a.section,
            offset: (("offset" in a.section && a.section.offset) || 0) + shrink,
          } as SectionSpec,
          sec.frame,
        );
        // a ruled draft pairs each side with its offset; a changed count cannot be paired
        if (top.loops[0].length !== sec.loops[0].length) top = null;
      } catch (e) {
        firstError = new KernelError(
          "extrude.draft",
          `Draft ${fmt(a.draft)} degrees over ${fmt(fwd)} m closes the outline of "${a.id}".`,
          (e as KernelError).place ?? "",
          "use a smaller draft or a shorter distance",
        );
      }
      // our own offset with mitred corners keeps one side per side (traced loops with short
      // sides and almost tangent joints, where the library's offset adds or drops sides)
      const own = offsetPrimsMatched(sec.loops[0], shrink);
      const tops: ResolvedSection[] = [];
      if (top) tops.push(top);
      if (own) tops.push({ frame: sec.frame, loops: [own] });
      if (!tops.length)
        throw (
          firstError ??
          new KernelError(
            "extrude.draft",
            `Draft ${fmt(a.draft)} degrees over ${fmt(fwd)} m removes a side of the outline of "${a.id}".`,
            `extrude "${a.id}"`,
            "use a smaller draft or a shorter distance, or merge the shortest sides",
          )
        );
      return scope.run(() => {
        const w0 = cad.wire(edges3(sec.frame, sec.loops[0]));
        let built: ReturnType<Cad["loft"]> | null = null;
        let w1: ShapeRef | null = null;
        let err: unknown = null;
        let used: ResolvedSection | null = null;
        for (const tp of tops) {
          try {
            w1 = cad.wire(edges3(tp.frame, tp.loops[0], fwd));
            const b = wrap(
              () => cad.loft([w0, w1!], true),
              "extrude",
              a.id,
              `the library refused the sloped walls (draft ${fmt(a.draft ?? 0)} degrees); try half the slope, or slope 0 (straight walls), which always builds`,
            );
            if (validOf(cad, b.solid)) {
              built = b;
              used = tp;
              break;
            }
            err = new KernelError(
              "extrude.draft",
              `Draft ${fmt(a.draft ?? 0)} degrees on "${a.id}" made an invalid solid.`,
              `extrude "${a.id}"`,
              "try half the slope, or slope 0 (straight walls)",
            );
          } catch (e) {
            err = e;
          }
        }
        if (!built || !w1) throw err;
        const names = nameSides(
          cad,
          built,
          [
            { edges: cad.edges(w0), frame: sec.frame, loops: sec.loops },
            { edges: cad.edges(w1), frame: used!.frame, loops: used!.loops },
          ],
          a.id,
        );
        return Part.finishNew(
          cad,
          a.id,
          scope,
          built.solid,
          names,
          "extrude",
          t,
        );
      });
    }
    return scope.run(() => {
      const face = Part.faceOf(cad, sec, -back);
      const n = sec.frame.normal;
      const built = wrap(
        () =>
          cad.extrudeFace(face, [
            n[0] * (back + fwd),
            n[1] * (back + fwd),
            n[2] * (back + fwd),
          ]),
        "extrude",
        a.id,
        "check the section",
      );
      const names = nameSides(
        cad,
        built,
        [{ edges: cad.edges(face), frame: sec.frame, loops: sec.loops }],
        a.id,
      );
      return Part.finishNew(cad, a.id, scope, built.solid, names, "extrude", t);
    });
  }

  /** Revolve a section around an axis in its plane (`x`, `y`, or through a point along a direction), `angle` degrees (default 360). */
  static revolve(
    cad: Cad,
    a: {
      id: string;
      section: SectionSpec;
      axis: "x" | "y" | { through: V2; dir: V2 };
      angle?: number;
    },
    on?: Part,
  ): Part {
    const t = performance.now();
    const scope = cad.scope();
    const sec = resolveOn(a.section, on);
    const ax =
      a.axis === "x"
        ? { through: [0, 0] as V2, dir: [1, 0] as V2 }
        : a.axis === "y"
          ? { through: [0, 0] as V2, dir: [0, 1] as V2 }
          : a.axis;
    // the section must stay on one side of the axis
    const side = (p: V2) =>
      (p[0] - ax.through[0]) * ax.dir[1] - (p[1] - ax.through[1]) * ax.dir[0];
    let sign = 0;
    for (const loop of sec.loops)
      for (const prim of loop)
        for (const p of samples(prim)) {
          const s = side(p);
          if (Math.abs(s) < 1e-9) continue;
          if (sign && Math.sign(s) !== sign)
            throw new KernelError(
              "revolve.axis",
              `Revolve "${a.id}": segment "${prim.name}" crosses the axis.`,
              `near ${fmtP(p)} m in the section plane; axis through ${fmtP(ax.through)} along ${fmtP(ax.dir)}`,
              "draw the section on one side of the axis (it may touch it)",
            );
          sign = Math.sign(s);
        }
    const angle = ((a.angle ?? 360) * Math.PI) / 180;
    return scope.run(() => {
      const face = Part.faceOf(cad, sec, 0);
      const p0 = to3(sec.frame, ax.through);
      const p1 = to3(sec.frame, [
        ax.through[0] + ax.dir[0],
        ax.through[1] + ax.dir[1],
      ]);
      const built = wrap(
        () => cad.revolveFace(face, p0, normv(addv(p1, p0, -1)), angle),
        "revolve",
        a.id,
        "check the axis and angle",
      );
      const names = nameSides(
        cad,
        built,
        [{ edges: cad.edges(face), frame: sec.frame, loops: sec.loops }],
        a.id,
      );
      return Part.finishNew(cad, a.id, scope, built.solid, names, "revolve", t);
    });
  }

  /** A body through two or more sections, in order. Side faces are named after the first section's segments. */
  static loft(
    cad: Cad,
    a: { id: string; sections: SectionSpec[]; ruled?: boolean },
    on?: Part,
  ): Part {
    const t = performance.now();
    if (a.sections.length < 2)
      throw new KernelError(
        "loft.sections",
        `Loft "${a.id}" needs at least two sections; it has ${a.sections.length}.`,
        `loft "${a.id}"`,
        "add a second section in another plane",
      );
    const secs = a.sections.map((s) => resolveOn(s, on));
    secs.forEach((s, i) => {
      if (s.loops.length > 1)
        throw new KernelError(
          "loft.sections",
          `Loft "${a.id}": section ${i} has holes.`,
          `section ${i}`,
          "loft the outline, then cut the hole through the body",
        );
    });
    const scope = cad.scope();
    return scope.run(() => {
      const wires = secs.map((s) => cad.wire(edges3(s.frame, s.loops[0])));
      const built = wrap(
        () => cad.loft(wires, a.ruled ?? false),
        "loft",
        a.id,
        "give every section the same number of segments, drawn in the same direction and starting at matching corners",
        "loft.sections",
      );
      const names = nameSides(
        cad,
        built,
        secs.map((s, i) => ({
          edges: cad.edges(wires[i]),
          frame: s.frame,
          loops: s.loops,
        })),
        a.id,
      );
      return Part.finishNew(cad, a.id, scope, built.solid, names, "loft", t);
    });
  }

  /** Sweep a section along a path of lines and arcs. Without a plane, the section is drawn square to the path at its start. */
  static sweep(
    cad: Cad,
    a: { id: string; section: SectionSpec; path: PathSpec },
    on?: Part,
  ): Part {
    const t = performance.now();
    const pts = [a.path.start, ...a.path.segments.map((s) => s.to)];
    for (let i = 1; i < pts.length; i++)
      if (dist(pts[i - 1], pts[i]) < SAME_POINT)
        throw new KernelError(
          "sweep.path",
          `Sweep "${a.id}": path segment ${i - 1} has zero length.`,
          `at ${fmtP(pts[i])} m`,
          "remove the segment or move its end",
        );
    if (!a.path.segments.length)
      throw new KernelError(
        "sweep.path",
        `Sweep "${a.id}" has an empty path.`,
        `start ${fmtP(a.path.start)} m`,
        "add a path segment",
      );
    const s0 = a.path.segments[0];
    const tan0 =
      "through" in s0
        ? arcStartTangent(a.path.start, s0.through, s0.to)
        : normv(addv(s0.to, a.path.start, -1));
    const explicit = a.section.plane || a.section.frame || a.section.on;
    const frame: Frame | undefined = explicit
      ? undefined
      : { origin: a.path.start, normal: tan0, xDir: xDirFor(tan0) };
    const sec = frame
      ? resolveSection(a.section, frame)
      : resolveOn(a.section, on);
    const scope = cad.scope();
    return scope.run(() => {
      const spine = wrap(
        () =>
          cad.wire(
            a.path.segments.map((s, i) =>
              "through" in s
                ? { kind: "arc" as const, a: pts[i], m: s.through, b: s.to }
                : { kind: "line" as const, a: pts[i], b: s.to },
            ),
          ),
        "sweep",
        a.id,
        "join the path segments end to end",
        "sweep.path",
      );
      const face = Part.faceOf(cad, sec, 0);
      const built = wrap(
        () => cad.pipe(spine, face),
        "sweep",
        a.id,
        "use a path whose bends are larger than the section",
        "sweep.path",
      );
      const names = nameSides(
        cad,
        built,
        [{ edges: cad.edges(face), frame: sec.frame, loops: sec.loops }],
        a.id,
      );
      return Part.finishNew(cad, a.id, scope, built.solid, names, "sweep", t);
    });
  }

  /**
   * A prism from one closed loop of exact curves drawn in `frame` (x, y), from `lift` along the
   * frame normal over `depth`. Each piece is a line (two poles) or a B-spline (poles, knots,
   * multiplicities, degree), so a smooth outline makes one smooth side face per piece. Side
   * faces are `side.<name>`, the two ends `cap.start` and `cap.end`.
   */
  static curvePrism(
    cad: Cad,
    a: {
      id: string;
      frame: Frame;
      loop: CurvePiece[];
      lift: number;
      depth: number;
    },
  ): Part {
    const t = performance.now();
    const scope = cad.scope();
    return scope.run(() => {
      const edges = a.loop.map((c) =>
        c.knots
          ? {
              kind: "spline" as const,
              poles: c.poles.map((p) => to3(a.frame, p, a.lift)),
              knots: c.knots,
              mults: c.mults ?? [],
              degree: c.degree ?? 3,
            }
          : {
              kind: "line" as const,
              a: to3(a.frame, c.poles[0], a.lift),
              b: to3(a.frame, c.poles[c.poles.length - 1], a.lift),
            },
      );
      const wire = wrap(
        () => cad.wire(edges),
        "extrude",
        a.id,
        "close the loop: each piece must start where the last one ended",
      );
      const face = cad.planarFace(wire, []);
      const n = a.frame.normal;
      const built = wrap(
        () =>
          cad.extrudeFace(face, [
            n[0] * a.depth,
            n[1] * a.depth,
            n[2] * a.depth,
          ]),
        "extrude",
        a.id,
        "check the loop",
      );
      // the pieces as polylines named after the piece, for naming the sides
      const prims: Prim[] = a.loop.flatMap((c) => {
        const pts = c.knots
          ? splinePoints(c, 16)
          : [c.poles[0], c.poles[c.poles.length - 1]];
        return pts.slice(1).map((b, i) => ({
          kind: "line" as const,
          a: pts[i],
          b,
          name: c.name,
        }));
      });
      const names = nameSides(
        cad,
        built,
        [
          {
            edges: cad.edges(face),
            frame: { ...a.frame, origin: addv(a.frame.origin, n, a.lift) },
            loops: [prims],
          },
        ],
        a.id,
      );
      return Part.finishNew(cad, a.id, scope, built.solid, names, "extrude", t);
    });
  }

  /**
   * A closed solid from flat polygon faces (indices into `points`, metres), sewn into one shell;
   * `merge` joins neighbouring faces in one plane. Every face of the result is named by
   * `name(info)` (its role under `id`), from its own geometry.
   */
  static polyhedron(
    cad: Cad,
    a: {
      id: string;
      points: Vec3[];
      faces: number[][];
      merge?: boolean;
      name: (info: FaceInfo) => string | null;
    },
  ): Part {
    const t = performance.now();
    const scope = cad.scope();
    return scope.run(() => {
      const built = wrap(
        () => cad.polyhedron(a.points, a.faces, a.merge ?? true),
        "extrude",
        a.id,
        "check that the faces are flat and close the body",
      );
      const names = cad.faces(built.solid).map((face) => {
        const role = a.name(cad.faceInfo(face));
        return {
          face,
          name: role ? ({ op: a.id, role, via: "history" } as FaceName) : null,
        };
      });
      return Part.finishNew(cad, a.id, scope, built.solid, names, "extrude", t);
    });
  }

  // ---------- operations ----------

  /** Hollow the part with a wall of `thickness` metres; faces matching `open` are removed. */
  shell(a: { id: string; thickness: number; open: string[] }): this {
    const t = performance.now();
    if (!(a.thickness > 0))
      throw new KernelError(
        "shell.thick",
        `Shell "${a.id}": thickness ${fmt(a.thickness)} m is not positive.`,
        `part "${this.id}"`,
        "give a wall thickness above 0",
      );
    // walls from opposite sides must not meet: the wall stays under half the smallest size
    const bb = this.cad.bounds(this.shape);
    const half = Math.min(...sizeOf(bb)) / 2;
    if (a.thickness >= half)
      throw new KernelError(
        "shell.thick",
        `Shell "${a.id}": a wall of ${fmt(a.thickness)} m meets itself; the part is only ${fmt(half * 2)} m across.`,
        `part "${this.id}", size ${fmtP(sizeOf(bb))} m`,
        `shell({ id: "${a.id}", thickness: ${fmt(Math.floor(half * 0.8 * 1e5) / 1e5)}, open: ${JSON.stringify(a.open)} })`,
      );
    const open: number[] = [];
    for (const pat of a.open) {
      const hits = this.faceItems().filter(
        (f) => glob(pat).test(f.name) || glob(pat).test(f.base),
      );
      if (!hits.length)
        throw new KernelError(
          "shell.open",
          `Shell "${a.id}": no face is named "${pat}".`,
          nearbyFaces(this.faceItems(), { name: pat }),
          "name an existing face to open",
        );
      for (const h of hits) open.push(this.faceItems().indexOf(h));
    }
    const v0 = this.cad.volume(this.shape);
    const nFaces = this.recs.length;
    // the library can answer with a closed solid that is not hollow (outer faces lost, volume
    // unchanged): a real shell removes volume and keeps every face that is not opened
    const hollow = (r: { shape: ShapeRef }) =>
      validOf(this.cad, r.shape) &&
      this.cad.solidCount(r.shape) >= 1 &&
      this.cad.volume(r.shape) < v0 * 0.999 &&
      this.cad.faces(r.shape).length >= nFaces - open.length;
    this.scope.run(() => {
      const run = (th: number) =>
        this.cad.shell(
          this.shape,
          open.map((i) => this.recs[i].face),
          th,
        );
      let res;
      try {
        res = run(a.thickness);
        if (!hollow(res))
          throw new CadError("Shell failed.", "result is not a hollow solid");
      } catch (e) {
        if (!(e instanceof CadError))
          throw translate(e, "shell", `shell "${a.id}"`, "");
        const works = (v: number) => {
          try {
            return hollow(run(v));
          } catch {
            return false;
          }
        };
        const best = search(a.thickness, works);
        const b = this.cad.bounds(this.shape);
        throw new KernelError(
          "shell.thick",
          `Shell "${a.id}" with a wall of ${fmt(a.thickness)} m failed: the wall meets itself or a face is too curved for it.`,
          `part "${this.id}", size ${fmtP(sizeOf(b))} m, open faces ${a.open.join(", ")}`,
          best !== null
            ? `shell({ id: "${a.id}", thickness: ${fmt(best)}, open: ${JSON.stringify(a.open)} })`
            : "open a different face, or shell before adding small features",
          e.libraryMessage,
        );
      }
      const sources = this.sources();
      const index = new FaceIndex(this.cad, this.cad.faces(res.shape));
      const names: (FaceName | null)[] = index.faces.map(() => null);
      const openSet = new Set(open.map((i) => this.recs[i].face));
      for (const s of sources) {
        if (openSet.has(s.face) || res.history.deleted(s.face)) continue;
        const mods = res.history.modified(s.face);
        for (const m of mods.length ? mods : [s.face]) {
          const i = index.find(m);
          if (i >= 0 && !names[i]) names[i] = { ...s.name, via: "history" };
        }
      }
      index.faces.forEach((f, i) => {
        if (names[i]) return;
        const p = this.faceInfoOf(f).point;
        let best = sources[0];
        let bestD = Infinity;
        let wall: Source | null = null;
        let same: Source | null = null;
        for (const s of sources) {
          const d = this.cad.distanceToPoint(s.face, p);
          if (d < bestD) {
            bestD = d;
            best = s;
          }
          // an inner wall lies exactly one thickness from its outer face, wherever its point is
          if (!openSet.has(s.face)) {
            if (d < SAME_POINT) same = s;
            else if (!wall && Math.abs(d - a.thickness) < 1e-5) wall = s;
          }
        }
        if (!best) return;
        if (same) {
          names[i] = { ...same.name, via: "geometry" };
          return;
        }
        if (wall) {
          names[i] = {
            op: a.id,
            role: `inner[${nameText(wall.name)}]`,
            via: "geometry",
          };
          return;
        }
        const isOpen = openSet.has(best.face);
        if (isOpen) {
          names[i] = {
            op: a.id,
            role: `rim[${nameText(best.name)}]`,
            via: "geometry",
          };
          return;
        }
        const role =
          bestD < SAME_POINT
            ? best.name.role
            : Math.abs(bestD - a.thickness) < 1e-5
              ? `inner[${nameText(best.name)}]`
              : `rim[${nameText(best.name)}]`;
        names[i] =
          bestD < SAME_POINT
            ? { ...best.name, via: "geometry" }
            : { op: a.id, role, via: "geometry" };
      });
      this.setFaces(res.shape, index, names);
    });
    this.record("shell", a.id, t);
    return this;
  }

  /** Remove a tool part. Its faces become this part's named faces: `<tool op>:wall.<n>`, `floor`, `mouth`. */
  cut(tool: Part): this {
    return this.combine("cut", tool);
  }
  /**
   * Weld toward a neighbour: every flat face of this part that faces a flat face of `other`
   * (normals opposite within 10 degrees) across a gap of at most `max` metres, and overlaps it
   * seen along the normal, is extended over the gap and `by` metres into `other`, only where
   * the two faces overlap. The extensions join this part, their faces named `<id>:weld`.
   * `other` is not changed. Returns one record per extended face (gap and reach in metres).
   */
  weldInto(
    other: Part,
    max: number,
    by: number,
    id: string,
  ): { face: string; into: string; gap: number; by: number }[] {
    const cad = this.cad;
    const flat = (p: Part) =>
      p.recs
        .map((r) => ({ r, i: cad.faceInfo(r.face) }))
        .filter((x) => x.r.name && x.i.surface === "PLANE");
    const out: { face: string; into: string; gap: number; by: number }[] = [];
    const tools: ShapeRef[] = [];
    this.scope.run(() => {
      const mine = flat(this);
      const theirs = flat(other);
      for (const a of mine)
        for (const b of theirs) {
          const na = a.i.normal;
          if (dot(na, b.i.normal) > -0.985) continue;
          const gap = dot(
            [
              b.i.point[0] - a.i.point[0],
              b.i.point[1] - a.i.point[1],
              b.i.point[2] - a.i.point[2],
            ],
            na,
          );
          // the gap along the normal at one point of the face: on faces a few degrees apart it
          // varies over the face, so it only rules out faces behind each other; the reach is
          // the whole `max` (the result ends `by` inside `other` wherever the gap is)
          if (gap < -max - 1e-7 || gap > max + 1e-7) continue;
          const dist = cad.distance(a.r.face, b.r.face);
          if (dist > max + 1e-6) continue;
          const L = max + by;
          const A = cad.extrudeFace(a.r.face, [
            na[0] * L,
            na[1] * L,
            na[2] * L,
          ]).solid;
          const nb = b.i.normal;
          const B0 = cad.extrudeFace(b.r.face, [
            nb[0] * (L + by),
            nb[1] * (L + by),
            nb[2] * (L + by),
          ]).solid;
          const B = cad.transform(B0, [
            1,
            0,
            0,
            -nb[0] * by,
            0,
            1,
            0,
            -nb[1] * by,
            0,
            0,
            1,
            -nb[2] * by,
          ]).shape;
          const C = cad.common(A, B).shape;
          if (cad.volume(C) < 1e-13) continue;
          tools.push(C);
          const nm = (r: FaceRec) => `${r.name!.op}:${r.name!.role}`;
          out.push({ face: nm(a.r), into: nm(b.r), gap: dist, by });
        }
    });
    tools.forEach((shape, k) => {
      const scope = cad.scope();
      const recs: FaceRec[] = scope.run(() =>
        cad.faces(shape).map((face) => ({
          face,
          name: { op: id, role: "weld", via: "geometry" as const },
          piece: 0,
          pieces: 1,
        })),
      );
      try {
        this.join(new Part(cad, id, scope, shape, recs));
      } catch (e) {
        if (!(e instanceof KernelError && e.code === "boolean.failed")) throw e;
        const w = out[k]!;
        throw new KernelError(
          "boolean.failed",
          `weld "${id}": extending "${this.id}" (face ${w.face}) over a ${fmt(w.gap)} m gap toward ${w.into} made an invalid solid of "${this.id}".`,
          e.place,
          "give a smaller weld, move the part into contact, or keep it as a separate part",
        );
      }
    });
    return out;
  }

  /**
   * A solid swept from the named face (a base name takes all its pieces) along `dir`, from
   * `from` to `to` metres (from may be negative: the slab starts under the face). Its faces
   * are named `<id>:clip`. A raised feature kept to a face is the feature's tool in common
   * with this slab: it ends where the face ends, and stays out of the face's openings.
   */
  faceSlab(
    faceName: string,
    dir: Vec3,
    from: number,
    to: number,
    id: string,
  ): Part {
    const cad = this.cad;
    const base = (r: FaceRec) => (r.name ? nameText(r.name) : "(unnamed)");
    const named = (r: FaceRec) =>
      base(r) === faceName ||
      (r.pieces > 1 && `${base(r)}#${r.piece}` === faceName);
    const hits = this.recs.filter(named);
    if (!hits.length)
      throw new KernelError(
        "query.name",
        `No face is named "${faceName}" on "${this.id}".`,
        "",
        "give a face name of this part",
      );
    const scope = cad.scope();
    const shape = scope.run(() => {
      let acc: ShapeRef | null = null;
      for (const r of hits) {
        const L = to - from;
        const S0 = cad.extrudeFace(r.face, [
          dir[0] * L,
          dir[1] * L,
          dir[2] * L,
        ]).solid;
        const S = cad.transform(S0, [
          1,
          0,
          0,
          dir[0] * from,
          0,
          1,
          0,
          dir[1] * from,
          0,
          0,
          1,
          dir[2] * from,
        ]).shape;
        acc = acc ? cad.fuse(acc, S).shape : S;
      }
      return acc!;
    });
    const recs: FaceRec[] = scope.run(() =>
      cad.faces(shape).map((face) => ({
        face,
        name: { op: id, role: "clip", via: "geometry" as const },
        piece: 0,
        pieces: 1,
      })),
    );
    return new Part(cad, id, scope, shape, recs);
  }

  /** Join another part; both keep their names. */
  join(other: Part): this {
    return this.combine("join", other);
  }

  /**
   * Join several parts in one library call (one intersection pass, one validity check), every
   * part keeping its names. The result is the chain of joins' result; it is refused as `join`
   * refuses (`boolean.pieces` when it is not one piece, `boolean.failed` when invalid) and
   * then leaves this part as it was and the tools unchanged. On success the tools' objects are
   * this part's (do not dispose them). Returns, per tool, the share of its face area left on
   * the result (0: it adds nothing visible).
   */
  joinMany(tools: Part[]): number[] {
    const t = performance.now();
    const cad = this.cad;
    const own = this.cad.scope();
    let res: { shape: ShapeRef; history: History } | undefined;
    const ids = tools.map((x) => `"${x.id}"`).join(", ");
    const where = () =>
      `parts ${ids} joined to "${this.id}"; together they span ${fmtP(this.cad.bounds(this.shape).min)} to ${fmtP(this.cad.bounds(this.shape).max)} m`;
    // the tools' face areas, read before the join: reading a face's measures meshes it, and
    // meshing the faces a fuzzy join shares with its result leaves the result invalid
    const areas = own.run(() =>
      tools.map((x) =>
        x
          .sources()
          .map((s) => ({ face: s.face, area: x.faceInfoOf(s.face).area })),
      ),
    );
    try {
      own.run(() => {
        const shapes = [this.shape, ...tools.map((x) => x.shape)];
        try {
          res = cad.fuseMany(shapes);
          // faces that touch along a line or within the library's tolerance (a pin in a
          // ring of teeth) can leave the one-call join with stray slivers in place of the
          // solid; the same call with a 0.1 um fuzzy value joins them as the chain does. The
          // inputs' meshes are dropped first: the library boxes a meshed face by its mesh,
          // and with a fuzzy value those boxes miss contacts (an invalid result on the
          // compact weapon's finished parts; a valid one on the same parts unmeshed)
          const n = cad.solidCount(res.shape);
          if (n !== 1 || !validOf(cad, res.shape)) {
            for (const s of shapes) cad.clean(s);
            res = cad.fuseMany(shapes, { fuzzy: JOIN_FUZZY });
          }
        } catch (e) {
          throw translate(
            e,
            "join",
            `join of ${ids} on part "${this.id}"`,
            "join them one by one to find the part that fails",
          );
        }
        const all = [this as Part, ...tools];
        // a part whose vertex tolerance spans millimetres swallows what touches it: named
        // with every refusal (the cause on the compact weapon: a finish's loose corner)
        const loose = () => {
          const l = looseParts(cad, all);
          return l ? ` ${l}.` : "";
        };
        const solids = cad.solidCount(res.shape);
        if (solids === 0)
          throw new KernelError(
            "boolean.failed",
            `join of ${ids} on part "${this.id}" left no solid.${loose()}`,
            where(),
            "join them one by one to name the part that fails",
          );
        if (solids > 1)
          throw new KernelError(
            "boolean.pieces",
            `Join of ${ids} leaves ${solids} separate pieces: some parts do not touch. ${piecesApart(cad, res.shape, all)}.${loose()}`,
            where(),
            "join them one by one to name the part that does not touch",
          );
        if (!validOf(cad, res.shape))
          throw new KernelError(
            "boolean.failed",
            `join of ${ids} on part "${this.id}" made an invalid solid.${loose()}`,
            where(),
            "join them one by one to name the part that fails",
          );
        // the guard: one valid solid can still be a wrong join. Its volume lies between the
        // largest part's and the sum of all; its faces number at most twice the parts' in all;
        // its loosest vertex is no looser than the loosest part's (twice, plus 10 um)
        const bad = joinGuard(cad, res.shape, shapes);
        if (bad)
          throw new KernelError(
            "boolean.failed",
            `join of ${ids} on part "${this.id}" is refused: ${bad}.${loose()}`,
            where(),
            "join them one by one to name the part that fails",
          );
      });
    } catch (e) {
      own.free();
      throw e;
    }
    // the share of each tool's face area the result keeps a piece of (a face cut by the
    // others counts whole: 0 means no face of it is left)
    const shares = own.run(() =>
      areas.map((faces) => {
        let all = 0;
        let kept = 0;
        for (const f of faces) {
          all += f.area;
          if (!res!.history.deleted(f.face)) kept += f.area;
        }
        return all > 0 ? kept / all : 0;
      }),
    );
    const keep = { shape: this.shape, recs: this.recs };
    this.scope.absorb(own);
    for (const x of tools) this.scope.absorb(x.scope);
    this.scope.run(() =>
      this.adopt(
        res!.shape,
        [...this.sources(), ...tools.flatMap((x) => x.sources())],
        res!.history,
        [],
      ),
    );
    if (!this.measure().closed) {
      this.shape = keep.shape;
      this.recs = keep.recs;
      this.faceCache = null;
      this.edgeCache = null;
      throw new KernelError(
        "boolean.failed",
        `join of ${ids} made an invalid solid (found once its edges were read).`,
        where(),
        "join them one by one to name the part that fails",
      );
    }
    for (const x of tools) for (const [k, v] of x.fine) this.fine.set(k, v);
    this.record("join", tools.map((x) => x.id).join("+"), t);
    return shares;
  }
  /** Keep only what both parts share; both keep their names. */
  intersect(other: Part): this {
    return this.combine("intersect", other);
  }

  /** Chamfer the queried edges by `distance` metres on both faces; `sizes` sets other sizes for edges by name. */
  chamfer(a: {
    id: string;
    edges: EdgeQuery;
    distance: number;
    sizes?: Record<string, number>;
    /** Ask the library even when an edge seems too short by its faces (a chain of tangent pieces). */
    ask?: boolean;
  }): this {
    return this.finish("chamfer", a.id, a.edges, a.distance, a.sizes, a.ask);
  }
  /** Round the queried edges with `radius` metres; `sizes` sets other radii for edges by name. */
  fillet(a: {
    id: string;
    edges: EdgeQuery;
    radius: number;
    sizes?: Record<string, number>;
    /** Ask the library even when an edge seems too short by its faces (a chain of tangent pieces). */
    ask?: boolean;
  }): this {
    return this.finish("fillet", a.id, a.edges, a.radius, a.sizes, a.ask);
  }

  /** The frame of a planar face, by name: origin at its centre, normal outward. */
  frameOn(faceName: string): Frame {
    const f = this.face(faceName);
    if (!f.planar)
      throw new KernelError(
        "section.plane",
        `Face "${f.name}" is not flat; a section needs a flat face.`,
        `centre ${fmtP(f.centre)} m`,
        "draw on a flat face or in a named plane",
      );
    return { origin: f.centre, normal: f.normal, xDir: xDirFor(f.normal) };
  }

  // ---------- queries ----------

  faces(q: FaceQuery = {}): QueryResult<FaceItem> {
    const items = filterFaces(this.faceItems(), q);
    return {
      items,
      note: items.length ? "" : nearbyFaces(this.faceItems(), q),
    };
  }

  edges(q: EdgeQuery = {}): QueryResult<EdgeItem> {
    const all = this.edgeTable().items;
    if (q.convexity)
      this.fillConvexity(
        filterEdges(all, { ...q, convexity: undefined }, opOf),
      );
    const items = filterEdges(all, q, opOf);
    return { items, note: items.length ? "" : nearbyEdges(all, q) };
  }

  /** Names of all faces, in the library's face order. */
  names(): string[] {
    return this.faceItems().map((f) => f.name);
  }

  get unnamedCount(): number {
    return this.recs.filter((r) => !r.name).length;
  }

  // ---------- measures ----------

  measure(): PartMeasure {
    const b = this.cad.bounds(this.shape);
    const solids = this.cad.solidCount(this.shape);
    return {
      bounds: { ...b, size: sizeOf(b) },
      volume: this.cad.volume(this.shape),
      faces: this.recs.length,
      edges: this.edgeTable().items.length,
      solids,
      closed: solids >= 1 && validOf(this.cad, this.shape),
    };
  }

  faceMeasure(name: string): FaceMeasure {
    const f = this.face(name);
    return {
      name: f.name,
      planar: f.planar,
      normal: f.normal,
      area: f.area,
      centre: f.centre,
    };
  }

  edgeMeasure(name: string): EdgeMeasure {
    const all = this.edgeTable().items;
    const e = all.find((x) => x.name === name);
    if (!e)
      throw new KernelError(
        "query.name",
        `No edge is named "${name}".`,
        nearbyEdges(all, { name }),
        "use a name from edges()",
      );
    return {
      name: e.name,
      length: e.length,
      kind: e.kind,
      ...(e.radius !== undefined ? { radius: e.radius } : {}),
    };
  }

  /** An independent part on the same shape and names: changing or disposing one leaves the other. */
  copy(opts: { measures?: boolean } = {}): Part {
    const scope = this.cad.scope();
    const c = scope.run(() => {
      const shape = this.cad.handle(this.shape);
      const recs = this.recs.map((r) => ({
        ...r,
        face: this.cad.handle(r.face),
      }));
      return new Part(this.cad, this.id, scope, shape, recs, false);
    });
    for (const [k, v] of this.fine) c.fine.set(k, v);
    // `measures`: a short-lived copy (a trial) starts from this part's face and edge measures
    // instead of measuring every face again; it must be disposed before this part
    if (opts.measures) {
      const clone = <V>(m: Map<number, V[]>) =>
        new Map([...m].map(([k, v]) => [k, [...v]] as [number, V[]]));
      c.faceInfos = clone(this.faceInfos);
      c.edgeInfos = clone(this.edgeInfos);
      c.faceEdges = clone(this.faceEdges);
    }
    return c;
  }

  /**
   * The same part in a new scope that holds only its shape, faces and the cached measures of
   * the faces and edges it has now: every object earlier steps left in this part's scope is freed
   * when this part is disposed afterwards (a long finish keeps millions). Names, marks, the log
   * and the measures carry over; the library memory freed is reused, so the instance stops
   * growing.
   */
  compact(): Part {
    const scope = this.cad.scope();
    const c = scope.run(() => {
      const shape = this.cad.handle(this.shape);
      const recs = this.recs.map((r) => ({
        ...r,
        face: this.cad.handle(r.face),
      }));
      return new Part(this.cad, this.id, scope, shape, recs, false);
    });
    for (const [k, v] of this.fine) c.fine.set(k, v);
    c.log.push(...this.log.map((r) => ({ ...r })));
    scope.run(() => {
      const fh = new Set(
        this.cad.faces(this.shape).map((f) => this.cad.hash(f)),
      );
      const eh = new Set(
        this.cad.edges(this.shape).map((e) => this.cad.hash(e)),
      );
      for (const [h, v] of this.faceInfos)
        if (fh.has(h))
          c.faceInfos.set(
            h,
            v.map((x) => ({ face: this.cad.handle(x.face), info: x.info })),
          );
      for (const [h, v] of this.faceEdges)
        if (fh.has(h))
          c.faceEdges.set(
            h,
            v.map((x) => ({
              face: this.cad.handle(x.face),
              edges: x.edges.map((e) => this.cad.handle(e)),
            })),
          );
      for (const [h, v] of this.edgeInfos)
        if (eh.has(h))
          c.edgeInfos.set(
            h,
            v.map((x) => ({ edge: this.cad.handle(x.edge), info: x.info })),
          );
    });
    return c;
  }

  /**
   * The part as plain data (the library's bytes, the face names in face order, the fine-detail
   * marks), to rebuild it with `Part.unpack` in another library instance.
   */
  pack(): PackedPart {
    return this.scope.run(() => {
      const faces = this.cad.faces(this.shape);
      const byHash = new Map<number, FaceRec[]>();
      for (const r of this.recs) {
        const h = this.cad.hash(r.face);
        byHash.set(h, [...(byHash.get(h) ?? []), r]);
      }
      const recs = faces.map((f) =>
        (byHash.get(this.cad.hash(f)) ?? []).find((x) =>
          this.cad.same(x.face, f),
        ),
      );
      const names = recs.map((r) => (r?.name ? { ...r.name } : null));
      return {
        id: this.id,
        bytes: this.cad.toBytes(this.shape),
        names,
        pieces: recs.map((r): [number, number] =>
          r ? [r.piece, r.pieces] : [0, 1],
        ),
        fine: [...this.fine],
        log: this.log.map((r) => ({ ...r })),
        ...(this.separate ? { separate: true } : {}),
      };
    });
  }

  /** A part from `pack()` in this library instance: the same shape, names and marks. */
  static unpack(cad: Cad, packed: PackedPart): Part {
    const scope = cad.scope();
    const part = scope.run(() => {
      const shape = cad.fromBytes(packed.bytes);
      const faces = cad.faces(shape);
      if (faces.length !== packed.names.length)
        throw new KernelError(
          "library",
          `part "${packed.id}" came back with ${faces.length} faces, not ${packed.names.length}.`,
          `part "${packed.id}"`,
          "rebuild the part in this library instance",
        );
      // the pieces as packed (no face measured), else assigned again
      const pk =
        packed.pieces?.length === faces.length ? packed.pieces : undefined;
      const recs = faces.map((face, i) => ({
        face,
        name: packed.names[i] ? { ...packed.names[i]! } : null,
        piece: pk ? pk[i]![0] : 0,
        pieces: pk ? pk[i]![1] : 1,
      }));
      return new Part(cad, packed.id, scope, shape, recs, !pk);
    });
    for (const [k, v] of packed.fine) part.fine.set(k, v);
    part.log.push(...packed.log.map((r) => ({ ...r })));
    part.separate = !!packed.separate;
    return part;
  }

  /** Frees every library object this part made. The part cannot be used afterwards. */
  dispose(): number {
    this.faceCache = null;
    this.edgeCache = null;
    this.faceInfos.clear();
    this.edgeInfos.clear();
    this.faceEdges.clear();
    return this.scope.free();
  }

  /** The library shape and the face names in library order (for meshing with one region per face). */
  regions(): { shape: ShapeRef; names: string[] } {
    return { shape: this.shape, names: this.names() };
  }

  // ---------- renaming, moving, mirroring, tight bounds ----------

  /**
   * A new part with face roles renamed (this part is unchanged). Names stay unique: two
   * different names may not become one. The op log is kept and the rename added to it.
   */
  renamed(rename: RenameSpec, id = "rename"): Part {
    const t = performance.now();
    const next = this.renameTo(rename, id, false);
    const p = this.copy();
    p.setNames(next);
    p.log.push(...this.log);
    p.record("rename", id, t);
    return p;
  }

  /**
   * Renames face roles on this part in place (no log entry). Same spec as `renamed`; with
   * `merge: true` two names may become one (their faces become pieces of that name).
   */
  rename(
    rename: RenameSpec,
    opts: { id?: string; merge?: boolean } = {},
  ): this {
    this.setNames(
      this.renameTo(rename, opts.id ?? "rename", opts.merge ?? false),
    );
    return this;
  }

  private setNames(next: (FaceName | null)[]): void {
    this.recs.forEach((r, i) => {
      r.name = next[i];
      r.piece = 0;
      r.pieces = 1;
    });
    this.faceCache = null;
    this.edgeCache = null;
    this.assignPieces();
  }

  private renameTo(
    rename: RenameSpec,
    id: string,
    merge: boolean,
  ): (FaceName | null)[] {
    const named = this.recs.map((r, index) =>
      r.name
        ? {
            index,
            op: r.name.op,
            role: r.name.role,
            name: nameText(r.name),
            via: r.name.via,
          }
        : null,
    );
    let fn: (f: RenameFace) => string | null;
    if (typeof rename === "function") fn = rename;
    else {
      const bases = new Set(named.flatMap((n) => (n ? [n.name] : [])));
      const roles = new Set(named.flatMap((n) => (n ? [n.role] : [])));
      for (const k of Object.keys(rename))
        if (!bases.has(k) && !roles.has(k))
          throw unknownName(
            "face",
            k,
            bases,
            "rename by a full name (<op>:<role>) or a role from names()",
          );
      fn = (f) => rename[f.name] ?? rename[f.role] ?? null;
    }
    const next: (FaceName | null)[] = this.recs.map((r) => r.name);
    const from = new Map<string, Set<string>>();
    named.forEach((n) => {
      if (!n) return;
      const out = fn(n);
      if (out === "")
        throw new KernelError(
          "rename.empty",
          `Rename "${id}": the new name of "${n.name}" is empty.`,
          `part "${this.id}", face "${n.name}"`,
          'give a role such as "grip.left", or null to keep the name',
        );
      if (out !== null) {
        const c = out.indexOf(":");
        next[n.index] =
          c > 0
            ? { op: out.slice(0, c), role: out.slice(c + 1), via: n.via }
            : { ...this.recs[n.index].name!, role: out };
      }
      const key = nameText(next[n.index]!);
      from.set(key, (from.get(key) ?? new Set<string>()).add(n.name));
    });
    const clash = merge ? [] : [...from].filter(([, olds]) => olds.size > 1);
    if (clash.length)
      throw new KernelError(
        "rename.clash",
        `Rename "${id}" gives ${clash.length === 1 ? "a name" : `${clash.length} names`} to more than one face: ${clash
          .slice(0, 4)
          .map(
            ([k, olds]) =>
              `"${k}" from ${[...olds]
                .sort()
                .map((o) => `"${o}"`)
                .join(" and ")}`,
          )
          .join("; ")}.`,
        `part "${this.id}"`,
        "give each face its own new name, or keep one of them",
      );
    return next;
  }

  /** A new part moved rigidly (a Motion, or a 3x4 / 4x4 row-major matrix whose turn part is a rotation). Names unchanged. */
  transformed(motion: Motion | number[], id = "transform"): Part {
    const t = performance.now();
    const m = Array.isArray(motion)
      ? motion.slice(0, 12)
      : motionMatrix(motion);
    if (m.length !== 12 || m.some((v) => !Number.isFinite(v)))
      throw new KernelError(
        "transform.matrix",
        `Transform "${id}" needs 12 numbers (3 rows of 4); it has ${m.length}.`,
        `part "${this.id}"`,
        "give { move: [x, y, z], turn: [ax, ay, az] } or a 3x4 matrix",
      );
    const bad = rigidFault(m);
    if (bad)
      throw new KernelError(
        "transform.matrix",
        `Transform "${id}": the matrix is not a rigid motion (${bad}).`,
        `part "${this.id}", rows ${[0, 1, 2].map((r) => fmtP(m.slice(r * 4, r * 4 + 3))).join(" ")}`,
        bad.includes("mirror")
          ? "use mirrorPart(part, plane) for a mirror"
          : "give { move, turn } instead of a matrix",
      );
    return this.mapped(m, null, "transform", id, t);
  }

  /**
   * A new part mirrored across a plane. Every face name gets `suffix` after its role
   * (default ".m": `body:cap.end` becomes `body:cap.end.m`).
   */
  mirrored(
    plane: MirrorPlane = "x",
    opts: { suffix?: string; id?: string } = {},
  ): Part {
    const t = performance.now();
    const id = opts.id ?? "mirror";
    const { n, p } = mirrorPlaneOf(plane, id, this.id);
    const k = 2 * dot(n, p);
    const m = [
      1 - 2 * n[0] * n[0],
      -2 * n[0] * n[1],
      -2 * n[0] * n[2],
      k * n[0],
      -2 * n[1] * n[0],
      1 - 2 * n[1] * n[1],
      -2 * n[1] * n[2],
      k * n[1],
      -2 * n[2] * n[0],
      -2 * n[2] * n[1],
      1 - 2 * n[2] * n[2],
      k * n[2],
    ];
    const suffix = opts.suffix ?? ".m";
    return this.mapped(m, (role) => role + suffix, "mirror", id, t);
  }

  /**
   * This part joined with its mirror image into one solid (a new part). The half must reach the
   * plane; faces of the image carry the suffix (default ".m").
   */
  withMirror(
    plane: MirrorPlane = "x",
    opts: { suffix?: string; id?: string } = {},
  ): Part {
    const image = this.mirrored(plane, opts);
    const out = this.copy();
    out.log.push(...this.log);
    try {
      out.join(image);
    } catch (e) {
      out.dispose();
      image.dispose();
      throw e;
    }
    return out;
  }

  /** Tight box of the part, or of one named face, metres (no tolerance padding). */
  bounds(faceName?: string): Bounds {
    return this.scope.run(() => {
      const shape =
        faceName === undefined
          ? this.shape
          : this.recs[this.faceItems().indexOf(this.face(faceName))].face;
      const b = this.cad.bounds(shape, true);
      return { min: b.min, max: b.max, size: sizeOf(b) };
    });
  }

  /** Stable piece addresses: alias -> current positional name (see FaceItem.alias). */
  aliases(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const f of this.faceItems()) if (f.alias) out[f.alias] = f.name;
    return out;
  }

  // ---------- public calls for the hard-surface kinds ----------

  /**
   * A point stepped onto the exact surface of a face, and the face's unit normal there. From
   * `point`, the step goes along `dir` or against it, by the point's distance to the face,
   * whichever lands nearer (a mesh point lies within its tolerance of the face). Null when no
   * face has this positional name (`op:role` or `op:role#k`).
   */
  onFace(name: string, point: Vec3, dir: Vec3): OnFace | null {
    const i = this.faceItems().findIndex((f) => f.name === name);
    if (i < 0) return null;
    const ex = this.recs[i].face;
    return this.scope.run(() => {
      let p0 = point;
      const dd = this.cad.distanceToPoint(ex, point);
      if (dd > 1e-12) {
        const pOut = addv(point, dir, dd);
        const pIn = addv(point, dir, -dd);
        p0 =
          this.cad.distanceToPoint(ex, pOut) < this.cad.distanceToPoint(ex, pIn)
            ? pOut
            : pIn;
      }
      return { point: p0, normal: normv(this.cad.normalAt(ex, p0)) };
    });
  }

  /** Triangles of the part, one library face per `faceOfTriangle` entry in `names()` order. */
  mesh(tolerance: number, angularTolerance: number) {
    // the library keeps a finer mesh it finds on a face, and leaves its own on faces and edges
    // other parts share: cleaned before and after, so the triangles depend on this call only
    this.cad.clean(this.shape);
    const m = this.scope.run(() => {
      // free-form faces (rounds along a swelled or curved edge, lofts) come out of the library
      // with facets about twice the asked angle, which the sheets draw as torn dashed edges:
      // a part with such a face is meshed at half the angle (the library re-meshes every face
      // in one call, so a finer mesh made face by face first is not kept)
      const free = this.faceItems().some((f) => FREE_FORM.has(f.surface));
      return this.cad.mesh(
        this.shape,
        tolerance,
        free ? angularTolerance / 2 : angularTolerance,
      );
    });
    this.cad.clean(this.shape);
    return m;
  }

  /**
   * Per edge: the largest finish its two faces allow (distance to the nearest edge of each face
   * that does not touch it; halved when that edge is in the list too). Unknown names are refused
   * with `query.name` and the nearest names.
   */
  limits(edgeNames: string[], cap?: number): TooShort[] {
    return this.limitsOf(
      this.edgeIndex(edgeNames, "use a name from edges()"),
      cap,
    );
  }

  /**
   * Chamfers or fillets a set of edges with a size each, in one library call. New faces are
   * `<id>:<kind>.<edge>`; patches where finishes meet that belong to no single edge become
   * `<id>:<kind>.corner` (pieces by position), unless `corner: false`. Returns false and leaves
   * the part as it was when the library refuses the set or the result is not one valid solid.
   * Unknown edge names are refused with `query.name`; a size not above 0 with `finish.none`.
   * `cad` replaces the library for the call (a stand-in in tests); default the part's own.
   */
  finishSet(
    kind: "chamfer" | "fillet",
    id: string,
    set: FinishEdge[],
    opts: { corner?: boolean; cad?: Cad; check?: "whole" | "local" } = {},
  ): boolean {
    const t = performance.now();
    if (!set.length || set.some((s) => !(s.size > 0)))
      throw new KernelError(
        "finish.none",
        `${kind} "${id}": ${set.length ? "every size must be above 0 m" : "no edge is given"}.`,
        `part "${this.id}"`,
        `give [{ edge: "<a>|<b>", size: 0.0005 }]`,
      );
    const idx = this.edgeIndex(
      set.map((s) => s.edge),
      `${kind} "${id}": use a name from edges()`,
    );
    const table = this.edgeTable();
    const edges = idx.map((i) => table.refs[i]);
    const sizes = set.map((s) => s.size);
    const prefix = `${kind}.`;
    let ok = false;
    let adopting = false;
    // the library call runs in its own scope: a refused result (often a whole copy of a large
    // solid) is freed at once instead of living as long as the part. Before, every refused
    // call of a finish step stayed in the part's scope; on a large joined model the library's
    // memory grew past 3.5 GB in one finish and the library then failed with memory faults.
    const tmp = this.cad.scope();
    tmp.run(() => {
      try {
        const lib = opts.cad ?? this.cad;
        const r =
          kind === "chamfer"
            ? lib.chamfer(this.shape, edges, sizes)
            : lib.fillet(this.shape, edges, sizes);
        if (this.cad.solidCount(r.shape) !== 1) return;
        // the faces the finish made or changed
        const old = new Map<number, ShapeRef[]>();
        for (const rec of this.recs) {
          const h = this.cad.hash(rec.face);
          old.set(h, [...(old.get(h) ?? []), rec.face]);
        }
        const changed = this.cad
          .faces(r.shape)
          .filter(
            (f) =>
              !(old.get(this.cad.hash(f)) ?? []).some((g) =>
                this.cad.equal(g, f),
              ),
          );
        if (opts.check === "local") {
          // only the changed faces (a whole check costs about 0.1 s on a part of 2000 faces);
          // the caller checks the whole part once at the end
          if (!changed.every((f) => validOf(this.cad, f))) return;
        } else if (!validOf(this.cad, r.shape)) return;
        // a corner the library could not close stays "valid" with a vertex whose tolerance
        // spans the gap (39 mm on a weapon's grip under a 0.6 mm chamfer): a later join reads
        // that sphere as material and falls apart, so such a result is a refusal of the set
        const loose = looseLimit(Math.max(...sizes));
        if (changed.some((f) => this.cad.tolerance(f).vertex > loose)) return;
        // every new face must be measurable before the part takes the result: a face the
        // library made but cannot measure (its mesh or area throws) is refused here, and the
        // part is left as it was (naming the result measures these faces after the shape is
        // swapped, where a throw would leave the part half changed)
        // (measured without the part's cache: a refused result's faces are freed with `tmp`)
        const infos = changed.map((f) => ({ f, info: this.cad.faceInfo(f) }));
        const generated = set.map((s, k) => ({
          edge: edges[k],
          name: { op: id, role: prefix + s.edge, via: "history" as const },
        }));
        adopting = true;
        for (const { f, info } of infos) {
          const h = this.cad.hash(f);
          const b = this.faceInfos.get(h);
          if (b) b.push({ face: f, info });
          else this.faceInfos.set(h, [{ face: f, info }]);
        }
        // (the check above drops mesh data first, so reading the edge table afterwards cannot
        // turn it false: no second check of the whole part here)
        this.adopt(r.shape, this.sources(), r.history, generated);
        if (opts.corner ?? true) {
          let renamed = false;
          for (const rec of this.recs)
            if (
              rec.name &&
              rec.name.op === id &&
              rec.name.via === "geometry" &&
              rec.name.role.startsWith(prefix)
            ) {
              rec.name = { ...rec.name, role: `${prefix}corner` };
              renamed = true;
            }
          if (renamed) this.setNames(this.recs.map((r) => r.name));
        }
        ok = true;
      } catch (e) {
        if (adopting) {
          // the part already holds faces of this result: keep them alive and report the fault
          this.scope.absorb(tmp);
          throw libraryLost(e, `${kind} "${id}" on part "${this.id}"`);
        }
        // a library failure on this set (its own error, or an exception it threw without a
        // message) is a refusal of the set; a lost library instance is not
        if (!(e instanceof CadError) && !isLibraryThrow(e)) {
          tmp.free();
          throw libraryLost(e, `${kind} "${id}" on part "${this.id}"`);
        }
      }
    });
    if (ok) {
      this.scope.absorb(tmp);
      this.record(kind, id, t);
    } else if (!adopting) tmp.free();
    return ok;
  }

  /**
   * One part made of several parts that may not touch (a compound tool: one cut or one join
   * for many copies). The parts are fused in a balanced tree; every face keeps its name. The
   * first part becomes the result; the others are used up (their library objects move to it).
   */
  static compound(parts: Part[]): Part {
    if (!parts.length)
      throw new KernelError(
        "query.empty",
        "A compound needs at least one part.",
        "no parts given",
        "pass the tool parts to combine",
      );
    let list = parts;
    while (list.length > 1) {
      const next: Part[] = [];
      for (let i = 0; i < list.length; i += 2) {
        const a = list[i];
        const b = list[i + 1];
        if (b) a.fuseLoose(b);
        next.push(a);
      }
      list = next;
    }
    return list[0];
  }

  /**
   * Separate bodies held as one part, unchanged: no join, every body stays a closed solid with
   * its own faces, names and measures (bodies that overlap keep their hidden faces). A cut on it
   * cuts the bodies the tool reaches, each alone; a join fuses the tool with the bodies it
   * reaches. The parts given are not changed (the group holds its own references).
   */
  static group(parts: Part[], id = parts[0]?.id ?? "group"): Part {
    if (!parts.length)
      throw new KernelError(
        "query.empty",
        "A group needs at least one part.",
        "no parts given",
        "pass the bodies to gather",
      );
    const cad = parts[0]!.cad;
    const scope = cad.scope();
    const g = scope.run(() => {
      const shape = cad.compound(parts.map((p) => cad.handle(p.shape)));
      const recs = parts.flatMap((p) =>
        p.recs.map((r) => ({ ...r, face: cad.handle(r.face) })),
      );
      return new Part(cad, id, scope, shape, recs, false);
    });
    g.separate = true;
    scope.run(() => {
      for (const p of parts) {
        for (const [k, v] of p.fine) g.fine.set(k, v);
        g.log.push(...p.log.map((r) => ({ ...r })));
        const put = <V>(
          to: Map<number, V[]>,
          from: Map<number, V[]>,
          h: (v: V) => V,
        ) => {
          for (const [k, list] of from)
            to.set(k, [...(to.get(k) ?? []), ...list.map(h)]);
        };
        put(g.faceInfos, p.faceInfos, (x) => ({
          face: cad.handle(x.face),
          info: x.info,
        }));
        put(g.edgeInfos, p.edgeInfos, (x) => ({
          edge: cad.handle(x.edge),
          info: x.info,
        }));
        put(g.faceEdges, p.faceEdges, (x) => ({
          face: cad.handle(x.face),
          edges: x.edges.map((e) => cad.handle(e)),
        }));
      }
    });
    // each body's pieces stand; a name held by two bodies is numbered again across both
    const owners = new Map<string, Set<number>>();
    parts.forEach((p, k) => {
      for (const r of p.recs)
        if (r.name) {
          const t = nameText(r.name);
          owners.set(t, (owners.get(t) ?? new Set()).add(k));
        }
    });
    if ([...owners.values()].some((s) => s.size > 1)) g.assignPieces();
    return g;
  }

  /** The library's box round the part (padded by its tolerance; cheap: no exact fit). */
  box(): { min: Vec3; max: Vec3 } {
    return this.scope.run(() => this.cad.bounds(this.shape));
  }

  /**
   * The separate bodies of a group, each its own part (its faces, names and measures; the
   * names keep their piece numbers). A part of one body gives one copy.
   */
  bodies(): Part[] {
    const cad = this.cad;
    const solids = this.scope.run(() => cad.solids(this.shape));
    if (solids.length < 2) return [this.copy({ measures: false })];
    return solids.map((s) => {
      const idx = this.scope.run(() => new FaceIndex(cad, cad.faces(s)));
      const scope = cad.scope();
      const b = scope.run(
        () =>
          new Part(
            cad,
            this.id,
            scope,
            cad.handle(s),
            this.recs
              .filter((r) => idx.find(r.face) >= 0)
              .map((r) => ({ ...r, face: cad.handle(r.face) })),
            false,
          ),
      );
      for (const [k, v] of this.fine) b.fine.set(k, v);
      b.log.push(...this.log.map((r) => ({ ...r })));
      scope.run(() => {
        const fh = new Set(cad.faces(s).map((f) => cad.hash(f)));
        const eh = new Set(cad.edges(s).map((e) => cad.hash(e)));
        for (const [h, v] of this.faceInfos)
          if (fh.has(h))
            b.faceInfos.set(
              h,
              v.map((x) => ({ face: cad.handle(x.face), info: x.info })),
            );
        for (const [h, v] of this.faceEdges)
          if (fh.has(h))
            b.faceEdges.set(
              h,
              v.map((x) => ({
                face: cad.handle(x.face),
                edges: x.edges.map((e) => cad.handle(e)),
              })),
            );
        for (const [h, v] of this.edgeInfos)
          if (eh.has(h))
            b.edgeInfos.set(
              h,
              v.map((x) => ({ edge: cad.handle(x.edge), info: x.info })),
            );
      });
      return b;
    });
  }

  /** The number of separate bodies (solids) the part holds: 1 unless it is a group. */
  bodyCount(): number {
    return this.scope.run(() => this.cad.solidCount(this.shape));
  }

  /**
   * A cut or a join on a group, body by body: the bodies whose box the tool's box meets are cut
   * alone (or fused with the tool into one body); the others stay as they are.
   */
  private combineBodies(kind: "cut" | "join", tool: Part): this {
    const t = performance.now();
    const cad = this.cad;
    this.scope.absorb(tool.scope);
    this.scope.run(() => {
      const solids = cad.solids(this.shape);
      const tb = cad.bounds(tool.shape);
      const pad = 1e-5;
      const meets = (s: ShapeRef) => {
        const b = cad.bounds(s);
        return [0, 1, 2].every(
          (k) => b.min[k]! <= tb.max[k]! + pad && tb.min[k]! <= b.max[k]! + pad,
        );
      };
      const hit = solids.filter(meets);
      const rest = solids.filter((s) => !meets(s));
      const where = `tool "${tool.id}" spans ${fmtP(tb.min)} to ${fmtP(tb.max)} m; part "${this.id}" holds ${solids.length} separate bodies`;
      if (!hit.length)
        throw new KernelError(
          kind === "cut" ? "boolean.miss" : "boolean.pieces",
          kind === "cut"
            ? `Cut "${tool.id}" does not touch part "${this.id}".`
            : `Join "${tool.id}" does not touch any body of part "${this.id}".`,
          where,
          "move the tool into the part",
        );
      const ops: { input: FaceIndex | null; history: History }[] = [];
      const made: ShapeRef[] = [];
      let changed = 0;
      try {
        if (kind === "cut")
          for (const s of hit) {
            const res = cad.cut(s, tool.shape);
            const dv = cad.volume(s) - cad.volume(res.shape);
            if (Math.abs(dv) > 1e-12) changed++;
            made.push(...cad.solids(res.shape));
            ops.push({
              input: new FaceIndex(cad, cad.faces(s)),
              history: res.history,
            });
          }
        else {
          const res =
            hit.length === 1
              ? cad.fuse(hit[0]!, tool.shape)
              : cad.fuseMany([...hit, tool.shape]);
          const n = cad.solidCount(res.shape);
          if (n > 1)
            throw new KernelError(
              "boolean.pieces",
              `Join "${tool.id}" leaves ${n} separate pieces with the bodies of "${this.id}" it reaches: it does not touch them all.`,
              where,
              "move the tool into contact with the body it joins",
            );
          changed = 1;
          made.push(...cad.solids(res.shape));
          ops.push({
            input: new FaceIndex(
              cad,
              hit.flatMap((s) => cad.faces(s)),
            ),
            history: res.history,
          });
        }
      } catch (e) {
        if (e instanceof KernelError) throw e;
        throw translate(
          e,
          kind,
          `${kind} "${tool.id}" on part "${this.id}"`,
          "move the tool so it overlaps the part by more than 0.00001 m, or avoid faces that only touch",
        );
      }
      if (kind === "cut" && !changed)
        throw new KernelError(
          "boolean.miss",
          `Cut "${tool.id}" does not touch part "${this.id}".`,
          where,
          "move the tool into the part",
        );
      const shape = cad.compound([...rest, ...made]);
      if (!validOf(cad, shape))
        throw new KernelError(
          "boolean.failed",
          `${kind} "${tool.id}" on part "${this.id}" made an invalid solid.`,
          `${where}; ${this.badPlaces(shape, tool)}`,
          "move the tool so its faces do not just touch the part's faces",
        );
      const toolFaces = new FaceIndex(cad, cad.faces(tool.shape));
      const owner = (f: ShapeRef) =>
        ops.findIndex((o) => o.input!.find(f) >= 0);
      const history: History = {
        modified: (f) => {
          const o = owner(f);
          if (o >= 0) return ops[o]!.history.modified(f);
          if (toolFaces.find(f) >= 0)
            return ops.flatMap((x) => x.history.modified(f));
          return [];
        },
        deleted: (f) => {
          const o = owner(f);
          if (o >= 0) return ops[o]!.history.deleted(f);
          if (toolFaces.find(f) >= 0)
            return ops.every((x) => x.history.deleted(f));
          return false;
        },
        generated: (e) => ops.flatMap((x) => x.history.generated(e)),
      };
      const toolSources = tool
        .sources()
        .map((s) =>
          kind === "cut"
            ? { face: s.face, name: { ...s.name, role: CUT_ROLE(s.name.role) } }
            : s,
        );
      const keep = { shape: this.shape, recs: this.recs };
      this.adopt(shape, [...this.sources(), ...toolSources], history, []);
      if (!this.measure().closed) {
        this.shape = keep.shape;
        this.recs = keep.recs;
        this.faceCache = null;
        this.edgeCache = null;
        throw new KernelError(
          "boolean.failed",
          `${kind} "${tool.id}" made an invalid solid (found once its edges were read).`,
          where,
          "move the tool so its faces do not just touch the part's faces",
        );
      }
    });
    for (const [k, v] of tool.fine) this.fine.set(k, v);
    this.record(kind, tool.id, t);
    return this;
  }

  /** Fuses `other` into this part without the one-piece check (for compound tools). */
  private fuseLoose(other: Part): void {
    const t = performance.now();
    this.scope.absorb(other.scope);
    this.scope.run(() => {
      let res;
      try {
        res = this.cad.fuse(this.shape, other.shape);
      } catch (e) {
        throw translate(
          e,
          "join",
          `compound of "${this.id}" and "${other.id}"`,
          "move the tools apart or into clear overlap",
        );
      }
      this.adopt(
        res.shape,
        [...this.sources(), ...other.sources()],
        res.history,
        [],
      );
    });
    for (const [k, v] of other.fine) this.fine.set(k, v);
    this.record("join", other.id, t);
  }

  private edgeIndex(names: string[], retry: string): number[] {
    const items = this.edgeTable().items;
    return names.map((n) => {
      const i = items.findIndex((e) => e.name === n);
      if (i < 0)
        throw unknownName(
          "edge",
          n,
          items.map((e) => e.name),
          retry,
        );
      return i;
    });
  }

  // ---------- internals ----------

  /** The part mapped by an affine matrix into a new part; `roleFn` renames every role. */
  private mapped(
    m: number[],
    roleFn: ((role: string) => string) | null,
    kind: OpKind,
    id: string,
    t: number,
  ): Part {
    const scope = this.cad.scope();
    const apply = (q: Vec3): Vec3 => [
      m[0] * q[0] + m[1] * q[1] + m[2] * q[2] + m[3],
      m[4] * q[0] + m[5] * q[1] + m[6] * q[2] + m[7],
      m[8] * q[0] + m[9] * q[1] + m[10] * q[2] + m[11],
    ];
    try {
      return scope.run(() => {
        let res;
        try {
          res = this.cad.transform(this.shape, m);
        } catch (e) {
          throw translate(
            e,
            kind,
            `${kind} "${id}" of part "${this.id}"`,
            "check the matrix or plane",
          );
        }
        const index = new FaceIndex(this.cad, this.cad.faces(res.shape));
        const names: (FaceName | null)[] = index.faces.map(() => null);
        const nameOf = (n: FaceName): FaceName =>
          roleFn ? { ...n, role: roleFn(n.role) } : { ...n };
        const missing: FaceRec[] = [];
        for (const r of this.recs) {
          if (!r.name) continue;
          let hit = false;
          for (const f of res.history.modified(r.face)) {
            const i = index.find(f);
            if (i >= 0 && !names[i]) {
              names[i] = nameOf(r.name);
              hit = true;
            }
          }
          if (!hit) missing.push(r);
        }
        // history gave nothing: the face that holds the mapped point of the source face
        for (const r of missing) {
          const q = apply(this.faceInfoOf(r.face).point);
          const i = index.faces.findIndex(
            (f, k) => !names[k] && this.cad.distanceToPoint(f, q) < SAME_POINT,
          );
          if (i >= 0) names[i] = { ...nameOf(r.name!), via: "geometry" };
        }
        const recs = index.faces.map((face, i) => ({
          face,
          name: names[i],
          piece: 0,
          pieces: 1,
        }));
        const part = new Part(this.cad, this.id, scope, res.shape, recs);
        part.log.push(...this.log);
        for (const [k, v] of this.fine) part.fine.set(k, v);
        part.record(kind, id, t);
        return part;
      });
    } catch (e) {
      scope.free();
      throw e;
    }
  }

  private face(name: string): FaceItem {
    const all = this.faceItems();
    name = withoutOp(name);
    const f =
      all.find((x) => x.name === name) ??
      all.find((x) => x.alias === name) ??
      (all.filter((x) => x.base === name).length === 1
        ? all.find((x) => x.base === name)
        : undefined);
    if (!f)
      throw new KernelError(
        "query.name",
        `No face is named "${name}".`,
        nearbyFaces(all, { name }),
        "use a name from faces()",
      );
    return f;
  }

  private static faceOf(
    cad: Cad,
    sec: ResolvedSection,
    lift: number,
  ): ShapeRef {
    // a hole runs against its outline (drawn the same way, the library makes an invalid face)
    const turn = (l: Prim[]) => Math.sign(signedArea(loopPolygon(l)));
    const outer = turn(sec.loops[0]);
    const wires = sec.loops.map((l, i) => {
      const w = cad.wire(edges3(sec.frame, l, lift));
      return i > 0 && turn(l) === outer ? cad.reversedWire(w) : w;
    });
    return cad.planarFace(wires[0], wires.slice(1));
  }

  private static finishNew(
    cad: Cad,
    id: string,
    scope: Scope,
    solid: ShapeRef,
    names: { face: ShapeRef; name: FaceName | null }[],
    kind: OpKind,
    t: number,
  ): Part {
    const recs = names.map((n) => ({
      face: n.face,
      name: n.name,
      piece: 0,
      pieces: 1,
    }));
    const part = new Part(cad, id, scope, solid, recs);
    if (!validOf(cad, solid) || cad.solidCount(solid) < 1)
      throw new KernelError(
        "library",
        `${kind} "${id}" made an invalid solid.`,
        `part "${id}"`,
        "check the section for very short segments or touching loops",
      );
    part.record(kind, id, t);
    return part;
  }

  private combine(kind: "cut" | "join" | "intersect", tool: Part): this {
    // a group of separate bodies: the bodies the tool reaches, each alone
    if (kind !== "intersect" && this.separate && this.bodyCount() > 1)
      return this.combineBodies(kind, tool);
    const t = performance.now();
    this.scope.absorb(tool.scope);
    const before = this.cad.volume(this.shape);
    this.scope.run(() => {
      let res;
      try {
        res =
          kind === "cut"
            ? this.cad.cut(this.shape, tool.shape)
            : kind === "join"
              ? this.cad.fuse(this.shape, tool.shape)
              : this.cad.common(this.shape, tool.shape);
      } catch (e) {
        throw translate(
          e,
          kind,
          `${kind} "${tool.id}" on part "${this.id}"`,
          "move the tool so it overlaps the part by more than 0.00001 m, or avoid faces that only touch",
        );
      }
      const after = this.cad.volume(res.shape);
      const tb = this.cad.bounds(tool.shape);
      const where = `tool "${tool.id}" spans ${fmtP(tb.min)} to ${fmtP(tb.max)} m; part "${this.id}" spans ${fmtP(this.cad.bounds(this.shape).min)} to ${fmtP(this.cad.bounds(this.shape).max)} m`;
      if (kind === "cut" && Math.abs(after - before) < 1e-12)
        throw new KernelError(
          "boolean.miss",
          `Cut "${tool.id}" does not touch part "${this.id}".`,
          where,
          "move the tool into the part",
        );
      if (kind === "intersect" && after < 1e-15)
        throw new KernelError(
          "boolean.empty",
          `Intersect with "${tool.id}" leaves nothing.`,
          where,
          "move the two parts so they overlap",
        );
      const solids = this.cad.solidCount(res.shape);
      if (kind === "join" && solids > 1)
        throw new KernelError(
          "boolean.pieces",
          `Join "${tool.id}" leaves ${solids} separate pieces: the parts do not touch.`,
          where,
          "move the parts into contact, or keep them as separate parts",
        );
      if (!validOf(this.cad, res.shape))
        throw new KernelError(
          "boolean.failed",
          `${kind} "${tool.id}" on part "${this.id}" made an invalid solid.`,
          `${where}; ${this.badPlaces(res.shape, tool)}`,
          "move the tool so its faces do not just touch the part's faces",
        );
      const toolSources = tool
        .sources()
        .map((s) =>
          kind === "cut"
            ? { face: s.face, name: { ...s.name, role: CUT_ROLE(s.name.role) } }
            : s,
        );
      const keep = { shape: this.shape, recs: this.recs };
      this.adopt(
        res.shape,
        [...this.sources(), ...toolSources],
        res.history,
        [],
      );
      // the same check once the edge table is read (it can fail only then): kept out
      if (!this.measure().closed) {
        this.shape = keep.shape;
        this.recs = keep.recs;
        this.faceCache = null;
        this.edgeCache = null;
        throw new KernelError(
          "boolean.failed",
          `${kind} "${tool.id}" made an invalid solid (found once its edges were read).`,
          where,
          "move the tool so its faces do not just touch the part's faces, or weld it with a small overlap",
        );
      }
    });
    for (const [k, v] of tool.fine) this.fine.set(k, v);
    this.record(kind, tool.id, t);
    return this;
  }

  /**
   * What the validity check finds bad in a boolean's result, for the refusal: up to three bad
   * faces and edges with their kind, their place and the input faces they lie on.
   */
  private badPlaces(result: ShapeRef, tool: Part): string {
    const cad = this.cad;
    const bad = cad.invalidParts(result);
    if (!bad.faces.length && !bad.edges.length)
      return "the check names no single face or edge (the solid as a whole is bad)";
    const inputs = [...this.sources(), ...tool.sources()];
    const near = (s: ShapeRef): string => {
      const box = cad.bounds(s);
      const names = new Set<string>();
      for (const src of inputs) {
        const b = cad.bounds(src.face);
        if (
          b.max[0] < box.min[0] ||
          b.min[0] > box.max[0] ||
          b.max[1] < box.min[1] ||
          b.min[1] > box.max[1] ||
          b.max[2] < box.min[2] ||
          b.min[2] > box.max[2]
        )
          continue;
        if (cad.distance(src.face, s) < 1e-6)
          names.add(`${src.name.op}:${src.name.role}`);
        if (names.size >= 4) break;
      }
      return names.size ? ` on ${[...names].join(", ")}` : "";
    };
    const mid = (s: ShapeRef): Vec3 => {
      const b = cad.bounds(s, true);
      return [0, 1, 2].map((k) => (b.min[k] + b.max[k]) / 2) as Vec3;
    };
    const lines = [
      ...bad.faces.slice(0, 3).map((f) => {
        const i = cad.faceInfo(f);
        return `bad face (${i.surface.toLowerCase()}, ${fmt(i.area * 1e6)} mm2) at ${fmtP(mid(f))} m${near(f)}`;
      }),
      ...bad.edges.slice(0, 3).map((e) => {
        const i = cad.edgeInfo(e);
        return `bad edge (${i.curve.toLowerCase()}, ${fmt(i.length)} m) at ${fmtP(i.mid)} m${near(e)}`;
      }),
    ];
    const more =
      bad.faces.length + bad.edges.length - lines.length > 0
        ? `; and ${bad.faces.length + bad.edges.length - lines.length} more`
        : "";
    return `${bad.faces.length} bad face(s), ${bad.edges.length} bad edge(s): ${lines.join("; ")}${more}`;
  }

  private finish(
    kind: "chamfer" | "fillet",
    id: string,
    query: EdgeQuery,
    size: number,
    sizes?: Record<string, number>,
    ask = false,
  ): this {
    const t = performance.now();
    const res = this.edges(query);
    if (!res.items.length)
      throw new KernelError(
        "finish.none",
        `${kind} "${id}": no edge matches.`,
        res.note,
        "query edges with edges() and pass a query that finds them",
      );
    const table = this.edgeTable();
    const idx = res.items.map((e) => table.items.indexOf(e));
    const edges = idx.map((i) => table.refs[i]);
    const sizeKey = kind === "chamfer" ? "distance" : "radius";
    const unknown = Object.keys(sizes ?? {}).filter(
      (n) => !res.items.some((e) => e.name === n),
    );
    if (unknown.length)
      throw new KernelError(
        "finish.none",
        `${kind} "${id}": sizes name edges that are not selected: ${unknown.map((n) => `"${n}"`).join(", ")}.`,
        `selected: ${res.items
          .slice(0, 6)
          .map((e) => `"${e.name}"`)
          .join(", ")}${res.items.length > 6 ? " ..." : ""}`,
        "name only selected edges in sizes, or widen the edge query",
      );
    const own = res.items.map((e) => sizes?.[e.name] ?? size);
    const limits = this.limitsOf(idx);
    const tooShort = limits.filter((l, k) => l.allows <= own[k]);
    const perEdge = sizes !== undefined && Object.keys(sizes).length > 0;
    // uniform: one value v for every edge; per edge: the too-short edges are capped at v, the rest keep their sizes
    const sizesAt = (v: number) =>
      perEdge
        ? own.map((s, k) => (limits[k].allows <= s ? Math.min(s, v) : s))
        : v;
    const run = (v: number | number[]) =>
      kind === "chamfer"
        ? this.cad.chamfer(this.shape, edges, v)
        : this.cad.fillet(this.shape, edges, v);
    const works = (v: number): boolean => {
      try {
        return validOf(this.cad, run(sizesAt(v)).shape);
      } catch (e) {
        if (e instanceof CadError) return false;
        throw e;
      }
    };
    let done = false;
    if (tooShort.length === 0 || ask) {
      this.scope.run(() => {
        try {
          const r = run(perEdge ? own : size);
          if (validOf(this.cad, r.shape)) {
            const generated = idx.map((i, k) => ({
              edge: edges[k],
              name: {
                op: id,
                role: `${kind}[${table.items[i].name}]`,
                via: "history" as const,
              },
            }));
            this.adopt(r.shape, this.sources(), r.history, generated);
            done = true;
          }
        } catch (e) {
          if (!(e instanceof CadError))
            throw translate(e, kind, `${kind} "${id}"`, "");
        }
      });
    }
    if (done) {
      this.record(kind, id, t);
      return this;
    }
    const capped = perEdge && tooShort.length ? tooShort : limits;
    const best = this.scope.run(() =>
      search(
        Math.min(
          perEdge ? Math.max(...own) : size,
          ...capped.map((l) => l.allows),
        ),
        works,
      ),
    );
    const what = kind === "chamfer" ? "Chamfer" : "Fillet";
    const listed = tooShort
      .slice(0, 6)
      .map(
        (l) => `edge "${l.edge}" at ${fmtP(l.at)} m allows ${fmt(l.allows)} m`,
      );
    const more = tooShort.length > 6 ? `, and ${tooShort.length - 6} more` : "";
    const asked = perEdge ? "The sizes" : `${what} ${fmt(size)} m`;
    const head =
      tooShort.length > 0
        ? `${perEdge ? `${what} sizes are` : `${asked} is`} too large for ${tooShort.length} of ${edges.length} edges${tooShort.length === 1 ? `, limiting edge "${tooShort[0].edge}"` : ""}.`
        : `${asked} failed on ${edges.length} edges, though no single edge is too short by its faces.`;
    let retry = "select fewer edges; no size down to 0.00001 m works";
    if (best !== null && perEdge) {
      const fixed: Record<string, number> = { ...sizes };
      res.items.forEach((e, k) => {
        const v = sizesAt(best);
        if ((v as number[])[k] !== own[k]) fixed[e.name] = (v as number[])[k];
      });
      retry = `${kind}({ id: "${id}", edges: ${JSON.stringify(query)}, ${sizeKey}: ${fmt(size)}, sizes: ${JSON.stringify(fixed)} })`;
    } else if (best !== null)
      retry = `${kind}({ id: "${id}", edges: ${JSON.stringify(query)}, ${sizeKey}: ${fmt(best)} })`;
    const largest =
      best === null
        ? ""
        : perEdge && tooShort.length
          ? ` The largest value that works on the limiting edges is ${fmt(best)} m.`
          : ` The largest value that works for the whole selection is ${fmt(best)} m.`;
    throw new FinishError(
      head + largest,
      listed.join("; ") + more,
      retry,
      tooShort,
      best,
    );
  }

  /** Per edge: how large a finish its two faces allow (distance to the nearest edge of each face that does not touch it). */
  /**
   * `cap` (metres): only neighbours that could limit an edge below `cap` are measured (their
   * boxes come nearer than twice `cap`); an edge no neighbour limits that much allows Infinity.
   * Without it every neighbour is measured.
   */
  private limitsOf(idx: number[], cap = Infinity): TooShort[] {
    const table = this.edgeTable();
    const selected = idx.map((i) => table.refs[i]);
    const byHash = new Map<number, ShapeRef[]>();
    for (const e of selected) {
      const h = this.cad.hash(e);
      byHash.set(h, [...(byHash.get(h) ?? []), e]);
    }
    const isSelected = (o: ShapeRef) =>
      (byHash.get(this.cad.hash(o)) ?? []).some((e) => this.cad.same(e, o));
    const boxes = new Map<ShapeRef, { min: Vec3; max: Vec3 }>();
    const box = (e: ShapeRef) => {
      let b = boxes.get(e);
      if (!b) {
        // plain numbers: the box's library objects are freed at once
        const sc = this.cad.scope();
        boxes.set(e, (b = sc.run(() => this.cad.bounds(e))));
        sc.free();
      }
      return b;
    };
    const boxGap = (
      a: { min: Vec3; max: Vec3 },
      b: { min: Vec3; max: Vec3 },
    ) => {
      let s = 0;
      for (let k = 0; k < 3; k++) {
        const d = Math.max(0, a.min[k] - b.max[k], b.min[k] - a.max[k]);
        s += d * d;
      }
      return Math.sqrt(s);
    };
    return idx.map((i) => {
      const item = table.items[i];
      const edge = table.refs[i];
      let allows = Infinity;
      let near: Vec3 | undefined;
      for (const fi of table.faceIdx[i]) {
        for (const other of this.edgesOfFace(this.recs[fi].face)) {
          if (this.cad.same(other, edge)) continue;
          const o = this.edgeInfoOf(other);
          // a neighbour that meets this edge at one of its ends (within the library's
          // tolerance, which leaves ends up to a few micrometres apart) does not limit it
          if (
            [o.start, o.end].some(
              (p) =>
                dist(p, item.start) < END_POINT ||
                dist(p, item.end) < END_POINT,
            )
          )
            continue;
          if (cap !== Infinity && boxGap(box(other), box(edge)) >= 2 * cap)
            continue;
          const gap = this.cad.distance(other, edge);
          const v = isSelected(other) ? gap / 2 : gap;
          if (v < allows) {
            allows = v;
            near = o.mid;
          }
        }
      }
      const out: TooShort = {
        edge: item.name,
        at: item.mid,
        length: item.length,
        allows,
      };
      if (near) out.near = near;
      return out;
    });
  }

  private fillConvexity(items: EdgeItem[]): void {
    const table = this.edgeTable();
    for (const e of items) {
      if (e.convexity) continue;
      const i = table.items.indexOf(e);
      const [fa, fb] = table.faceIdx[i];
      if (fb === undefined) {
        e.convexity = "smooth";
        continue;
      }
      const A = this.recs[fa].face;
      const B = this.recs[fb].face;
      const n1 = this.cad.normalAt(A, e.mid);
      const n2 = this.cad.normalAt(B, e.mid);
      if (dot(n1, n2) > Math.cos((2 * Math.PI) / 180)) {
        e.convexity = "smooth";
        continue;
      }
      // a direction inside face A, square to the edge: the side nearer to A's material
      const tdir = this.cad.tangent(table.refs[i]);
      const d = normv(cross3(n1, tdir));
      const step = Math.min(1e-4, e.length / 4);
      const pPlus = addv(e.mid, d, step);
      const pMinus = addv(e.mid, d, -step);
      const into =
        this.cad.distanceToPoint(A, pPlus) <=
        this.cad.distanceToPoint(A, pMinus)
          ? d
          : ([-d[0], -d[1], -d[2]] as Vec3);
      e.convexity = dot(n2, into) < 0 ? "convex" : "concave";
    }
  }

  private sources(): Source[] {
    return this.recs
      .filter((r) => r.name)
      .map((r) => ({ face: r.face, name: r.name! }));
  }

  /** Name every face of `shape` from the operation's history, then by geometry for the rest. */
  private adopt(
    shape: ShapeRef,
    sources: Source[],
    history: History,
    generated: { edge: ShapeRef; name: FaceName }[],
  ): void {
    const index = new FaceIndex(this.cad, this.cad.faces(shape));
    const names: (FaceName | null)[] = index.faces.map(() => null);
    for (const s of sources) {
      if (history.deleted(s.face)) continue;
      const mods = history.modified(s.face);
      for (const m of mods.length ? mods : [s.face]) {
        const i = index.find(m);
        if (i >= 0 && !names[i]) names[i] = { ...s.name, via: "history" };
      }
    }
    for (const g of generated)
      for (const m of history.generated(g.edge)) {
        const i = index.find(m);
        if (i >= 0 && !names[i]) names[i] = { ...g.name, via: "history" };
      }
    const pending = names.map((n, i) => (n ? -1 : i)).filter((i) => i >= 0);
    if (pending.length) {
      const srcInfo = sources.map((s) => ({
        s,
        info: this.faceInfoOf(s.face),
      }));
      for (const i of pending) {
        const info = this.faceInfoOf(index.faces[i]);
        const hit = srcInfo.find(({ s, info: si }) => {
          if (si.surface !== info.surface) return false;
          if (
            info.surface === "PLANE" &&
            Math.abs(dot(si.normal, info.normal)) < 0.9999
          )
            return false;
          return this.cad.distanceToPoint(s.face, info.point) < SAME_POINT;
        });
        if (hit) names[i] = { ...hit.s.name, via: "geometry" };
        else if (generated.length) {
          let best = generated[0];
          let bestD = Infinity;
          for (const g of generated) {
            const d = this.cad.distanceToPoint(g.edge, info.point);
            if (d < bestD) {
              bestD = d;
              best = g;
            }
          }
          names[i] = { ...best.name, via: "geometry" };
        }
      }
    }
    this.setFaces(shape, index, names);
  }

  private setFaces(
    shape: ShapeRef,
    index: FaceIndex,
    names: (FaceName | null)[],
  ): void {
    this.shape = shape;
    this.recs = index.faces.map((face, i) => ({
      face,
      name: names[i],
      piece: 0,
      pieces: 1,
    }));
    this.faceCache = null;
    this.edgeCache = null;
    this.assignPieces();
  }

  /** Pieces of one name get an index ordered along the face's own frame (see the file header). */
  private assignPieces(): void {
    const groups = new Map<string, number[]>();
    this.recs.forEach((r, i) => {
      if (!r.name) return;
      const k = nameText(r.name);
      groups.set(k, [...(groups.get(k) ?? []), i]);
    });
    for (const list of groups.values()) {
      if (list.length === 1) continue;
      const infos = list.map((i) => this.faceInfoOf(this.recs[i].face));
      const planar = infos.every((f) => f.surface === "PLANE");
      const n = infos[0].normal;
      const u = xDirFor(n);
      const v = cross3(n, u);
      const key = (c: Vec3): number[] =>
        planar
          ? [round5(dot(c, u)), round5(dot(c, v))]
          : [round5(c[0]), round5(c[1]), round5(c[2])];
      const order = list.map((i, k) => ({ i, key: key(infos[k].centre) }));
      order.sort((a, b) => {
        for (let k = 0; k < a.key.length; k++)
          if (a.key[k] !== b.key[k]) return a.key[k] - b.key[k];
        return 0;
      });
      order.forEach((o, k) => {
        this.recs[o.i].piece = k;
        this.recs[o.i].pieces = list.length;
      });
    }
  }

  /** The library's face measure, from the cache while the face is the same (same orientation too). */
  private faceInfoOf(face: ShapeRef): FaceInfo {
    const h = this.cad.hash(face);
    const b = this.faceInfos.get(h);
    const hit = b?.find((x) => this.cad.equal(x.face, face));
    if (hit) return hit.info;
    const info = this.cad.faceInfo(face);
    if (b) b.push({ face, info });
    else this.faceInfos.set(h, [{ face, info }]);
    return info;
  }

  /** The edges of a face, from the cache while the face is the same. */
  private edgesOfFace(face: ShapeRef): ShapeRef[] {
    const h = this.cad.hash(face);
    const b = this.faceEdges.get(h);
    const hit = b?.find((x) => this.cad.equal(x.face, face));
    if (hit) return hit.edges;
    const edges = this.cad.edges(face);
    if (b) b.push({ face, edges });
    else this.faceEdges.set(h, [{ face, edges }]);
    return edges;
  }

  /** The library's edge measure, from the cache while the edge is the same (ends in either order). */
  private edgeInfoOf(edge: ShapeRef): EdgeInfo {
    const h = this.cad.hash(edge);
    const b = this.edgeInfos.get(h);
    const hit = b?.find((x) => this.cad.same(x.edge, edge));
    if (hit) return hit.info;
    const info = this.cad.edgeInfo(edge);
    if (b) b.push({ edge, info });
    else this.edgeInfos.set(h, [{ edge, info }]);
    return info;
  }

  private faceItems(): FaceItem[] {
    if (this.faceCache) return this.faceCache;
    this.faceCache = this.recs.map((r) => {
      const info = this.faceInfoOf(r.face);
      const base = r.name ? nameText(r.name) : "(unnamed)";
      return {
        name: r.pieces > 1 ? `${base}#${r.piece}` : base,
        base,
        op: r.name?.op ?? "",
        role: r.name?.role ?? "",
        piece: r.piece,
        surface: info.surface,
        planar: info.surface === "PLANE",
        centre: info.centre,
        point: info.point,
        normal: info.normal,
        area: info.area,
      };
    });
    if (this.recs.some((r) => r.pieces > 1)) this.setAliases(this.faceCache);
    return this.faceCache;
  }

  /** A piece's alias: its base name and the first (sorted) face name only it touches in its group. */
  private setAliases(items: FaceItem[]): void {
    const table = this.edgeTable();
    const near = items.map(() => new Set<string>());
    for (const list of table.faceIdx)
      for (const a of list)
        for (const b of list) if (a !== b) near[a].add(items[b].base);
    const groups = new Map<string, number[]>();
    items.forEach((it, i) => {
      if (this.recs[i].pieces > 1)
        groups.set(it.base, [...(groups.get(it.base) ?? []), i]);
    });
    for (const [base, list] of groups)
      for (const i of list) {
        const own = [...near[i]]
          .filter(
            (n) => n !== base && !list.some((j) => j !== i && near[j].has(n)),
          )
          .sort();
        if (own.length) items[i].alias = `${base}#${own[0]}`;
      }
  }

  private edgeTable(): {
    items: EdgeItem[];
    refs: ShapeRef[];
    faceIdx: number[][];
  } {
    if (this.edgeCache) return this.edgeCache;
    const faces = this.faceItems();
    const refs: ShapeRef[] = [];
    const faceIdx: number[][] = [];
    const buckets = new Map<number, number[]>();
    this.recs.forEach((r, fi) => {
      for (const e of this.edgesOfFace(r.face)) {
        const h = this.cad.hash(e);
        const b = buckets.get(h) ?? [];
        let idx = b.find((i) => this.cad.same(refs[i], e));
        if (idx === undefined) {
          idx = refs.length;
          refs.push(e);
          faceIdx.push([]);
          b.push(idx);
          buckets.set(h, b);
        }
        if (!faceIdx[idx].includes(fi)) faceIdx[idx].push(fi);
      }
    });
    const items: EdgeItem[] = refs.map((e, i) => {
      const info = this.edgeInfoOf(e);
      const fl = faceIdx[i];
      const pair = [faces[fl[0]].name, faces[fl[1] ?? fl[0]].name].sort() as [
        string,
        string,
      ];
      return {
        name: `${pair[0]}|${pair[1]}`,
        faces: pair,
        start: info.start,
        mid: info.mid,
        end: info.end,
        length: info.length,
        kind:
          info.curve === "LINE"
            ? "line"
            : info.curve === "CIRCLE"
              ? "arc"
              : "curve",
        ...(info.radius !== undefined ? { radius: info.radius } : {}),
      };
    });
    // the same two faces meeting more than once: index by position
    const groups = new Map<string, number[]>();
    items.forEach((it, i) =>
      groups.set(it.name, [...(groups.get(it.name) ?? []), i]),
    );
    for (const list of groups.values()) {
      if (list.length < 2) continue;
      list.sort((a, b) => {
        const p = items[a].mid;
        const q = items[b].mid;
        for (let k = 0; k < 3; k++)
          if (round5(p[k]) !== round5(q[k])) return round5(p[k]) - round5(q[k]);
        return 0;
      });
      list.forEach((i, k) => (items[i].name = `${items[i].name}#${k}`));
    }
    this.edgeCache = { items, refs, faceIdx };
    return this.edgeCache;
  }

  private record(kind: OpKind, op: string, t: number): void {
    this.log.push({
      op,
      kind,
      ms: performance.now() - t,
      faces: this.recs.length,
      unnamed: this.unnamedCount,
    });
  }
}

// ---------- helpers ----------

const opOf = (faceName: string): string => faceName.split(":")[0];

/** Parts whose loosest vertex is over this (m) are named when a join fails. */
const LOOSE_PART = 1e-4;

/** The parts (loosest first, at most three) with a vertex looser than LOOSE_PART, or "". */
function looseParts(cad: Cad, parts: Part[]): string {
  const sc = cad.scope();
  try {
    return sc.run(() => {
      const l = parts
        .map((p) => ({ id: p.id, t: cad.tolerance(p.shape) }))
        .filter((x) => x.t.vertex > LOOSE_PART)
        .sort((a, b) => b.t.vertex - a.t.vertex);
      return l.length
        ? `Loose: ${l
            .slice(0, 3)
            .map(
              (x) =>
                `"${x.id}" has a vertex ${(x.t.vertex * 1000).toFixed(2)} mm loose at ${fmtP(x.t.at)} m (the library bridged a gap there)`,
            )
            .join("; ")}${l.length > 3 ? `; and ${l.length - 3} more` : ""}`
        : "";
    });
  } finally {
    sc.free();
  }
}

/** Which parts ended in the pieces apart from the largest one: "apart: "a", "b" (2 pieces)". */
function piecesApart(cad: Cad, shape: ShapeRef, parts: Part[]): string {
  const sc = cad.scope();
  try {
    return sc.run(() => {
      const sol = cad.solids(shape);
      const vol = sol.map((s) => cad.volume(s));
      const main = vol.indexOf(Math.max(...vol));
      const apart: string[] = [];
      for (const p of parts) {
        const f = cad.faces(p.shape)[0];
        if (!f) continue;
        const pt = cad.faceInfo(f).point;
        let best = main;
        let bd = Infinity;
        sol.forEach((s, k) => {
          const d = cad.distanceToPoint(s, pt);
          if (d < bd) {
            bd = d;
            best = k;
          }
        });
        if (best !== main) apart.push(`"${p.id}"`);
      }
      return apart.length
        ? `Apart from the largest piece: ${apart.slice(0, 8).join(", ")}${apart.length > 8 ? ` and ${apart.length - 8} more` : ""}`
        : "No part lies wholly apart (the pieces are slivers)";
    });
  } finally {
    sc.free();
  }
}

/**
 * The checks a one-call join's result must pass besides one valid solid: its volume between
 * the largest input's and the inputs' sum (1e-6 of it either way), its faces at most twice the
 * inputs' in all, its loosest vertex at most twice the loosest input's plus 10 um. The first
 * that fails, as a sentence; "" when it passes.
 */
export function joinGuard(
  cad: Cad,
  result: ShapeRef,
  inputs: ShapeRef[],
): string {
  const vols = inputs.map((s) => cad.volume(s));
  const sum = vols.reduce((a, v) => a + v, 0);
  const big = Math.max(...vols);
  const v = cad.volume(result);
  const slack = 1e-6 * sum;
  if (v < big - slack || v > sum + slack)
    return `its volume ${v.toExponential(6)} m3 lies outside the largest part's ${big.toExponential(6)} and the sum ${sum.toExponential(6)} m3`;
  const faces = inputs.reduce((a, s) => a + cad.faces(s).length, 0);
  const f = cad.faces(result).length;
  if (f > 2 * faces)
    return `it has ${f} faces, more than twice the parts' ${faces}`;
  const tin = Math.max(...inputs.map((s) => cad.tolerance(s).vertex));
  const tr = cad.tolerance(result);
  if (tr.vertex > 2 * tin + 1e-5)
    return `it has a vertex ${(tr.vertex * 1000).toFixed(3)} mm loose at ${fmtP(tr.at)} m, the parts at most ${(tin * 1000).toFixed(3)} mm`;
  return "";
}

/**
 * The library's validity check on the geometry only: mesh data that a read of this or another
 * part left on shared faces and edges is dropped first (the check reads it, and it can fail
 * where the geometry is sound).
 */
function validOf(cad: Cad, shape: ShapeRef): boolean {
  cad.clean(shape);
  return cad.isValid(shape);
}

/** Row-major 3x4 matrix of a Motion: turn X, then Y, then Z about `about`, then move. */
function motionMatrix(mo: Motion): number[] {
  const [ax, ay, az] = (mo.turn ?? [0, 0, 0]).map((d) => (d * Math.PI) / 180);
  const cx = Math.cos(ax);
  const sx = Math.sin(ax);
  const cy = Math.cos(ay);
  const sy = Math.sin(ay);
  const cz = Math.cos(az);
  const sz = Math.sin(az);
  // R = Rz * Ry * Rx
  const R = [
    [cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx],
    [sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx],
    [-sy, cy * sx, cy * cx],
  ];
  const c = mo.about ?? [0, 0, 0];
  const mv = mo.move ?? [0, 0, 0];
  return R.flatMap((row, r) => [
    ...row,
    c[r] - (row[0] * c[0] + row[1] * c[1] + row[2] * c[2]) + mv[r],
  ]);
}

/** Why a 3x4 matrix is not a rotation plus a move, or "" when it is. */
function rigidFault(m: number[]): string {
  const col = (k: number): Vec3 => [m[k], m[4 + k], m[8 + k]];
  const cols = [col(0), col(1), col(2)];
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) {
      const d = dot(cols[i], cols[j]);
      if (Math.abs(d - (i === j ? 1 : 0)) > 1e-6)
        return i === j ? "it scales" : "it shears";
    }
  const det = dot(cols[0], cross3(cols[1], cols[2]));
  return det < 0 ? "it is a mirror" : "";
}

function mirrorPlaneOf(
  plane: MirrorPlane,
  id: string,
  part: string,
): { n: Vec3; p: Vec3 } {
  if (plane === "x") return { n: [1, 0, 0], p: [0, 0, 0] };
  if (plane === "y") return { n: [0, 1, 0], p: [0, 0, 0] };
  if (plane === "z") return { n: [0, 0, 1], p: [0, 0, 0] };
  const l =
    typeof plane === "object" && plane && Array.isArray(plane.normal)
      ? Math.hypot(plane.normal[0], plane.normal[1], plane.normal[2])
      : 0;
  if (!(l > 1e-12))
    throw new KernelError(
      "mirror.plane",
      `Mirror "${id}": the plane has no direction.`,
      `part "${part}", plane ${JSON.stringify(plane)}`,
      'give "x", "y", "z" or { normal: [1, 0, 0], point: [0, 0, 0] }',
    );
  const nn = plane as { normal: Vec3; point?: Vec3 };
  return {
    n: [nn.normal[0] / l, nn.normal[1] / l, nn.normal[2] / l],
    p: nn.point ?? [0, 0, 0],
  };
}

function sizeOf(b: { min: Vec3; max: Vec3 }): Vec3 {
  return [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];
}

function resolveOn(spec: SectionSpec, on?: Part): ResolvedSection {
  if (spec.on) {
    if (!on)
      throw new KernelError(
        "section.plane",
        `The section is drawn on face "${spec.on}", but no part was given.`,
        "",
        "pass the part as the last argument, or use a named plane",
      );
    return resolveSection(spec, on.frameOn(spec.on));
  }
  return resolveSection(spec);
}

/**
 * One piece of a `curvePrism` loop: a line (two poles, no knots) or a non-rational B-spline
 * (poles, knots strictly rising, multiplicities, degree; ends clamped: end multiplicity degree + 1).
 */
export interface CurvePiece {
  name: string;
  poles: V2[];
  knots?: number[];
  mults?: number[];
  degree?: number;
}

/** Points along a clamped B-spline piece, `per` per knot span (de Boor). */
export function splinePoints(c: CurvePiece, per: number): V2[] {
  const p = c.degree ?? 3;
  const flat: number[] = [];
  (c.knots ?? []).forEach((k, i) => {
    for (let j = 0; j < (c.mults ?? [])[i]; j++) flat.push(k);
  });
  const at = (u: number): V2 => {
    let s = p;
    while (s + 1 < flat.length - p - 1 && flat[s + 1] <= u) s++;
    const d = c.poles.slice(s - p, s + 1).map((q) => [q[0], q[1]] as V2);
    for (let r = 1; r <= p; r++)
      for (let j = p; j >= r; j--) {
        const i = s - p + j;
        const den = flat[i + p - r + 1] - flat[i];
        const al = den > 0 ? (u - flat[i]) / den : 0;
        d[j] = [
          (1 - al) * d[j - 1][0] + al * d[j][0],
          (1 - al) * d[j - 1][1] + al * d[j][1],
        ];
      }
    return d[p];
  };
  const ks = c.knots ?? [];
  const out: V2[] = [];
  for (let i = 0; i + 1 < ks.length; i++)
    for (let k = 0; k < per; k++)
      out.push(at(ks[i] + ((ks[i + 1] - ks[i]) * k) / per));
  out.push(c.poles[c.poles.length - 1]);
  return out;
}

function wrap<T>(
  fn: () => T,
  op: string,
  id: string,
  retry: string,
  code?: KernelError["code"],
): T {
  try {
    return fn();
  } catch (e) {
    const k = translate(e, op, `${op} "${id}"`, retry);
    if (code && k.code === "library")
      throw new KernelError(
        code,
        `${op} "${id}" failed in the CAD library.`,
        k.place,
        retry,
        k.libraryMessage,
      );
    throw k;
  }
}

/** Largest value in (0, bound] that works: just under the bound first, then halving, 0.01 mm steps, at most 12 tries. */
function search(bound: number, works: (v: number) => boolean): number | null {
  const first = Math.floor(bound * 0.999 * 1e5) / 1e5;
  if (first > 0 && works(first)) return first;
  let best: number | null = null;
  let lo = 0;
  let hi = bound;
  for (let i = 0; i < 12; i++) {
    const mid = Math.floor(((lo + hi) / 2) * 1e5) / 1e5;
    if (mid <= 0) break;
    if (works(mid)) {
      best = mid;
      lo = mid;
    } else hi = mid;
  }
  return best;
}

function arcStartTangent(a: Vec3, m: Vec3, b: Vec3): Vec3 {
  const u = addv(m, a, -1);
  const w = addv(b, a, -1);
  const n = cross3(u, w);
  const nn = dot(n, n);
  if (nn < 1e-30) return normv(w);
  // circumcentre of a, m, b
  const term1 = cross3(n, u).map((x) => (x * dot(w, w)) / (2 * nn)) as Vec3;
  const term2 = cross3(w, n).map((x) => (x * dot(u, u)) / (2 * nn)) as Vec3;
  const centre = addv(addv(a, term1), term2);
  const r = addv(a, centre, -1);
  const tdir = normv(cross3(n, r));
  return dot(tdir, u) >= 0 ? tdir : ([-tdir[0], -tdir[1], -tdir[2]] as Vec3);
}

/** Names the faces of a built solid: sides from the drawn segments, caps from the ends. */
function nameSides(
  cad: Cad,
  built: {
    solid: ShapeRef;
    history: History;
    first: ShapeRef | null;
    last: ShapeRef | null;
  },
  profiles: { edges: ShapeRef[]; frame: Frame; loops: Prim[][] }[],
  id: string,
): { face: ShapeRef; name: FaceName | null }[] {
  const index = new FaceIndex(cad, cad.faces(built.solid));
  const names: (FaceName | null)[] = index.faces.map(() => null);
  const onEdges: { mid: Vec3; name: string }[] = [];
  for (const prof of profiles) {
    const prims = prof.loops.flat();
    for (const e of prof.edges) {
      const mid3 = cad.edgeInfo(e).mid;
      const mid2 = to2(prof.frame, mid3);
      let best: Prim | null = null;
      let bestD = Infinity;
      for (const p of prims) {
        const d = distanceToPrim(p, mid2);
        if (d < bestD) {
          bestD = d;
          best = p;
        }
      }
      if (!best) continue;
      onEdges.push({ mid: mid3, name: best.name });
      let gen: ShapeRef[] = [];
      try {
        gen = built.history.generated(e);
      } catch {
        gen = [];
      }
      for (const f of gen) {
        const i = index.find(f);
        if (i >= 0 && !names[i])
          names[i] = { op: id, role: `side.${best.name}`, via: "history" };
      }
    }
  }
  for (const [shape, role] of [
    [built.first, "cap.start"],
    [built.last, "cap.end"],
  ] as const) {
    if (!shape) continue;
    const faces = cad.faces(shape);
    for (const f of faces.length ? faces : [shape]) {
      const i = index.find(f);
      if (i >= 0) names[i] = { op: id, role, via: "history" };
    }
  }
  // history gave nothing (a revolved segment touching the axis): the face the drawn segment lies on
  index.faces.forEach((face, i) => {
    if (names[i]) return;
    const hit = onEdges.find(
      (o) => cad.distanceToPoint(face, o.mid) < SAME_POINT,
    );
    if (hit) names[i] = { op: id, role: `side.${hit.name}`, via: "geometry" };
  });
  return index.faces.map((face, i) => ({ face, name: names[i] }));
}
