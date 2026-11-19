// Interface to the CAD (boundary representation) library: OpenCascade through replicad.
// This is the only file that imports replicad or replicad-opencascadejs.
//
// Units: our interface is in metres. The library is unitless; we hand it millimetres
// (MM_PER_M = 1000) because its fixed tolerances (1e-7) suit part sizes of millimetres
// to metres. Every value crosses this file's boundary converted exactly once.

import { PointWeld } from "./mesh.ts";
import { ScopeStack, type Scope as DisposeScope } from "./scope.ts";

export const MM_PER_M = 1000;

export type Vec3 = [number, number, number];
export type Vec2 = [number, number];

/** An opaque handle on a library shape (solid, face or edge). */
export interface ShapeRef {
  readonly __cadShape: true;
}

/** A plane in space: origin, in-plane x direction, normal. Metres. The plane's y direction is normal x xDir. */
export interface Frame {
  origin: Vec3;
  xDir: Vec3;
  normal: Vec3;
}

export type Segment = { to: Vec2 } | { to: Vec2; through: Vec2 };

/** A closed outline in the frame's 2D coordinates (metres). */
export type Outline =
  | { start: Vec2; segments: Segment[]; inset?: number }
  | { circle: { center: Vec2; radius: number } };

export interface FaceInfo {
  surface: string;
  /** Centre of area (metres); may lie off a curved or holed face. */
  centre: Vec3;
  /** A point that lies on the face (metres). */
  point: Vec3;
  /** Normal at that point, outward. */
  normal: Vec3;
  area: number;
}

export interface EdgeInfo {
  start: Vec3;
  end: Vec3;
  mid: Vec3;
  length: number;
  curve: string;
  /** Radius when the curve is a circle or an arc of one, metres. */
  radius?: number;
}

/** A primitive edge in space (metres). */
export type Edge3 =
  | { kind: "line"; a: Vec3; b: Vec3 }
  | { kind: "arc"; a: Vec3; m: Vec3; b: Vec3 }
  | { kind: "circle"; center: Vec3; normal: Vec3; radius: number }
  /** A non-rational B-spline: poles, knots with their multiplicities, degree (one exact curve). */
  | {
      kind: "spline";
      poles: Vec3[];
      knots: number[];
      mults: number[];
      degree: number;
    };

/** A solid made from a profile with the library's history (sides from profile edges, caps). */
export interface BuiltSolid {
  solid: ShapeRef;
  history: History;
  /** Start and end caps; null when the operation makes none (full revolve). */
  first: ShapeRef | null;
  last: ShapeRef | null;
}

/** Frees every library object made while it was the current scope. */
export interface Scope {
  run<T>(fn: () => T): T;
  /** Takes over another scope's objects (they are freed with this one). */
  absorb(other: Scope): void;
  /** Deletes the objects; returns how many. */
  free(): number;
  readonly size: number;
}

export interface History {
  /** Faces of the result that come from this input face; [] when deleted. */
  modified(input: ShapeRef): ShapeRef[];
  deleted(input: ShapeRef): boolean;
  /** Faces of the result made from an input edge or face (chamfer and fillet faces, prism sides). */
  generated(input: ShapeRef): ShapeRef[];
}

export interface PrismResult {
  solid: ShapeRef;
  /** Profile edges in the order the library walks the outline. */
  profileEdges: ShapeRef[];
  history: History;
  first: ShapeRef;
  last: ShapeRef;
}

export interface OpResult {
  shape: ShapeRef;
  history: History;
}

export interface CadMesh {
  /** Vertex positions, metres, welded (shared vertices along face borders). */
  positions: Float64Array;
  triangles: Uint32Array;
  /** Per triangle: index of its face in faces(shape). */
  faceOfTriangle: Int32Array;
}

/** See `Cad.stats`. Tolerances in metres. */
export interface ShapeStats {
  type: string;
  /** The shape itself stands at a place other than its own (a location). */
  located: boolean;
  faces: number;
  edges: number;
  vertices: number;
  /** Faces that carry a mesh (triangles). */
  meshed: number;
  /** Edges not flagged same-parameter. */
  notSameParameter: number;
  tolerance: {
    vertexMax: number;
    vertexMean: number;
    edgeMax: number;
    edgeMean: number;
    faceMax: number;
  };
}

export class CadError extends Error {
  readonly libraryMessage: string;
  constructor(message: string, libraryMessage: string) {
    super(message);
    this.libraryMessage = libraryMessage;
  }
}

export interface Cad {
  prism(outline: Outline, frame: Frame, depth: number): PrismResult;
  cut(body: ShapeRef, tool: ShapeRef): OpResult;
  /** `distance` is one size for all edges or one per edge, metres. */
  chamfer(
    body: ShapeRef,
    edges: ShapeRef[],
    distance: number | number[],
  ): OpResult;
  /** `radius` is one size for all edges or one per edge, metres. */
  fillet(
    body: ShapeRef,
    edges: ShapeRef[],
    radius: number | number[],
  ): OpResult;
  /** A second handle on the same shape, owned by the current scope (the same face for same() and hash()). */
  handle(shape: ShapeRef): ShapeRef;
  faces(shape: ShapeRef): ShapeRef[];
  edges(shape: ShapeRef): ShapeRef[];
  same(a: ShapeRef, b: ShapeRef): boolean;
  /** The same sub-shape with the same orientation and place (a face's normal is the same). */
  equal(a: ShapeRef, b: ShapeRef): boolean;
  hash(a: ShapeRef): number;
  faceInfo(face: ShapeRef): FaceInfo;
  edgeInfo(edge: ShapeRef): EdgeInfo;
  /** Shortest distance between two shapes, metres. */
  distance(a: ShapeRef, b: ShapeRef): number;
  /** Shortest distance from a point to a shape, metres. */
  distanceToPoint(shape: ShapeRef, p: Vec3): number;
  isValid(shape: ShapeRef): boolean;
  /**
   * Drops the triangles and edge polygons a mesh left on the shape's faces and edges. They
   * stay on sub-shapes that other shapes share, and the validity check reads them: clean
   * before checking so that meshing one part never changes another part's validity.
   */
  clean(shape: ShapeRef): void;
  volume(shape: ShapeRef): number;
  mesh(shape: ShapeRef, tolerance: number, angularTolerance: number): CadMesh;
  /** A wire through primitive edges, in order. */
  wire(edges: Edge3[]): ShapeRef;
  /** A planar face from an outer wire and hole wires. */
  planarFace(outer: ShapeRef, holes: ShapeRef[]): ShapeRef;
  /** The same wire run the other way (same edges): a hole must run against its outline. */
  reversedWire(wire: ShapeRef): ShapeRef;
  extrudeFace(face: ShapeRef, vector: Vec3): BuiltSolid;
  /** Angle in radians; a full turn makes no caps. */
  revolveFace(
    face: ShapeRef,
    point: Vec3,
    dir: Vec3,
    angle: number,
  ): BuiltSolid;
  loft(wires: ShapeRef[], ruled: boolean): BuiltSolid;
  /**
   * A closed solid from flat polygon faces (indices into `points`, metres), sewn edge to edge.
   * Each face must be planar; the faces must close. `merge` joins neighbouring faces that lie
   * in one plane.
   */
  polyhedron(
    points: Vec3[],
    faces: number[][],
    merge: boolean,
  ): { solid: ShapeRef };
  /** Sweep a face along a wire. */
  pipe(spine: ShapeRef, face: ShapeRef): BuiltSolid;
  /** Hollow with the given wall (metres), removing `open` faces. */
  shell(shape: ShapeRef, open: ShapeRef[], thickness: number): OpResult;
  fuse(a: ShapeRef, b: ShapeRef): OpResult;
  /**
   * Every shape joined in one library call (the first as argument, the rest as tools): one
   * intersection pass instead of a chain; the history maps the faces of every input.
   */
  fuseMany(
    shapes: ShapeRef[],
    opts?: { fuzzy?: number; parallel?: boolean },
  ): OpResult;
  common(a: ShapeRef, b: ShapeRef): OpResult;
  /** Box around the shape. Padded by the library's tolerance unless `tight` (exact geometry, no gap). */
  bounds(shape: ShapeRef, tight?: boolean): { min: Vec3; max: Vec3 };
  /**
   * The shape moved by an affine map, rows [r11 r12 r13 tx, r21 r22 r23 ty, r31 r32 r33 tz]
   * (metres for t). Rotations, moves and mirrors; the history maps each face to its image.
   */
  transform(shape: ShapeRef, matrix: number[]): OpResult;
  /** Number of separate solids in a shape. */
  solidCount(shape: ShapeRef): number;
  /** The solids of a shape (the pieces a join left apart), in the library's order. */
  solids(shape: ShapeRef): ShapeRef[];
  /**
   * The shapes gathered as one, unchanged (a compound: no join, the same faces and edges; bodies
   * that overlap stay whole and overlap).
   */
  compound(shapes: ShapeRef[]): ShapeRef;
  /**
   * Sets the tolerances of the shape's edges and vertices from its geometry (the library's
   * UpdateTolerances): a vertex looser than its edges need is made as tight as they allow.
   * Changes the shape in place.
   */
  updateTolerances(shape: ShapeRef): void;
  /** True when `p` lies inside the solid `shape` (on its boundary is not inside). */
  inside(shape: ShapeRef, p: Vec3): boolean;
  /** `inside` for many points against one solid (the solid prepared once). */
  insideAll(shape: ShapeRef, ps: Vec3[]): boolean[];
  /** Unit tangent of an edge at its middle, along its own direction. */
  tangent(edge: ShapeRef): Vec3;
  /** Outward unit normal of a face at the point on it nearest to `p`. */
  normalAt(face: ShapeRef, p: Vec3): Vec3;
  /** Opens a scope; library objects made inside `scope.run` are freed by `scope.free()`. */
  scope(): Scope;
  /** Size of the library's memory, bytes (it grows and never shrinks). */
  memoryBytes(): number;
  /**
   * A new library instance with its own memory, loaded the same way; this one is not changed
   * and stays the cached one. Its memory is freed once nothing made in it is held.
   */
  sibling(): Promise<Cad>;
  /** The faces and edges the validity check finds bad (each with its own fault), in the shape's order. */
  invalidParts(shape: ShapeRef): { faces: ShapeRef[]; edges: ShapeRef[] };
  /** The largest vertex and edge tolerances of a shape (metres) and where that vertex is. */
  tolerance(shape: ShapeRef): { vertex: number; edge: number; at: Vec3 };
  /**
   * What the library holds for a shape beyond its geometry, to compare two forms of one part
   * (built here, or read back from bytes): its type, the faces that carry a mesh, the edges whose
   * curves are not stated on the same parameter, and the largest and mean tolerances (metres).
   */
  stats(shape: ShapeRef): ShapeStats;
  /** Edges of `a` that are the same library edge as one of `b` (shared, whatever the place). */
  sharedEdges(a: ShapeRef, b: ShapeRef): number;
  /** The shape as the library's binary form, to move it to another library instance. */
  toBytes(shape: ShapeRef): Uint8Array;
  /** A shape from `toBytes` (of this or another instance); faces and edges come back in the same order. */
  fromBytes(bytes: Uint8Array): ShapeRef;
}

