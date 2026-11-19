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
  options: {
    importer?: Importer;
    fresh?: boolean;
    /** The library's compiled WebAssembly (`compileCadModule`): instantiated, not compiled again. */
    module?: WebAssembly.Module;
  } = {},
): Promise<Cad> {
  if (options.importer) return open(options.importer, options.module);
  // a new library instance with its own memory (after one stopped); it becomes the cached one
  if (options.fresh) return (loaded = open(defaultImporter, options.module));
  loaded ??= open(defaultImporter, options.module);
  return loaded;
}

/** Library instances opened with the plain import (a worker thread can open the same library). */
const plainImport = new WeakSet<object>();

/** True when `cad` was opened with the plain import, so another thread can load the same library. */
export const cadOfPlainImport = (cad: Cad): boolean => plainImport.has(cad);

/**
 * The library's WebAssembly compiled once, for library instances in worker threads (each
 * instantiates it, no compile). Null when the library is not found by the plain import.
 */
export async function compileCadModule(): Promise<WebAssembly.Module | null> {
  try {
    const url = import.meta.resolve("replicad-opencascadejs/wasm");
    const fs = await import("node:fs");
    return await WebAssembly.compile(fs.readFileSync(new URL(url)));
  } catch {
    return null;
  }
}

const missing = (cause: unknown): Error =>
  new Error(
    "The CAD library is missing (replicad and replicad-opencascadejs). " +
      "Install the 3D profile with `agent-art setup 3d`, then retry. Cause: " +
      String((cause as Error)?.message ?? cause).slice(0, 160),
  );

async function open(
  importer: Importer,
  module?: WebAssembly.Module,
): Promise<Cad> {
  let OC: any;
  let R: any;
  try {
    const ocModule = await importer("replicad-opencascadejs");
    // the module finds its WebAssembly file beside itself, wherever it was installed; a module
    // compiled once (a worker thread's) is instantiated instead
    OC = await ocModule.default(
      module
        ? {
            instantiateWasm(
              imports: WebAssembly.Imports,
              ok: (i: WebAssembly.Instance) => void,
            ) {
              void WebAssembly.instantiate(module, imports).then(ok);
              return {};
            },
          }
        : undefined,
    );
    R = await importer("replicad");
    R.setOC(OC);
  } catch (e) {
    throw missing(e);
  }
  const cad = makeCad(OC, R, importer);
  if (importer === defaultImporter) plainImport.add(cad);
  return cad;
}

// replicad keeps one library instance for the whole process (setOC): an instance points it at
// itself before each replicad call, so two instances can live side by side
let replicadOn: unknown = null;

function makeCad(OC: any, R0: any, importer: Importer): Cad {
  const S = MM_PER_M;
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
      for (let i = 0; i < triangles.length; i++)
        triangles[i] = remap[m.triangles[i]];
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
