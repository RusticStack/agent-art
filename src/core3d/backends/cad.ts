// Interface to the CAD (boundary representation) library: OpenCascade through replicad.
// This is the only file that imports replicad or replicad-opencascadejs.
//
// Units: our interface is in metres. The library is unitless; we hand it millimetres
// (MM_PER_M = 1000) because its fixed tolerances (1e-7) suit part sizes of millimetres
// to metres. Every value crosses this file's boundary converted exactly once.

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
  chamfer(body: ShapeRef, edges: ShapeRef[], distance: number): OpResult;
  fillet(body: ShapeRef, edges: ShapeRef[], radius: number): OpResult;
  faces(shape: ShapeRef): ShapeRef[];
  edges(shape: ShapeRef): ShapeRef[];
  same(a: ShapeRef, b: ShapeRef): boolean;
  hash(a: ShapeRef): number;
  faceInfo(face: ShapeRef): FaceInfo;
  edgeInfo(edge: ShapeRef): EdgeInfo;
  /** Shortest distance between two shapes, metres. */
  distance(a: ShapeRef, b: ShapeRef): number;
  /** Shortest distance from a point to a shape, metres. */
  distanceToPoint(shape: ShapeRef, p: Vec3): number;
  isValid(shape: ShapeRef): boolean;
  volume(shape: ShapeRef): number;
  mesh(shape: ShapeRef, tolerance: number, angularTolerance: number): CadMesh;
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
export function loadCad(options: { importer?: Importer } = {}): Promise<Cad> {
  if (options.importer) return open(options.importer);
  loaded ??= open(defaultImporter);
  return loaded;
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
  return makeCad(OC, R);
}