type Importer = (name: string) => Promise<any>;

// Each library is named literally so the zone import rules can read it.
const defaultImporter: Importer = (name) => {
  if (name === "replicad") return import("replicad");
  if (name === "replicad-opencascadejs")
    return import("replicad-opencascadejs");
  return Promise.reject(new Error(`cad backend: unknown library "${name}"`));
};

let loaded: Promise<Cad> | null = null;

/**
 * Loads the library once per process. `importer` maps a package name to its module: the
 * default is a plain import; the 3D tools pass the set-up loader (`load3d` with the home folder).
 */
export function loadCad(
  options: { importer?: Importer; fresh?: boolean } = {},
): Promise<Cad> {
  if (options.importer) return open(options.importer);
  stopIdleTimer();
  // a new library instance with its own memory (after one stopped); it becomes the cached one
  if (options.fresh) return (loaded = open(defaultImporter));
  loaded ??= open(defaultImporter);
  return loaded;
}

/**
 * Drops the cached library instance and replicad's pointer to it, so its memory (which grows and
 * never shrinks) is freed once nothing made in it is held. A `Cad` still held keeps working; the
 * next `loadCad()` loads a new instance (about 70 ms: the compiled module is kept by the engine).
 */
export function releaseCad(): void {
  stopIdleTimer();
  loaded = null;
  if (!replicadLib || replicadOn === null) return;
  // replicad also keeps the last instance in its table of shape kinds, rebuilt whenever the
  // pointer changes: point it at a stand-in, let one kind lookup rebuild the table on it (the
  // stand-in shape has no kind, so the lookup throws), then clear the pointer
  replicadLib.setOC({ TopAbs_ShapeEnum: {} });
  try {
    replicadLib.downcast({ IsNull: () => false, ShapeType: () => -1 });
  } catch {
    // expected: no kind
  }
  replicadLib.setOC(null);
  replicadOn = null;
}

/** How long the cached instance is kept after a build before `cadBuilt` releases it, ms. */
export const CAD_IDLE_MS = 5000;
/** A cached instance whose memory has reached this is released as soon as its build ends. */
export const CAD_RELEASE_BYTES = 512 * 1024 * 1024;

let idleTimer: ReturnType<typeof setTimeout> | null = null;

function stopIdleTimer(): void {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
}

/**
 * Says a build on `cad` has ended. When `cad` is the cached instance it is released at once if
 * its memory has reached `CAD_RELEASE_BYTES`, otherwise after `idleMs` with no `loadCad()` call,
 * so consecutive builds keep the warm instance and an idle process gives the memory back. The
 * timer does not keep the process alive.
 */
export async function cadBuilt(cad: Cad, idleMs = CAD_IDLE_MS): Promise<void> {
  const p = loaded;
  if (!p || (await p.catch(() => null)) !== cad || loaded !== p) return;
  if (cad.memoryBytes() >= CAD_RELEASE_BYTES || idleMs <= 0) {
    releaseCad();
    return;
  }
  stopIdleTimer();
  idleTimer = setTimeout(releaseCad, idleMs);
  idleTimer.unref?.();
}

const missing = (cause: unknown): Error =>
  new Error(
    "The CAD library is missing (replicad and replicad-opencascadejs). " +
      "Install the 3D profile with `agent-art setup 3d`, then retry. Cause: " +
      String((cause as Error)?.message ?? cause).slice(0, 160),
  );

async function open(importer: Importer): Promise<Cad> {
  let OC: any;
  let R: any;
  try {
    const ocModule = await importer("replicad-opencascadejs");
    // the module finds its WebAssembly file beside itself, wherever it was installed
    OC = await ocModule.default();
    R = await importer("replicad");
    R.setOC(OC);
  } catch (e) {
    throw missing(e);
  }
  return makeCad(OC, R, importer);
}

// replicad keeps one library instance for the whole process (setOC): an instance points it at
// itself before each replicad call, so two instances can live side by side
let replicadOn: unknown = null;
// the replicad module last pointed at an instance (releaseCad clears its pointer)
let replicadLib: any = null;

function makeCad(OC: any, R0: any, importer: Importer): Cad {
  const S = MM_PER_M;
  replicadLib = R0;
  const useR = (): any => {
    if (replicadOn !== OC) {
      R0.setOC(OC);
      replicadOn = OC;
    }
    return R0;
  };
  replicadOn = OC;
  const toMm = (v: Vec3): Vec3 => [v[0] * S, v[1] * S, v[2] * S];
  // scope tracking: every library object made while a scope runs is freed with it. OpenCascade
  // objects may already be freed by the library itself, so a failing delete counts as gone.
  const scopes = new ScopeStack((x) => {
    try {
      x.delete();
      return true;
    } catch {
      return false;
    }
  });
  const T = <X>(x: X): X =>
    x && typeof (x as any).delete === "function" ? scopes.adopt(x) : x;
  const ref = (oc: unknown): ShapeRef => T(oc) as ShapeRef;
  /** Frees a refused attempt's builder at once (it holds the partial result) instead of at scope end. */
  const drop = (x: any): void => {
    if (!x) return;
    scopes.forget(x);
    scopes.release(x);
  };
  /** Runs `fn` with its own scope and frees what it made at once (fn returns plain values only). */
  const local = <X>(fn: () => X): X => {
    using _scope = scopes.open();
    return fn();
  };
  const SURFACES: [string, string][] = [
    ["GeomAbs_Plane", "PLANE"],
    ["GeomAbs_Cylinder", "CYLINDRE"],
    ["GeomAbs_Cone", "CONE"],
    ["GeomAbs_Sphere", "SPHERE"],
    ["GeomAbs_Torus", "TORUS"],
    ["GeomAbs_BezierSurface", "BEZIER_SURFACE"],
    ["GeomAbs_BSplineSurface", "BSPLINE_SURFACE"],
    ["GeomAbs_SurfaceOfRevolution", "REVOLUTION_SURFACE"],
    ["GeomAbs_SurfaceOfExtrusion", "EXTRUSION_SURFACE"],
    ["GeomAbs_OffsetSurface", "OFFSET_SURFACE"],
  ];
  const surfaceName = (adaptor: any): string => {
    const t = adaptor.GetType();
    for (const [k, v] of SURFACES)
      if (OC.GeomAbs_SurfaceType[k] === t) return v;
    return "OTHER_SURFACE";
  };
  const CURVES: [string, string][] = [
    ["GeomAbs_Line", "LINE"],
    ["GeomAbs_Circle", "CIRCLE"],
    ["GeomAbs_Ellipse", "ELLIPSE"],
    ["GeomAbs_Hyperbola", "HYPERBOLA"],
    ["GeomAbs_Parabola", "PARABOLA"],
    ["GeomAbs_BezierCurve", "BEZIER_CURVE"],
    ["GeomAbs_BSplineCurve", "BSPLINE_CURVE"],
    ["GeomAbs_OffsetCurve", "OFFSET_CURVE"],
  ];
  const curveName = (t: unknown): string => {
    for (const [k, v] of CURVES) if (OC.GeomAbs_CurveType[k] === t) return v;
    return "OTHER_CURVE";
  };
  const triangulationOf = (F: any): { handle: any; trsf: any } | null => {
    const loc = T(new OC.TopLoc_Location());
    const handle = T(OC.BRep_Tool.Triangulation(F, loc, 0));
    if (!handle || handle.isNull()) return null;
    return { handle, trsf: T(loc.Transformation()) };
  };
  const uvOf = (F: any, pMm: Vec3): [number, number] => {
    const surf = T(OC.BRep_Tool.Surface(F));
    const proj = T(
      new OC.GeomAPI_ProjectPointOnSurf(
        T(new OC.gp_Pnt(pMm[0], pMm[1], pMm[2])),
        surf,
        OC.Extrema_ExtAlgo.Extrema_ExtAlgo_Grad,
      ),
    );
    const { U, V } = proj.LowerDistanceParameters(0, 0);
    return [U, V];
  };

  const raw = (r: ShapeRef): any => r as any;
  const pnt = (p: Vec3): any => T(new OC.gp_Pnt(p[0] * S, p[1] * S, p[2] * S));
  const dirOf = (d: Vec3): any => T(new OC.gp_Dir(d[0], d[1], d[2]));
  const progress = () => T(new OC.Message_ProgressRange());
  const HASH_MAX = 2147483647;

  const libraryText = (e: unknown): string => {
    try {
      if (e instanceof WebAssembly.Exception) {
        const m = OC.getExceptionMessage(e);
        return Array.isArray(m) ? m.join(": ") : String(m);
      }
    } catch {
      return "library exception without message";
    }
    return String((e as Error)?.message ?? e);
  };

  const listOf = (list: any): ShapeRef[] => {
    T(list);
    const out: ShapeRef[] = [];
    const copy = new OC.NCollection_List_TopoDS_Shape(list);
    while (copy.Size() > 0) {
      out.push(ref(copy.First()));
      copy.RemoveFirst();
    }
    copy.delete();
    return out;
  };

  const explore = (shape: ShapeRef, kind: "face" | "edge"): ShapeRef[] => {
    const e =
      kind === "face"
        ? OC.TopAbs_ShapeEnum.TopAbs_FACE
        : OC.TopAbs_ShapeEnum.TopAbs_EDGE;
    const ex = new OC.TopExp_Explorer(
      raw(shape),
      e,
      OC.TopAbs_ShapeEnum.TopAbs_SHAPE,
    );
    const out: any[] = [];
    const seen = new Map<number, any[]>();
    while (ex.More()) {
      const cur = ex.Current();
      const h = OC.ReplicadShapeHasher.HashCode(cur, HASH_MAX);
      const bucket = seen.get(h) ?? [];
      if (!bucket.some((s) => s.IsSame(cur))) {
        bucket.push(T(cur));
        seen.set(h, bucket);
        out.push(kind === "face" ? OC.TopoDS.Face(cur) : OC.TopoDS.Edge(cur));
      } else {
        T(cur);
      }
      ex.Next();
    }
    ex.delete();
    return out.map(ref);
  };

  const historyOf = (builder: any): History => ({
    modified: (s) => listOf(builder.Modified(raw(s))),
    deleted: (s) => builder.IsDeleted(raw(s)),
    generated: (s) => listOf(builder.Generated(raw(s))),
  });

  const drawingOf = (outline: Outline): any => {
    if ("circle" in outline) {
      const { center, radius } = outline.circle;
      return useR()
        .drawCircle(radius * S)
        .translate(center[0] * S, center[1] * S);
    }
    let pen = useR().draw([outline.start[0] * S, outline.start[1] * S]);
    const n = outline.segments.length;
    outline.segments.forEach((seg, i) => {
      const last = i === n - 1;
      const to: Vec2 = [seg.to[0] * S, seg.to[1] * S];
      const closes =
        last &&
        Math.hypot(seg.to[0] - outline.start[0], seg.to[1] - outline.start[1]) <
          1e-12;
      if ("through" in seg)
        pen = pen.threePointsArcTo(to, [
          seg.through[0] * S,
          seg.through[1] * S,
        ]);
      else if (!closes) pen = pen.lineTo(to);
    });
    let drawing = pen.close();
    if (outline.inset) drawing = drawing.offset(-outline.inset * S);
    return drawing;
  };

  const cad: Cad = {
    prism(outline, frame, depth) {
      try {
        const R = useR();
        const plane = new R.Plane(toMm(frame.origin), frame.xDir, frame.normal);
        const face = drawingOf(outline).sketchOnPlane(plane).face();
        const profileEdges = explore(ref(face.wrapped), "edge");
        const n = frame.normal;
        const len = Math.hypot(n[0], n[1], n[2]);
        const k = (depth * S) / len;
        const builder = T(
          new OC.BRepPrimAPI_MakePrism(
            face.wrapped,
            T(new OC.gp_Vec(n[0] * k, n[1] * k, n[2] * k)),
            false,
            true,
          ),
        );
        builder.Build(progress());
        return {
          solid: ref(builder.Shape()),
          profileEdges,
          history: historyOf(builder),
          first: ref(builder.FirstShape()),
          last: ref(builder.LastShape()),
        };
      } catch (e) {
        throw new CadError(
          "Extrude failed: the outline is not a closed, non-crossing loop.",
          libraryText(e),
        );
      }
    },
    cut(body, tool) {
      const builder = T(
        new OC.BRepAlgoAPI_Cut(raw(body), raw(tool), progress()),
      );
      builder.Build(progress());
      if (!builder.IsDone())
        throw new CadError("Cut failed.", "BRepAlgoAPI_Cut not done");
      return { shape: ref(builder.Shape()), history: historyOf(builder) };
    },
    chamfer(body, edges, distance) {
      let builder: any;
      try {
        builder = T(new OC.BRepFilletAPI_MakeChamfer(raw(body)));
        edges.forEach((e, k) =>
          builder.Add(
            (Array.isArray(distance) ? distance[k] : distance) * S,
            raw(e),
          ),
        );
        builder.Build(progress());
        if (!builder.IsDone()) throw new Error("chamfer not done");
        return { shape: ref(builder.Shape()), history: historyOf(builder) };
      } catch (e) {
        drop(builder);
        throw new CadError("Chamfer failed.", libraryText(e));
      }
    },
    fillet(body, edges, radius) {
      let builder: any;
      try {
        builder = T(
          new OC.BRepFilletAPI_MakeFillet(
            raw(body),
            OC.ChFi3d_FilletShape.ChFi3d_Rational,
          ),
        );
        edges.forEach((e, k) =>
          builder.Add((Array.isArray(radius) ? radius[k] : radius) * S, raw(e)),
        );
        builder.Build(progress());
        if (!builder.IsDone()) throw new Error("fillet not done");
        return { shape: ref(builder.Shape()), history: historyOf(builder) };
      } catch (e) {
        drop(builder);
        throw new CadError("Fillet failed.", libraryText(e));
      }
    },
    handle(shape) {
      const r = raw(shape);
      const twin = r.Oriented(r.Orientation());
      // keep the face or edge type the rest of the backend expects
      const cast =
        r instanceof OC.TopoDS_Face
          ? OC.TopoDS.Face(twin)
          : r instanceof OC.TopoDS_Edge
            ? OC.TopoDS.Edge(twin)
            : null;
      if (!cast) return ref(twin);
      twin.delete();
      return ref(cast);
    },
    faces: (shape) => explore(shape, "face"),
    edges: (shape) => explore(shape, "edge"),
    same: (a, b) => raw(a).IsSame(raw(b)),
    equal: (a, b) => raw(a).IsEqual(raw(b)),
    hash: (a) => OC.ReplicadShapeHasher.HashCode(raw(a), HASH_MAX),
    faceInfo(face) {
      return local(() => {
        const F = raw(face);
        const surface = surfaceName(T(new OC.BRepAdaptor_Surface(F, false)));
        const props = T(new OC.GProp_GProps());
        OC.BRepGProp.SurfaceProperties(F, props, 1e-7, true);
        const area = props.Mass() / (S * S);
        const cm = T(props.CentreOfMass());
        const centre: Vec3 = [cm.X() / S, cm.Y() / S, cm.Z() / S];
        // a point inside the face: centroid of the largest triangle of its own triangulation
        let tri = triangulationOf(F);
        if (!tri) {
          T(new OC.BRepMesh_IncrementalMesh(F, 0.05, false, 0.3, false));
          tri = triangulationOf(F);
        }
        let pointMm: Vec3 = [centre[0] * S, centre[1] * S, centre[2] * S];
        if (tri) {
          const { handle, trsf } = tri;
          let bestArea = -1;
          let bestPts: Vec3[] = [];
          const node = (i: number): Vec3 => {
            const p = T(T(handle.Node(i)).Transformed(trsf));
            return [p.X(), p.Y(), p.Z()];
          };
          const n = handle.NbTriangles();
          for (let t = 1; t <= n; t++) {
            const tr = T(handle.Triangle(t));
            const pts = [tr.Value(1), tr.Value(2), tr.Value(3)].map(node);
            const [a, b, c] = pts;
            const ux = b[0] - a[0],
              uy = b[1] - a[1],
              uz = b[2] - a[2];
            const wx = c[0] - a[0],
              wy = c[1] - a[1],
              wz = c[2] - a[2];
            const ar = Math.hypot(
              uy * wz - uz * wy,
              uz * wx - ux * wz,
              ux * wy - uy * wx,
            );
            if (ar > bestArea) {
              bestArea = ar;
              bestPts = pts;
            }
          }
          if (bestPts.length === 3)
            pointMm = [0, 1, 2].map(
              (k) => (bestPts[0][k] + bestPts[1][k] + bestPts[2][k]) / 3,
            ) as Vec3;
        }
        // move the point onto the exact surface (a triangle of a curved face sits off it by the chord sag)
        let normal: Vec3 = [0, 0, 1];
        try {
          const [u, v] = uvOf(F, pointMm);
          const p = T(new OC.gp_Pnt());
          const vec = T(new OC.gp_Vec());
          T(new OC.BRepGProp_Face(F, false)).Normal(u, v, p, vec);
          pointMm = [p.X(), p.Y(), p.Z()];
          const l = Math.hypot(vec.X(), vec.Y(), vec.Z()) || 1;
          normal = [vec.X() / l, vec.Y() / l, vec.Z() / l];
        } catch {
          // keep the triangle point
        }
        return {
          surface,
          centre,
          point: [pointMm[0] / S, pointMm[1] / S, pointMm[2] / S] as Vec3,
          normal,
          area,
        };
      });
    },
    edgeInfo(edge) {
      return local(() => {
        const E = raw(edge);
        const ad = T(new OC.BRepAdaptor_Curve(E));
        const curve = curveName(ad.GetType());
        const u0 = ad.FirstParameter();
        const u1 = ad.LastParameter();
        const at = (k: number): Vec3 => {
          const p = T(ad.Value(u0 + (u1 - u0) * k));
          return [p.X() / S, p.Y() / S, p.Z() / S];
        };
        const props = T(new OC.GProp_GProps());
        OC.BRepGProp.LinearProperties(E, props, false, false);
        // the edge's own direction: a reversed edge runs from the curve's end to its start
        const reversed =
          E.Orientation() === OC.TopAbs_Orientation.TopAbs_REVERSED;
        const info: EdgeInfo = {
          start: reversed ? at(1) : at(0),
          end: reversed ? at(0) : at(1),
          mid: at(0.5),
          length: props.Mass() / S,
          curve,
        };
        if (curve === "CIRCLE") {
          const circ = T(ad.Circle());
          info.radius = circ.Radius() / S;
        }
        return info;
      });
    },
    distance(a, b) {
      const d = new OC.BRepExtrema_DistShapeShape();
      d.LoadS1(raw(a));
      d.LoadS2(raw(b));
      d.Perform(progress());
      const v = d.Value() / S;
      d.delete();
      return v;
    },
    distanceToPoint(shape, p) {
      const mm = toMm(p);
      const vtx = T(
        new OC.BRepBuilderAPI_MakeVertex(T(new OC.gp_Pnt(mm[0], mm[1], mm[2]))),
      ).Vertex();
      return cad.distance(shape, ref(vtx));
    },
    isValid(shape) {
      const a = new OC.BRepCheck_Analyzer(raw(shape), true, false);
      const ok = a.IsValid();
      a.delete();
      return ok;
    },
    clean(shape) {
      OC.BRepTools.Clean(raw(shape), false);
    },
    volume(shape) {
      const props = new OC.GProp_GProps();
      OC.BRepGProp.VolumeProperties(raw(shape), props, false, false, false);
      const v = props.Mass() / (S * S * S);
      props.delete();
      return v;
    },
    mesh(shape, tolerance, angularTolerance) {
      const R = useR();
      const shapeObj = R.cast(R.downcast(raw(shape)));
      const m = shapeObj.mesh({ tolerance: tolerance * S, angularTolerance });
      const faces = explore(shape, "face");
      const byHash = new Map<number, number[]>();
      faces.forEach((f, i) => {
        const h = cad.hash(f);
        byHash.getOrInsertComputed(h, () => []).push(i);
      });
      const triCount = m.triangles.length / 3;
      const faceOfTriangle = new Int32Array(triCount).fill(-1);
      for (const g of m.faceGroups) {
        const candidates = byHash.get(g.faceId) ?? [];
        const index = candidates.length === 1 ? candidates[0] : -1;
        for (let t = g.start / 3; t < (g.start + g.count) / 3; t++)
          faceOfTriangle[t] = index;
      }
      // canonical triangles (OPT11d, see `flipFace` below): per face in its own parameters,
      // before the weld, where the seams of a closed face are still apart
      const raw3 = Uint32Array.from(m.triangles);
      const inSpace: { start: number; count: number }[] = [];
      const curvedInSpace: { start: number; count: number }[] = [];
      /**
       * A flat face goes to the flips in space ("plane"); a curved one is flipped here, in its
       * own parameters, at ties only. A face whose nodes cannot be read back with their
       * parameters is left as the library gave it.
       */
      const flipCurved = (
        face: ShapeRef,
        g: { start: number; count: number },
      ): "plane" | "space" | "done" => {
        if (g.count < 6) return "done";
        const F = raw(face);
        if (surfaceName(T(new OC.BRepAdaptor_Surface(F, false))) === "PLANE")
          return "plane";
        let lo = Infinity,
          hi = -1;
        for (let i = g.start; i < g.start + g.count; i++) {
          const v = raw3[i];
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
        const tri = triangulationOf(F);
        if (!tri || !tri.handle.HasUVNodes()) return "done";
        const n = tri.handle.NbNodes();
        // the library writes a face's nodes in order, from `lo`
        if (n !== hi - lo + 1) return "done";
        const nodes = new Float64Array(5 * n);
        for (let i = 0; i < n; i++) {
          const uv = tri.handle.UVNode(i + 1);
          nodes[i * 5] = m.vertices[(lo + i) * 3];
          nodes[i * 5 + 1] = m.vertices[(lo + i) * 3 + 1];
          nodes[i * 5 + 2] = m.vertices[(lo + i) * 3 + 2];
          nodes[i * 5 + 3] = uv.X();
          nodes[i * 5 + 4] = uv.Y();
          uv.delete(); // freed at once: one per node, no scope entry
        }
        for (const i of [0, n - 1]) {
          const p = T(T(tri.handle.Node(i + 1)).Transformed(tri.trsf));
          const q = [p.X(), p.Y(), p.Z()];
          for (let k = 0; k < 3; k++)
            if (Math.fround(q[k]) !== nodes[i * 5 + k]) return "done";
        }
        // the stretch from the border edges (used once), in the order of their ends
        const uses = new Map<number, number>();
        for (let i = g.start; i < g.start + g.count; i += 3)
          for (let k = 0; k < 3; k++) {
            const x = raw3[i + k] - lo,
              y = raw3[i + ((k + 1) % 3)] - lo;
            const key = x < y ? x * n + y : y * n + x;
            uses.set(key, (uses.get(key) ?? 0) + 1);
          }
        const border = [...uses].filter(([, c]) => c === 1).map(([k]) => k);
        border.sort((p, q) => p - q);
        const pairs = new Uint32Array(2 * border.length);
        border.forEach((k, j) => {
          pairs[2 * j] = Math.floor(k / n);
          pairs[2 * j + 1] = k % n;
        });
        const [su, sv] = stretchOf(nodes, pairs);
        // nodes inside the border? A face with every node on its border (a strip, a ring round
        // a hole) is only set at ties: its Delaunay split may run long chords off the surface
        const onBorder = new Set(pairs);
        const inside = onBorder.size < n;
        for (let i = 0; i < n; i++) {
          nodes[i * 5 + 3] *= su;
          nodes[i * 5 + 4] *= sv;
        }
        flipFaceUV(raw3, g.start, g.count, lo, nodes, !inside);
        return "done";
      };
      local(() => {
        for (const g of m.faceGroups) {
          const candidates = byHash.get(g.faceId) ?? [];
          if (candidates.length !== 1) continue;
          const way = flipCurved(faces[candidates[0]], g);
          if (way === "plane") inSpace.push(g);
          else if (way === "space") curvedInSpace.push(g);
        }
      });
      // weld: the library meshes every face on its own but shares the edge polygons,
      // so border vertices coincide exactly
      const nv = m.vertices.length / 3;
      const weld = new PointWeld(nv);
      const remap = new Uint32Array(nv);
      for (let i = 0; i < nv; i++)
        remap[i] = weld.add(
          m.vertices[i * 3],
          m.vertices[i * 3 + 1],
          m.vertices[i * 3 + 2],
        );
      const positions = weld.coords();
      for (let i = 0; i < positions.length; i++) positions[i] /= S;
      const triangles = new Uint32Array(m.triangles.length);
      for (let i = 0; i < triangles.length; i++) triangles[i] = remap[raw3[i]];
      const rank = rankOf(positions, 3);
      flipFaces3D(positions, triangles, inSpace, rank);
      flipFaces3D(positions, triangles, curvedInSpace, rank, true);
      orderFaces(positions, triangles, m.faceGroups, hashRankOf(positions));
      return { positions, triangles, faceOfTriangle };
    },
    wire(edges) {
      const builder = T(new OC.BRepBuilderAPI_MakeWire());
      for (const e of edges) {
        let made: any;
        if (e.kind === "line") {
          made = T(new OC.BRepBuilderAPI_MakeEdge(pnt(e.a), pnt(e.b)));
        } else if (e.kind === "arc") {
          const curve = T(
            new OC.GC_MakeArcOfCircle(pnt(e.a), pnt(e.m), pnt(e.b)),
          ).Value();
          made = T(new OC.BRepBuilderAPI_MakeEdge(T(curve)));
        } else if (e.kind === "spline") {
          const P = T(new OC.NCollection_Array1_gp_Pnt(1, e.poles.length));
          e.poles.forEach((p, i) => P.SetValue(i + 1, pnt(p)));
          const K = T(new OC.NCollection_Array1_double(1, e.knots.length));
          e.knots.forEach((k, i) => K.SetValue(i + 1, k * S));
          const M = T(new OC.NCollection_Array1_int(1, e.mults.length));
          e.mults.forEach((m, i) => M.SetValue(i + 1, m));
          const curve = T(new OC.Geom_BSplineCurve(P, K, M, e.degree, false));
          made = T(new OC.BRepBuilderAPI_MakeEdge(curve));
        } else {
          const ax = T(new OC.gp_Ax2(pnt(e.center), dirOf(e.normal)));
          const circ = T(new OC.gp_Circ(ax, e.radius * S));
          made = T(new OC.BRepBuilderAPI_MakeEdge(circ));
        }
        builder.Add(T(made.Edge()));
      }
      if (!builder.IsDone())
        throw new CadError(
          "The outline does not join into one loop.",
          "BRepBuilderAPI_MakeWire not done",
        );
      return ref(builder.Wire());
    },
    reversedWire(wire) {
      const r = raw(wire).Reversed();
      const w = OC.TopoDS.Wire(r);
      r.delete();
      return ref(w);
    },
    planarFace(outer, holes) {
      const builder = T(new OC.BRepBuilderAPI_MakeFace(raw(outer), true));
      if (!builder.IsDone())
        throw new CadError(
          "The outline is not flat or not closed.",
          "BRepBuilderAPI_MakeFace not done",
        );
      for (const h of holes) builder.Add(raw(h));
      const face = ref(builder.Face());
      if (!holes.length) return face;
      // orient hole wires against the outer one
      const fixer = T(new OC.ShapeFix_Face(raw(face)));
      fixer.Perform();
      return ref(fixer.Face());
    },
    extrudeFace(face, vector) {
      try {
        const v = T(new OC.gp_Vec(vector[0] * S, vector[1] * S, vector[2] * S));
        const builder = T(
          new OC.BRepPrimAPI_MakePrism(raw(face), v, false, true),
        );
        builder.Build(progress());
        return {
          solid: ref(builder.Shape()),
          history: historyOf(builder),
          first: ref(builder.FirstShape()),
          last: ref(builder.LastShape()),
        };
      } catch (e) {
        throw new CadError("Extrude failed.", libraryText(e));
      }
    },
    revolveFace(face, point, dir, angle) {
      try {
        const ax = T(new OC.gp_Ax1(pnt(point), dirOf(dir)));
        const builder = T(
          new OC.BRepPrimAPI_MakeRevol(raw(face), ax, angle, false),
        );
        builder.Build(progress());
        const full = angle >= 2 * Math.PI - 1e-9;
        return {
          solid: ref(builder.Shape()),
          history: historyOf(builder),
          first: full ? null : ref(builder.FirstShape()),
          last: full ? null : ref(builder.LastShape()),
        };
      } catch (e) {
        throw new CadError("Revolve failed.", libraryText(e));
      }
    },
    polyhedron(points, faces, merge) {
      try {
        const P = points.map((p) => pnt(p));
        const sew = T(
          new OC.BRepBuilderAPI_Sewing(1e-7 * S, true, true, true, false),
        );
        const made: any[] = [];
        for (const f of faces) {
          const w = T(new OC.BRepBuilderAPI_MakeWire());
          for (let i = 0; i < f.length; i++)
            w.Add(
              T(
                T(
                  new OC.BRepBuilderAPI_MakeEdge(
                    P[f[i]!],
                    P[f[(i + 1) % f.length]!],
                  ),
                ).Edge(),
              ),
            );
          const wire = T(w.Wire());
          let fb = T(new OC.BRepBuilderAPI_MakeFace(wire, true));
          if (!fb.IsDone()) {
            // the plane search can miss a flat polygon: state its plane (Newell's normal)
            const q = f.map((i) => points[i]!);
            const nn = [0, 0, 0];
            q.forEach((a, i) => {
              const b = q[(i + 1) % q.length]!;
              nn[0] += (a[1] - b[1]) * (a[2] + b[2]);
              nn[1] += (a[2] - b[2]) * (a[0] + b[0]);
              nn[2] += (a[0] - b[0]) * (a[1] + b[1]);
            });
            const l = Math.hypot(nn[0]!, nn[1]!, nn[2]!);
            if (l > 0) {
              const pln = T(
                new OC.gp_Pln(
                  pnt(q[0]!),
                  dirOf([nn[0]! / l, nn[1]! / l, nn[2]! / l]),
                ),
              );
              fb = T(new OC.BRepBuilderAPI_MakeFace(pln, wire, true));
            }
          }
          if (!fb.IsDone()) throw new Error(`face ${made.length} is not flat`);
          const face = T(fb.Face());
          made.push(face);
          sew.Add(face);
        }
        sew.Perform(progress());
        const sewn = T(sew.SewedShape());
        const shells: any[] = [];
        const ex = T(
          new OC.TopExp_Explorer(
            sewn,
            OC.TopAbs_ShapeEnum.TopAbs_SHELL,
            OC.TopAbs_ShapeEnum.TopAbs_SHAPE,
          ),
        );
        while (ex.More()) {
          shells.push(T(OC.TopoDS.Shell(T(ex.Current()))));
          ex.Next();
        }
        if (shells.length !== 1)
          throw new Error(`the faces sew into ${shells.length} shells`);
        const ms = T(new OC.BRepBuilderAPI_MakeSolid(shells[0]));
        const fix = T(new OC.ShapeFix_Solid(T(ms.Solid())));
        fix.Perform(progress());
        let solid: any = T(fix.Solid());
        if (merge) {
          const u = T(
            new OC.ShapeUpgrade_UnifySameDomain(solid, true, true, false),
          );
          u.Build();
          solid = T(u.Shape());
          const sx = T(
            new OC.TopExp_Explorer(
              solid,
              OC.TopAbs_ShapeEnum.TopAbs_SOLID,
              OC.TopAbs_ShapeEnum.TopAbs_SHAPE,
            ),
          );
          if (sx.More()) solid = T(OC.TopoDS.Solid(T(sx.Current())));
        }
        return { solid: ref(solid) };
      } catch (e) {
        throw new CadError("Polyhedron failed.", libraryText(e));
      }
    },
    loft(wires, ruled) {
      try {
        const builder = T(new OC.BRepOffsetAPI_ThruSections(true, ruled, 1e-6));
        for (const w of wires) builder.AddWire(raw(w));
        builder.CheckCompatibility(true);
        builder.Build(progress());
        if (!builder.IsDone()) throw new Error("loft not done");
        const base = historyOf(builder);
        return {
          solid: ref(builder.Shape()),
          history: {
            ...base,
            generated: (s: ShapeRef) => {
              let list: ShapeRef[] = [];
              try {
                list = base.generated(s);
              } catch {
                list = [];
              }
              if (list.length) return list;
              const g = T(builder.GeneratedFace(raw(s)));
              return g.IsNull() ? [] : [ref(OC.TopoDS.Face(g))];
            },
          },
          first: ref(builder.FirstShape()),
          last: ref(builder.LastShape()),
        };
      } catch (e) {
        throw new CadError("Loft failed.", libraryText(e));
      }
    },
    pipe(spine, face) {
      try {
        const builder = T(new OC.BRepOffsetAPI_MakePipe(raw(spine), raw(face)));
        builder.Build(progress());
        if (!builder.IsDone()) throw new Error("sweep not done");
        return {
          solid: ref(builder.Shape()),
          history: {
            modified: () => [],
            deleted: () => false,
            generated: (s: ShapeRef) => listOf(builder.Generated(raw(s))),
          },
          first: ref(builder.FirstShape()),
          last: ref(builder.LastShape()),
        };
      } catch (e) {
        throw new CadError("Sweep failed.", libraryText(e));
      }
    },
    shell(shape, open, thickness) {
      try {
        const list = T(new OC.NCollection_List_TopoDS_Shape());
        for (const f of open) list.Append(raw(f));
        const builder = T(new OC.BRepOffsetAPI_MakeThickSolid());
        builder.MakeThickSolidByJoin(
          raw(shape),
          list,
          -thickness * S,
          1e-3,
          OC.BRepOffset_Mode.BRepOffset_Skin,
          false,
          false,
          OC.GeomAbs_JoinType.GeomAbs_Arc,
          false,
        );
        if (!builder.IsDone()) throw new Error("shell not done");
        const safe = (f: () => ShapeRef[]): ShapeRef[] => {
          try {
            return f();
          } catch {
            return [];
          }
        };
        return {
          shape: ref(builder.Shape()),
          history: {
            modified: (s: ShapeRef) =>
              safe(() => listOf(builder.Modified(raw(s)))),
            deleted: (s: ShapeRef) => {
              try {
                return Boolean(builder.IsDeleted(raw(s)));
              } catch {
                return false;
              }
            },
            generated: (s: ShapeRef) =>
              safe(() => listOf(builder.Generated(raw(s)))),
          },
        };
      } catch (e) {
        throw new CadError("Shell failed.", libraryText(e));
      }
    },
    fuse(a, b) {
      const builder = T(new OC.BRepAlgoAPI_Fuse(raw(a), raw(b), progress()));
      builder.Build(progress());
      if (!builder.IsDone())
        throw new CadError("Join failed.", "BRepAlgoAPI_Fuse not done");
      return { shape: ref(builder.Shape()), history: historyOf(builder) };
    },
    fuseMany(shapes, opts) {
      if (shapes.length < 2)
        throw new CadError("Join failed.", "fewer than two shapes");
      const builder = T(new OC.BRepAlgoAPI_Fuse());
      const args = T(new OC.NCollection_List_TopoDS_Shape());
      args.Append(raw(shapes[0]!));
      const tools = T(new OC.NCollection_List_TopoDS_Shape());
      for (const s of shapes.slice(1)) tools.Append(raw(s));
      builder.SetArguments(args);
      builder.SetTools(tools);
      if (opts?.fuzzy) builder.SetFuzzyValue(opts.fuzzy * S);
      if (opts?.parallel) builder.SetRunParallel(true);
      builder.Build(progress());
      if (!builder.IsDone())
        throw new CadError("Join failed.", "BRepAlgoAPI_Fuse not done");
      return { shape: ref(builder.Shape()), history: historyOf(builder) };
    },
    common(a, b) {
      const builder = T(new OC.BRepAlgoAPI_Common(raw(a), raw(b), progress()));
      builder.Build(progress());
      if (!builder.IsDone())
        throw new CadError("Intersect failed.", "BRepAlgoAPI_Common not done");
      return { shape: ref(builder.Shape()), history: historyOf(builder) };
    },
    transform(shape, m) {
      try {
        const trsf = T(new OC.gp_Trsf());
        trsf.SetValues(
          m[0],
          m[1],
          m[2],
          m[3] * S,
          m[4],
          m[5],
          m[6],
          m[7] * S,
          m[8],
          m[9],
          m[10],
          m[11] * S,
        );
        const builder = T(
          new OC.BRepBuilderAPI_Transform(raw(shape), trsf, true, false),
        );
        return {
          shape: ref(builder.Shape()),
          history: {
            modified: (s: ShapeRef) => listOf(builder.Modified(raw(s))),
            deleted: () => false,
            generated: () => [],
          },
        };
      } catch (e) {
        throw new CadError("Transform failed.", libraryText(e));
      }
    },
    bounds(shape, tight) {
      const box = T(new OC.Bnd_Box());
      if (tight) OC.BRepBndLib.AddOptimal(raw(shape), box, false, false);
      else OC.BRepBndLib.Add(raw(shape), box, true);
      if (box.IsVoid()) return { min: [0, 0, 0], max: [0, 0, 0] };
      const a = T(box.CornerMin());
      const b = T(box.CornerMax());
      return {
        min: [a.X() / S, a.Y() / S, a.Z() / S],
        max: [b.X() / S, b.Y() / S, b.Z() / S],
      };
    },
    solids(shape) {
      const ex = T(
        new OC.TopExp_Explorer(
          raw(shape),
          OC.TopAbs_ShapeEnum.TopAbs_SOLID,
          OC.TopAbs_ShapeEnum.TopAbs_SHAPE,
        ),
      );
      const out: ShapeRef[] = [];
      while (ex.More()) {
        out.push(ref(OC.TopoDS.Solid(T(ex.Current()))));
        ex.Next();
      }
      return out;
    },
    compound(shapes) {
      const c = T(new OC.TopoDS_Compound());
      const b = T(new OC.TopoDS_Builder());
      b.MakeCompound(c);
      for (const s of shapes) b.Add(c, raw(s));
      return ref(c);
    },
    updateTolerances(shape) {
      OC.BRepLib.UpdateTolerances(raw(shape), false);
    },
    insideAll(shape, ps) {
      // the library tells inside only against a shape that is itself a solid: each solid of the
      // shape gets one distance tool, loaded once (its face boxes made once), a vertex per point
      const solids: any[] = [];
      const ex = T(
        new OC.TopExp_Explorer(
          raw(shape),
          OC.TopAbs_ShapeEnum.TopAbs_SOLID,
          OC.TopAbs_ShapeEnum.TopAbs_SHAPE,
        ),
      );
      for (; ex.More(); ex.Next()) solids.push(T(ex.Current()));
      const tools = solids.map((s) => {
        const d = new OC.BRepExtrema_DistShapeShape();
        d.LoadS2(s);
        return { d, box: this.bounds(s as ShapeRef) };
      });
      try {
        return ps.map((p) => {
          const mm = toMm(p);
          let vtx: any = null;
          for (const { d, box } of tools) {
            if (
              [0, 1, 2].some((k) => p[k]! < box.min[k]! || p[k]! > box.max[k]!)
            )
              continue;
            vtx ??= T(
              new OC.BRepBuilderAPI_MakeVertex(
                T(new OC.gp_Pnt(mm[0], mm[1], mm[2])),
              ),
            ).Vertex();
            d.LoadS1(vtx);
            d.Perform(progress());
            if (d.IsDone() && d.InnerSolution() && d.Value() / S < 1e-9)
              return true;
          }
          return false;
        });
      } finally {
        for (const { d } of tools) d.delete();
      }
    },
    inside(shape, p) {
      return this.insideAll(shape, [p])[0]!;
    },
    solidCount(shape) {
      const ex = T(
        new OC.TopExp_Explorer(
          raw(shape),
          OC.TopAbs_ShapeEnum.TopAbs_SOLID,
          OC.TopAbs_ShapeEnum.TopAbs_SHAPE,
        ),
      );
      let n = 0;
      while (ex.More()) {
        n++;
        T(ex.Current());
        ex.Next();
      }
      return n;
    },
    tangent(edge) {
      return local(() => {
        const ad = T(new OC.BRepAdaptor_Curve(raw(edge)));
        const u = (ad.FirstParameter() + ad.LastParameter()) / 2;
        const p = T(new OC.gp_Pnt());
        const v = T(new OC.gp_Vec());
        ad.D1(u, p, v);
        const l = Math.hypot(v.X(), v.Y(), v.Z()) || 1;
        return [v.X() / l, v.Y() / l, v.Z() / l] as Vec3;
      });
    },
    normalAt(face, at) {
      return local(() => {
        const F = raw(face);
        const [u, v] = uvOf(F, toMm(at));
        const p = T(new OC.gp_Pnt());
        const n = T(new OC.gp_Vec());
        T(new OC.BRepGProp_Face(F, false)).Normal(u, v, p, n);
        const l = Math.hypot(n.X(), n.Y(), n.Z()) || 1;
        return [n.X() / l, n.Y() / l, n.Z() / l] as Vec3;
      });
    },
    scope() {
      const own: DisposeScope = scopes.create();
      const sc: Scope = {
        run(fn) {
          using _entered = scopes.enter(own);
          return fn();
        },
        absorb(other) {
          const o = other as unknown as { objects?: DisposeScope };
          if (o.objects) own.absorb(o.objects);
        },
        free: () => own.free(),
        get size() {
          return own.size;
        },
      };
      Object.defineProperty(sc, "objects", { value: own });
      return sc;
    },
    sibling() {
      return open(importer);
    },
    memoryBytes() {
      return OC.wasmMemory?.buffer?.byteLength ?? OC.HEAPU8?.length ?? 0;
    },
    invalidParts(shape) {
      const a = new OC.BRepCheck_Analyzer(raw(shape), true, false);
      try {
        const faces = explore(shape, "face").filter((f) => !a.IsValid(raw(f)));
        const edges = explore(shape, "edge").filter((e) => !a.IsValid(raw(e)));
        return { faces, edges };
      } finally {
        a.delete();
      }
    },
    tolerance(shape) {
      return local(() => {
        let vertex = 0;
        let edge = 0;
        let at: Vec3 = [0, 0, 0];
        const ex = T(
          new OC.TopExp_Explorer(
            raw(shape),
            OC.TopAbs_ShapeEnum.TopAbs_VERTEX,
            OC.TopAbs_ShapeEnum.TopAbs_SHAPE,
          ),
        );
        for (; ex.More(); ex.Next()) {
          const v = T(OC.TopoDS.Vertex(T(ex.Current())));
          const t = OC.BRep_Tool.Tolerance(v) / S;
          if (t <= vertex) continue;
          vertex = t;
          const p = T(OC.BRep_Tool.Pnt(v));
          at = [p.X() / S, p.Y() / S, p.Z() / S];
        }
        const ee = T(
          new OC.TopExp_Explorer(
            raw(shape),
            OC.TopAbs_ShapeEnum.TopAbs_EDGE,
            OC.TopAbs_ShapeEnum.TopAbs_SHAPE,
          ),
        );
        for (; ee.More(); ee.Next())
          edge = Math.max(
            edge,
            OC.BRep_Tool.Tolerance(T(OC.TopoDS.Edge(T(ee.Current())))) / S,
          );
        return { vertex, edge, at };
      });
    },
    stats(shape) {
      return local(() => {
        const TYPES = ["COMPOUND", "COMPSOLID", "SOLID", "SHELL", "FACE"];
        const st = raw(shape).ShapeType();
        const type =
          TYPES.find((k) => OC.TopAbs_ShapeEnum[`TopAbs_${k}`] === st) ??
          "OTHER";
        // each distinct sub-shape of a kind once
        const each = (kind: string, fn: (s: any) => void): number => {
          const ex = T(
            new OC.TopExp_Explorer(
              raw(shape),
              OC.TopAbs_ShapeEnum[`TopAbs_${kind}`],
              OC.TopAbs_ShapeEnum.TopAbs_SHAPE,
            ),
          );
          const seen = new Map<number, any[]>();
          let n = 0;
          for (; ex.More(); ex.Next()) {
            const cur = T(ex.Current());
            const h = OC.ReplicadShapeHasher.HashCode(cur, HASH_MAX);
            const b = seen.get(h) ?? [];
            if (b.some((x) => x.IsSame(cur))) continue;
            b.push(cur);
            seen.set(h, b);
            n++;
            fn(cur);
          }
          return n;
        };
        let meshed = 0;
        let faceMax = 0;
        const faces = each("FACE", (s) => {
          const F = T(OC.TopoDS.Face(s));
          if (triangulationOf(F)) meshed++;
          faceMax = Math.max(faceMax, OC.BRep_Tool.Tolerance(F) / S);
        });
        let nsp = 0;
        let eMax = 0;
        let eSum = 0;
        const edges = each("EDGE", (s) => {
          const E = T(OC.TopoDS.Edge(s));
          const t = OC.BRep_Tool.Tolerance(E) / S;
          eMax = Math.max(eMax, t);
          eSum += t;
          if (!OC.BRep_Tool.SameParameter(E)) nsp++;
        });
        let vMax = 0;
        let vSum = 0;
        const vertices = each("VERTEX", (s) => {
          const t = OC.BRep_Tool.Tolerance(T(OC.TopoDS.Vertex(s))) / S;
          vMax = Math.max(vMax, t);
          vSum += t;
        });
        return {
          type,
          located: !T(raw(shape).Location()).IsIdentity(),
          faces,
          edges,
          vertices,
          meshed,
          notSameParameter: nsp,
          tolerance: {
            vertexMax: vMax,
            vertexMean: vertices ? vSum / vertices : 0,
            edgeMax: eMax,
            edgeMean: edges ? eSum / edges : 0,
            faceMax,
          },
        };
      });
    },
    sharedEdges(a, b) {
      return local(() => {
        const plain = T(new OC.TopLoc_Location());
        const bucket = new Map<number, any[]>();
        for (const e of explore(b, "edge")) {
          const p = T(raw(e).Located(plain, false));
          const h = OC.ReplicadShapeHasher.HashCode(p, HASH_MAX);
          bucket.getOrInsertComputed(h, () => []).push(p);
        }
        let n = 0;
        for (const e of explore(a, "edge")) {
          const p = T(raw(e).Located(plain, false));
          const h = OC.ReplicadShapeHasher.HashCode(p, HASH_MAX);
          if ((bucket.get(h) ?? []).some((x) => x.IsPartner(p))) n++;
        }
        return n;
      });
    },
    toBytes(shape) {
      const file = "/agent-art-shape.bin";
      if (!OC.BinTools.Write(raw(shape), file, progress()))
        throw new CadError("Could not write the shape.", "BinTools.Write");
      try {
        return new Uint8Array(OC.FS.readFile(file));
      } finally {
        OC.FS.unlink(file);
      }
    },
    fromBytes(bytes) {
      const file = "/agent-art-shape.bin";
      OC.FS.writeFile(file, bytes);
      try {
        const s = ref(new OC.TopoDS_Shape());
        if (!OC.BinTools.Read(raw(s), file, progress()))
          throw new CadError("Could not read the shape.", "BinTools.Read");
        return s;
      } finally {
        OC.FS.unlink(file);
      }
    },
  };
  return cad;
}

// ---- canonical triangles (OPT11d) ----
//
// The library places the same vertices for a shape and for the same shape read back from its
// bytes (store, workers), but breaks near ties in its triangulation differently when the last
// digits of the geometry move: one round trip flips some diagonals, a second flips others, a
// third may flip them back. So the triangles are set again here by a rule that depends only on
// the vertices and each face's border, never on the library's choice:
//
// 1. Per face, in its surface parameters (the library's own (u, v) of each node, scaled by the
//    surface's stretch along u and along v, fitted from the nodes), the inside edges are flipped
//    to the constrained Delaunay triangulation of the nodes: the border and the seams stay, every
//    other edge is a diagonal of the quad its two triangles make, and the quad takes the split
//    whose circle holds neither other corner. The library triangulates in these parameters too,
//    so the triangles keep their shape.
// 2. A near tie (the in-circle test within a relative 1e-9) is no tie: the diagonal through the
//    quad's first vertex (by x, then y, then z of its position, then u, then v) wins. That is the
//    Delaunay triangulation of the nodes under a fixed symbolic perturbation, which is unique, so
//    the flips reach it from any start.
// 3. A face without parameters for its nodes is flipped in space instead (`flipFaces3D`).
// 4. Then each triangle starts at its first vertex (same winding), and a face's triangles are
//    sorted by their vertices in that order (`orderFaces`): the bytes do not depend on the
//    library's order either.

/** For the quad a, b, c, d (winding order): true keeps diagonal a-c, false takes b-d, null: neither is proper. */
type Split = (a: number, b: number, c: number, d: number) => boolean | null;

/** Tie bands: the in-circle test in (u, v), relative to the quad's size^4. */
const TIE_UV = 1e-6;
/** Tie bands: the cotangent sums in space, relative. */
const TIE_3D = 1e-6;

/**
 * Lawson flips over the triangles `tri[start .. start + count)` until `split` keeps every inside
 * edge (capped at 8 flips per triangle). Edges used once (border, seams) never move. `nv` bounds
 * the vertex ids. Returns false, unchanged, when the face is not an edge manifold.
 */
export function flipFace(
  tri: Uint32Array,
  start: number,
  count: number,
  nv: number,
  split: Split,
  quick = true,
  noEars = false,
): boolean {
  const nt = count / 3;
  if (nt < 2) return true;
  if (nt === 2 && quick && !noEars) return flipPair(tri, start, nv, split);
  const n3 = 3 * nt;
  if (twin.length < n3) {
    twin = new Int32Array(2 * n3);
    stack = new Int32Array(8 * n3);
  }
  twin.fill(-1, 0, n3);
  let cap = 16;
  while (cap < 2 * n3) cap *= 2;
  if (edgeA.length < cap) {
    edgeA = new Int32Array(cap);
    edgeB = new Int32Array(cap);
    edgeH = new Int32Array(cap);
  }
  fT = tri;
  fS = start;
  fN = n3;
  fMask = cap - 1;
  if (!fillEdges()) return false; // a directed edge twice: not an edge manifold
  for (let h = 0; h < n3; h++) {
    const i = slotOf(tri[start + nextOf(h)]!, tri[start + h]!);
    if (edgeA[i] !== -1) twin[h] = edgeH[i]!;
  }
  let sp = 0;
  for (let h = n3 - 1; h >= 0; h--) if (twin[h]! > h) stack[sp++] = h;
  let budget = 8 * nt;
  while (sp > 0 && budget > 0) {
    const h = stack[--sp]!;
    const k = twin[h]!;
    if (k < 0) continue;
    // triangle of h: c -> a -> b; triangle of k: a -> c -> d; the quad a, b, c, d
    const h1 = nextOf(h),
      h2 = nextOf(h1),
      k1 = nextOf(k),
      k2 = nextOf(k1);
    const c = tri[start + h]!,
      a = tri[start + h1]!,
      b = tri[start + h2]!,
      d = tri[start + k2]!;
    // a quad with a repeated corner (a welded sliver, two triangles folded on each other) is
    // never flipped: its "other diagonal" would cut the border
    if (a === b || b === c || c === d || d === a || a === c || b === d)
      continue;
    // with noEars: never make a triangle on two border edges (on a curved face it is a chord
    // off the surface, and the face across that border may cut the same chord)
    if (
      noEars &&
      ((twin[h2]! < 0 && twin[k1]! < 0) || (twin[k2]! < 0 && twin[h1]! < 0))
    )
      continue;
    if (split(a, b, c, d) !== false) continue;
    // b-d may be an edge elsewhere already (curved faces): never doubled
    if (edgeA[slotOf(b, d)] !== -1 || edgeA[slotOf(d, b)] !== -1) continue;
    budget--;
    // the table now only answers "is an edge": a-c dies (a dead entry keeps probe chains)
    let i = slotOf(a, c);
    if (edgeA[i] !== -1) edgeB[i] = -2;
    i = slotOf(c, a);
    if (edgeA[i] !== -1) edgeB[i] = -2;
    i = slotOf(b, d);
    edgeA[i] = b;
    edgeB[i] = d;
    i = slotOf(d, b);
    edgeA[i] = d;
    edgeB[i] = b;
    const oh1 = twin[h1]!,
      oh2 = twin[h2]!,
      ok1 = twin[k1]!,
      ok2 = twin[k2]!;
    const th = h - (h % 3),
      tk = k - (k % 3);
    // T_h = b, c, d; T_k = d, a, b
    tri[start + th] = b;
    tri[start + th + 1] = c;
    tri[start + th + 2] = d;
    tri[start + tk] = d;
    tri[start + tk + 1] = a;
    tri[start + tk + 2] = b;
    fUsed += 2;
    if (2 * fUsed > cap) fillEdges();
    pairOf(th, oh2); // b -> c
    pairOf(th + 1, ok1); // c -> d
    pairOf(th + 2, tk + 2); // d -> b, b -> d
    pairOf(tk, ok2); // d -> a
    pairOf(tk + 1, oh1); // a -> b
    if (sp + 4 > stack.length) {
      const s2 = new Int32Array(2 * stack.length);
      s2.set(stack);
      stack = s2;
    }
    if (twin[th]! >= 0) stack[sp++] = th;
    if (twin[th + 1]! >= 0) stack[sp++] = th + 1;
    if (twin[tk]! >= 0) stack[sp++] = tk;
    if (twin[tk + 1]! >= 0) stack[sp++] = tk + 1;
  }
  return true;
}

// flipFace's working state, reused from face to face (one face at a time)
let twin = new Int32Array(96);
let stack = new Int32Array(384);
// directed edges in an open-addressing table: key (edgeA, edgeB), value the half-edge
let edgeA = new Int32Array(64);
let edgeB = new Int32Array(64);
let edgeH = new Int32Array(64);
let fT: Uint32Array = new Uint32Array(0);
let fS = 0,
  fN = 0,
  fMask = 0,
  fUsed = 0;
const nextOf = (h: number) => (h % 3 === 2 ? h - 2 : h + 1);
const pairOf = (x: number, y: number) => {
  twin[x] = y;
  if (y >= 0) twin[y] = x;
};
/** The slot of edge x -> y: its entry, or the empty slot where it would go. */
function slotOf(x: number, y: number): number {
  let i = (Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca77)) & fMask;
  while (edgeA[i] !== -1 && (edgeA[i] !== x || edgeB[i] !== y))
    i = (i + 1) & fMask;
  return i;
}
/** Fills the table from the face's current triangles; false on a directed edge twice. */
function fillEdges(): boolean {
  edgeA.fill(-1, 0, fMask + 1);
  fUsed = fN;
  for (let h = 0; h < fN; h++) {
    const x = fT[fS + h]!,
      y = fT[fS + nextOf(h)]!;
    const i = slotOf(x, y);
    if (edgeA[i] !== -1) return false;
    edgeA[i] = x;
    edgeB[i] = y;
    edgeH[i] = h;
  }
  return true;
}