function makeCad(OC: any, R: any): Cad {
  const S = MM_PER_M;
  const toMm = (v: Vec3): Vec3 => [v[0] * S, v[1] * S, v[2] * S];
  const toM = (v: { x: number; y: number; z: number }): Vec3 => [
    v.x / S,
    v.y / S,
    v.z / S,
  ];
  const ref = (oc: unknown): ShapeRef => oc as ShapeRef;
  const raw = (r: ShapeRef): any => r as any;
  const progress = () => new OC.Message_ProgressRange();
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
        bucket.push(cur);
        seen.set(h, bucket);
        out.push(kind === "face" ? OC.TopoDS.Face(cur) : OC.TopoDS.Edge(cur));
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
      return R.drawCircle(radius * S).translate(center[0] * S, center[1] * S);
    }
    let pen = R.draw([outline.start[0] * S, outline.start[1] * S]);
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
        const plane = new R.Plane(toMm(frame.origin), frame.xDir, frame.normal);
        const face = drawingOf(outline).sketchOnPlane(plane).face();
        const profileEdges = explore(ref(face.wrapped), "edge");
        const n = frame.normal;
        const len = Math.hypot(n[0], n[1], n[2]);
        const k = (depth * S) / len;
        const builder = new OC.BRepPrimAPI_MakePrism(
          face.wrapped,
          new OC.gp_Vec(n[0] * k, n[1] * k, n[2] * k),
          false,
          true,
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
      const builder = new OC.BRepAlgoAPI_Cut(raw(body), raw(tool), progress());
      builder.Build(progress());
      if (!builder.IsDone())
        throw new CadError("Cut failed.", "BRepAlgoAPI_Cut not done");
      return { shape: ref(builder.Shape()), history: historyOf(builder) };
    },
    chamfer(body, edges, distance) {
      try {
        const builder = new OC.BRepFilletAPI_MakeChamfer(raw(body));
        for (const e of edges) builder.Add(distance * S, raw(e));
        builder.Build(progress());
        if (!builder.IsDone()) throw new Error("chamfer not done");
        return { shape: ref(builder.Shape()), history: historyOf(builder) };
      } catch (e) {
        throw new CadError("Chamfer failed.", libraryText(e));
      }
    },
    fillet(body, edges, radius) {
      try {
        const builder = new OC.BRepFilletAPI_MakeFillet(
          raw(body),
          OC.ChFi3d_FilletShape.ChFi3d_Rational,
        );
        for (const e of edges) builder.Add(radius * S, raw(e));
        builder.Build(progress());
        if (!builder.IsDone()) throw new Error("fillet not done");
        return { shape: ref(builder.Shape()), history: historyOf(builder) };
      } catch (e) {
        throw new CadError("Fillet failed.", libraryText(e));
      }
    },
    faces: (shape) => explore(shape, "face"),
    edges: (shape) => explore(shape, "edge"),
    same: (a, b) => raw(a).IsSame(raw(b)),
    hash: (a) => OC.ReplicadShapeHasher.HashCode(raw(a), HASH_MAX),
    faceInfo(face) {
      // replicad wrappers delete what they wrap when collected: give them their own handle
      const f = new R.Face(OC.TopoDS.Face(raw(face)));
      let tri = f.triangulation(0);
      if (!tri) {
        new OC.BRepMesh_IncrementalMesh(raw(face), 0.05, false, 0.3, false);
        tri = f.triangulation(0);
      }
      let point: Vec3;
      const ti: number[] | undefined = tri?.trianglesIndexes;
      if (tri && ti && ti.length >= 3) {
        // centroid of the largest triangle of the face's own triangulation: inside the face
        let best = 0;
        let bestArea = -1;
        const v = tri.vertices;
        const tt = ti;
        for (let t = 0; t < tt.length; t += 3) {
          const [a, b, c] = [tt[t], tt[t + 1], tt[t + 2]];
          const ux = v[b * 3] - v[a * 3],
            uy = v[b * 3 + 1] - v[a * 3 + 1],
            uz = v[b * 3 + 2] - v[a * 3 + 2];
          const wx = v[c * 3] - v[a * 3],
            wy = v[c * 3 + 1] - v[a * 3 + 1],
            wz = v[c * 3 + 2] - v[a * 3 + 2];
          const ar = Math.hypot(
            uy * wz - uz * wy,
            uz * wx - ux * wz,
            ux * wy - uy * wx,
          );
          if (ar > bestArea) {
            bestArea = ar;
            best = t;
          }
        }
        const ids = [tt[best], tt[best + 1], tt[best + 2]];
        const c = [0, 1, 2].map(
          (k) =>
            (v[ids[0] * 3 + k] + v[ids[1] * 3 + k] + v[ids[2] * 3 + k]) / 3,
        );
        point = [c[0] / S, c[1] / S, c[2] / S];
      } else {
        point = toM(f.center);
      }
      // move the point onto the exact surface (a triangle of a curved face sits off it by the chord sag)
      try {
        const [u, v] = f.uvCoordinates(toMm(point));
        const adaptor = new OC.BRepAdaptor_Surface(raw(face), false);
        const pnt = new OC.gp_Pnt();
        adaptor.D0(u, v, pnt);
        point = [pnt.X() / S, pnt.Y() / S, pnt.Z() / S];
        pnt.delete();
        adaptor.delete();
      } catch {
        // keep the triangle point
      }
      const nrm = f.normalAt(toMm(point));
      const props = new OC.GProp_GProps();
      OC.BRepGProp.SurfaceProperties(raw(face), props, 1e-7, true);
      const area = props.Mass() / (S * S);
      props.delete();
      const nl = Math.hypot(nrm.x, nrm.y, nrm.z) || 1;
      return {
        surface: f.geomType,
        point,
        normal: [nrm.x / nl, nrm.y / nl, nrm.z / nl],
        area,
      };
    },
    edgeInfo(edge) {
      const e = new R.Edge(OC.TopoDS.Edge(raw(edge)));
      return {
        start: toM(e.startPoint),
        end: toM(e.endPoint),
        mid: toM(e.pointAt(0.5)),
        length: e.length / S,
        curve: e.geomType,
      };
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
      const vtx = new OC.BRepBuilderAPI_MakeVertex(
        new OC.gp_Pnt(mm[0], mm[1], mm[2]),
      ).Vertex();
      return cad.distance(shape, ref(vtx));
    },
    isValid(shape) {
      const a = new OC.BRepCheck_Analyzer(raw(shape), true, false);
      const ok = a.IsValid();
      a.delete();
      return ok;
    },
    volume(shape) {
      const props = new OC.GProp_GProps();
      OC.BRepGProp.VolumeProperties(raw(shape), props, false, false, false);
      const v = props.Mass() / (S * S * S);
      props.delete();
      return v;
    },
    mesh(shape, tolerance, angularTolerance) {
      const shapeObj = R.cast(R.downcast(raw(shape)));
      const m = shapeObj.mesh({ tolerance: tolerance * S, angularTolerance });
      const faces = explore(shape, "face");
      const byHash = new Map<number, number[]>();
      faces.forEach((f, i) => {
        const h = cad.hash(f);
        byHash.set(h, [...(byHash.get(h) ?? []), i]);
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
      const keyIndex = new Map<string, number>();
      const remap = new Uint32Array(m.vertices.length / 3);
      const pos: number[] = [];
      for (let i = 0; i < m.vertices.length / 3; i++) {
        const key = `${m.vertices[i * 3]}|${m.vertices[i * 3 + 1]}|${m.vertices[i * 3 + 2]}`;
        let k = keyIndex.get(key);
        if (k === undefined) {
          k = pos.length / 3;
          keyIndex.set(key, k);
          pos.push(
            m.vertices[i * 3] / S,
            m.vertices[i * 3 + 1] / S,
            m.vertices[i * 3 + 2] / S,
          );
        }
        remap[i] = k;
      }
      const triangles = new Uint32Array(m.triangles.length);
      for (let i = 0; i < triangles.length; i++)
        triangles[i] = remap[m.triangles[i]];
      return { positions: Float64Array.from(pos), triangles, faceOfTriangle };
    },
  };
  return cad;
}