/** `flipFace` for a face of two triangles (a quad): the same result without the tables. */
function flipPair(
  tri: Uint32Array,
  start: number,
  nv: number,
  split: Split,
): boolean {
  const t = [
    tri[start]!,
    tri[start + 1]!,
    tri[start + 2]!,
    tri[start + 3]!,
    tri[start + 4]!,
    tri[start + 5]!,
  ];
  // directed edges must be distinct, and exactly one edge shared (h in the first triangle)
  let h = -1,
    k = -1,
    shared = 0;
  for (let i = 0; i < 3; i++) {
    const a = t[i]!,
      b = t[(i + 1) % 3]!;
    for (let j = 3; j < 6; j++) {
      const x = t[j]!,
        y = t[j === 5 ? 3 : j + 1]!;
      if (x === a && y === b) return false;
      if (x === b && y === a) {
        shared++;
        h = i;
        k = j;
      }
    }
  }
  if (shared !== 1) {
    // not a plain quad: the general path
    return flipFace(tri, start, 6, nv, split, false);
  }
  const c = t[h]!,
    a = t[(h + 1) % 3]!,
    b = t[(h + 2) % 3]!,
    d = t[k === 3 ? 5 : k === 4 ? 3 : 4]!;
  if (a === b || b === c || c === d || d === a || a === c || b === d)
    return true;
  if (split(a, b, c, d) !== false) return true;
  tri[start] = b;
  tri[start + 1] = c;
  tri[start + 2] = d;
  tri[start + 3] = d;
  tri[start + 4] = a;
  tri[start + 5] = b;
  return true;
}

/** Ranks of points by their coordinates in order (`dim` numbers each), ties by index. */
export function rankOf(coords: ArrayLike<number>, dim: number): Uint32Array {
  const n = coords.length / dim;
  const order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  order.sort((a, b) => {
    for (let k = 0; k < dim; k++) {
      const d = coords[a * dim + k]! - coords[b * dim + k]!;
      if (d !== 0) return d < 0 ? -1 : 1;
    }
    return a - b;
  });
  const rank = new Uint32Array(n);
  for (let i = 0; i < n; i++) rank[order[i]!] = i;
  return rank;
}

/**
 * Ranks of points by a hash of their coordinates' bits (ties by position): a fixed order with
 * no direction in space, for the corner each triangle starts at. (Readers that sample a
 * triangle's first corner, such as how far round a round face goes, keep an even spread.)
 */
export function hashRankOf(positions: Float64Array): Uint32Array {
  const n = positions.length / 3;
  const bits = new Uint32Array(
    positions.buffer,
    positions.byteOffset,
    positions.length * 2,
  );
  const key = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let h = 0x811c9dc5;
    for (let k = 0; k < 6; k++) h = Math.imul(h ^ bits[i * 6 + k]!, 0x01000193);
    key[i] = h >>> 0;
  }
  const pos = rankOf(positions, 3);
  const order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  order.sort((a, b) => key[a]! - key[b]! || pos[a]! - pos[b]!);
  const rank = new Uint32Array(n);
  for (let i = 0; i < n; i++) rank[order[i]!] = i;
  return rank;
}

/**
 * Sine of the sum of the angle at corner 1 (between vectors p1, q1) and at corner 2 (p2, q2),
 * both unsigned (0 to half a turn): positive below half a turn, negative above.
 */
function sineOfSum(
  p1x: number,
  p1y: number,
  q1x: number,
  q1y: number,
  p2x: number,
  p2y: number,
  q2x: number,
  q2y: number,
): number {
  const l1 = Math.sqrt((p1x * p1x + p1y * p1y) * (q1x * q1x + q1y * q1y));
  const l2 = Math.sqrt((p2x * p2x + p2y * p2y) * (q2x * q2x + q2y * q2y));
  const s1 = Math.abs(p1x * q1y - p1y * q1x) / l1,
    c1 = (p1x * q1x + p1y * q1y) / l1;
  const s2 = Math.abs(p2x * q2y - p2y * q2x) / l2,
    c2 = (p2x * q2x + p2y * q2y) / l2;
  return s1 * c2 + c1 * s2;
}

/**
 * The first tie rule: the shorter diagonal in space (a relative 1e-9 apart), so a ring of points
 * on one circle is not fanned from one corner (a fan runs a diagonal through the centre).
 * null when the two are as long.
 */
function shorterAC(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
  dx: number,
  dy: number,
  dz: number,
): boolean | null {
  const ac =
    (cx - ax) * (cx - ax) + (cy - ay) * (cy - ay) + (cz - az) * (cz - az);
  const bd =
    (dx - bx) * (dx - bx) + (dy - by) * (dy - by) + (dz - bz) * (dz - bz);
  if (ac < bd * (1 - 1e-9)) return true;
  if (bd < ac * (1 - 1e-9)) return false;
  return null;
}

/** The last tie rule: the diagonal through the quad's first vertex by `rank`. */
const tieAC = (
  rank: Uint32Array,
  a: number,
  b: number,
  c: number,
  d: number,
) => {
  let first = a;
  for (const q of [b, c, d]) if (rank[q]! < rank[first]!) first = q;
  return first === a || first === c;
};

/**
 * Step 1 and 2 for one face: `nodes` holds per local node x, y, z (positions, any unit), u, v
 * (the scaled parameters); the face's triangles are `tri[start .. start + count)` with ids
 * `base + local node`.
 */
export function flipFaceUV(
  tri: Uint32Array,
  start: number,
  count: number,
  base: number,
  nodes: Float64Array,
  tiesOnly = false,
): boolean {
  const n = nodes.length / 5;
  const rank = rankOf(nodes, 5);
  const U = (i: number) => nodes[(i - base) * 5 + 3]!;
  const W = (i: number) => nodes[(i - base) * 5 + 4]!;
  const orient0 = (p: number, q: number, r: number) =>
    (U(q) - U(p)) * (W(r) - W(p)) - (W(q) - W(p)) * (U(r) - U(p));
  // a reversed face runs its triangles clockwise in (u, v)
  let turning = 0;
  for (let o = start; o < start + count; o += 3)
    turning += orient0(tri[o]!, tri[o + 1]!, tri[o + 2]!);
  const sgn = turning < 0 ? -1 : 1;
  const orient = (p: number, q: number, r: number) => sgn * orient0(p, q, r);
  const local = (i: number) => i - base;
  /** Two nodes at one point in space (a seam, a collapsed edge at a pole or corner). */
  const samePoint = (p: number, q: number) => {
    const i = (p - base) * 5,
      j = (q - base) * 5;
    return (
      nodes[i] === nodes[j] &&
      nodes[i + 1] === nodes[j + 1] &&
      nodes[i + 2] === nodes[j + 2]
    );
  };
  const split: Split = (a, b, c, d) => {
    // a quad with two corners at one point in space is never flipped: after the weld one of
    // its splits folds onto the neighbouring face
    if (
      samePoint(a, b) ||
      samePoint(b, c) ||
      samePoint(c, d) ||
      samePoint(d, a) ||
      samePoint(a, c) ||
      samePoint(b, d)
    )
      return true;
    // a corner triangle thinner than a relative 1e-9 is not proper (parameters move in their
    // last digits after a round trip; a test at zero would follow them)
    const L =
      (U(c) - U(a)) * (U(c) - U(a)) +
      (W(c) - W(a)) * (W(c) - W(a)) +
      (U(d) - U(b)) * (U(d) - U(b)) +
      (W(d) - W(b)) * (W(d) - W(b));
    const eps = 1e-9 * L;
    const okAC = orient(a, b, c) > eps && orient(a, c, d) > eps;
    const okBD = orient(b, c, d) > eps && orient(b, d, a) > eps;
    if (tiesOnly ? !okAC || !okBD : !okAC)
      return tiesOnly || !okBD ? true : false;
    if (!okBD) return true;
    // Delaunay in (u, v): keep a-c while the corners b and d facing it add up to at most half a
    // turn (the sine of their sum is not negative); within TIE_UV of half a turn, a tie
    const sum = sineOfSum(
      U(a) - U(b),
      W(a) - W(b),
      U(c) - U(b),
      W(c) - W(b),
      U(c) - U(d),
      W(c) - W(d),
      U(a) - U(d),
      W(a) - W(d),
    );
    if (sum > TIE_UV) return true;
    if (sum < -TIE_UV) return tiesOnly; // a strip keeps the library's split off ties
    {
      const la = (a - base) * 5,
        lb = (b - base) * 5,
        lc = (c - base) * 5,
        ld = (d - base) * 5;
      const pick = shorterAC(
        nodes[la]!,
        nodes[la + 1]!,
        nodes[la + 2]!,
        nodes[lb]!,
        nodes[lb + 1]!,
        nodes[lb + 2]!,
        nodes[lc]!,
        nodes[lc + 1]!,
        nodes[lc + 2]!,
        nodes[ld]!,
        nodes[ld + 1]!,
        nodes[ld + 2]!,
      );
      if (pick !== null) return pick;
    }
    return tieAC(rank, local(a), local(b), local(c), local(d));
  };
  return flipFace(tri, start, count, base + n, split, true, tiesOnly);
}

/**
 * Stretch of the parameters: (su, sv) with |dP|^2 ~ su^2 du^2 + sv^2 dv^2 fitted over the node
 * pairs `pairs` (flat local indices; the face's border edges in a fixed order, so the fit does
 * not follow the inside triangles) by least squares, no cross term. 1, 1 when not fitted.
 */
export function stretchOf(
  nodes: Float64Array,
  pairs: ArrayLike<number>,
): [number, number] {
  let s11 = 0,
    s12 = 0,
    s22 = 0,
    r1 = 0,
    r2 = 0;
  for (let e = 0; e + 1 < pairs.length; e += 2) {
    const o = pairs[e]! * 5,
      p = pairs[e + 1]! * 5;
    const dx = nodes[p]! - nodes[o]!,
      dy = nodes[p + 1]! - nodes[o + 1]!,
      dz = nodes[p + 2]! - nodes[o + 2]!;
    const du = nodes[p + 3]! - nodes[o + 3]!,
      dv = nodes[p + 4]! - nodes[o + 4]!;
    const d = dx * dx + dy * dy + dz * dz;
    const a = du * du,
      b = dv * dv;
    s11 += a * a;
    s12 += a * b;
    s22 += b * b;
    r1 += d * a;
    r2 += d * b;
  }
  const det = s11 * s22 - s12 * s12;
  if (!(det > 1e-12 * s11 * s22)) return [1, 1];
  const A = (r1 * s22 - r2 * s12) / det;
  const B = (s11 * r2 - s12 * r1) / det;
  if (!(A > 0) || !(B > 0)) return [1, 1];
  return [Math.sqrt(A), Math.sqrt(B)];
}

/** Step 3: flips in space, for faces without parameters (welded ids into `positions`). */
export function flipFaces3D(
  positions: Float64Array,
  triangles: Uint32Array,
  groups: readonly { start: number; count: number }[],
  rank: Uint32Array = rankOf(positions, 3),
  noEars = false,
): void {
  if (!groups.length) return;
  const nv = positions.length / 3;
  const P = positions;
  // corner cotangent: u = p - o, v = q - o; its cross product is the corner triangle's normal
  // (the same triangle at any of its corners), so it also gives the triangle's turn
  let cotv = 0,
    turnv = 0;
  let n0 = 0,
    n1 = 0,
    n2 = 0;
  /** Sets `cotv` (NaN when degenerate) and `turnv` for the corner o of the triangle o, p, q. */
  const corner = (o: number, p: number, q: number) => {
    const ox = P[o * 3]!,
      oy = P[o * 3 + 1]!,
      oz = P[o * 3 + 2]!;
    const ux = P[p * 3]! - ox,
      uy = P[p * 3 + 1]! - oy,
      uz = P[p * 3 + 2]! - oz;
    const vx = P[q * 3]! - ox,
      vy = P[q * 3 + 1]! - oy,
      vz = P[q * 3 + 2]! - oz;
    const cx = uy * vz - uz * vy,
      cy = uz * vx - ux * vz,
      cz = ux * vy - uy * vx;
    const c2 = cx * cx + cy * cy + cz * cz;
    const uu = ux * ux + uy * uy + uz * uz,
      vv = vx * vx + vy * vy + vz * vz;
    turnv = cx * n0 + cy * n1 + cz * n2;
    cotv =
      c2 > 1e-24 * uu * vv
        ? (ux * vx + uy * vy + uz * vz) / Math.sqrt(c2)
        : NaN;
  };
  const split: Split = (a, b, c, d) => {
    // the quad's normal from its diagonals: the same for both splits
    const ex = P[c * 3]! - P[a * 3]!,
      ey = P[c * 3 + 1]! - P[a * 3 + 1]!,
      ez = P[c * 3 + 2]! - P[a * 3 + 2]!;
    const fx = P[d * 3]! - P[b * 3]!,
      fy = P[d * 3 + 1]! - P[b * 3 + 1]!,
      fz = P[d * 3 + 2]! - P[b * 3 + 2]!;
    n0 = ey * fz - ez * fy;
    n1 = ez * fx - ex * fz;
    n2 = ex * fy - ey * fx;
    corner(b, c, a); // triangle a, b, c
    const cb = cotv,
      tb = turnv;
    corner(d, a, c); // triangle a, c, d
    const cd = cotv,
      td = turnv;
    corner(a, b, d); // triangle b, d, a
    const ca = cotv,
      ta = turnv;
    corner(c, d, b); // triangle b, c, d
    const cc = cotv,
      tc = turnv;
    const okAC = cb === cb && cd === cd && tb > 0 && td > 0;
    const okBD = ca === ca && cc === cc && tc > 0 && ta > 0;
    if (!okAC) return okBD ? false : null;
    if (!okBD) return true;
    // a flat face: the split whose opposite corners add up to less (locally Delaunay); a near
    // tie by the first vertex
    const sAC = cb + cd,
      sBD = ca + cc;
    const tol = TIE_3D * (1 + Math.abs(sAC) + Math.abs(sBD));
    if (sAC > sBD + tol) return true;
    if (sBD > sAC + tol) return false;
    {
      const pick = shorterAC(
        P[a * 3]!,
        P[a * 3 + 1]!,
        P[a * 3 + 2]!,
        P[b * 3]!,
        P[b * 3 + 1]!,
        P[b * 3 + 2]!,
        P[c * 3]!,
        P[c * 3 + 1]!,
        P[c * 3 + 2]!,
        P[d * 3]!,
        P[d * 3 + 1]!,
        P[d * 3 + 2]!,
      );
      if (pick !== null) return pick;
    }
    return tieAC(rank, a, b, c, d);
  };
  for (const g of groups)
    if (g.count >= 6)
      flipFace(triangles, g.start, g.count, nv, split, true, noEars);
}

/** Step 4: each triangle from its first vertex by position, a face's triangles sorted. */
export function orderFaces(
  positions: Float64Array,
  triangles: Uint32Array,
  groups: readonly { start: number; count: number }[],
  rank: Uint32Array = rankOf(positions, 3),
): void {
  const nv = rank.length;
  const byRank = new Uint32Array(nv);
  for (let i = 0; i < nv; i++) byRank[rank[i]!] = i;
  // three ranks packed in one exact number while nv^3 < 2^53: a numeric sort, the same order
  // as comparing rank by rank
  const packed = nv < 200000;
  let keys = new Float64Array(64);
  for (const g of groups) {
    const nt = g.count / 3;
    if (nt < 1) continue;
    if (packed) {
      if (keys.length < nt) keys = new Float64Array(2 * nt);
      const k = keys.subarray(0, nt);
      for (let t = 0; t < nt; t++) {
        const o = g.start + 3 * t;
        const r0 = rank[triangles[o]!]!,
          r1 = rank[triangles[o + 1]!]!,
          r2 = rank[triangles[o + 2]!]!;
        k[t] =
          r0 <= r1 && r0 <= r2
            ? (r0 * nv + r1) * nv + r2
            : r1 <= r2
              ? (r1 * nv + r2) * nv + r0
              : (r2 * nv + r0) * nv + r1;
      }
      k.sort();
      for (let t = 0; t < nt; t++) {
        const o = g.start + 3 * t;
        const x = k[t]!;
        const r2 = x % nv,
          q = (x - r2) / nv,
          r1 = q % nv,
          r0 = (q - r1) / nv;
        triangles[o] = byRank[r0]!;
        triangles[o + 1] = byRank[r1]!;
        triangles[o + 2] = byRank[r2]!;
      }
      continue;
    }
    const rows = new Array<[number, number, number]>(nt);
    for (let t = 0; t < nt; t++) {
      const o = g.start + 3 * t;
      const p0 = triangles[o]!,
        p1 = triangles[o + 1]!,
        p2 = triangles[o + 2]!;
      const r0 = rank[p0]!,
        r1 = rank[p1]!,
        r2 = rank[p2]!;
      rows[t] =
        r0 <= r1 && r0 <= r2
          ? [p0, p1, p2]
          : r1 <= r2
            ? [p1, p2, p0]
            : [p2, p0, p1];
    }
    rows.sort(
      (x, y) =>
        rank[x[0]]! - rank[y[0]]! ||
        rank[x[1]]! - rank[y[1]]! ||
        rank[x[2]]! - rank[y[2]]!,
    );
    for (let t = 0; t < nt; t++) {
      const o = g.start + 3 * t;
      triangles[o] = rows[t]![0];
      triangles[o + 1] = rows[t]![1];
      triangles[o + 2] = rows[t]![2];
    }
  }
}
