// Exact part: a solid in the CAD library whose every face carries the name of the
// operation that made it and its role there. First thin layer (proof P0.5); the full
// kernel interface is built on it later.
//
// How names are kept:
// - history: the library reports, per operation, which result faces came from which
//   input face (modified, unchanged or deleted) and which were generated from an edge.
// - geometry: for a face history leaves unnamed (or when asked to), its point on the
//   exact surface is tested against the input faces and the tool's faces: same surface
//   kind, parallel normal for planes, distance under 1 micrometre to the trimmed face.

import { CadError } from "../backends/cad.ts";
import type { Cad, Frame, Outline, ShapeRef, Vec3 } from "../backends/cad.ts";

export interface FaceName {
  op: string;
  role: string;
  /** How the name was found for this face in the last operation that touched it. */
  via: "history" | "geometry";
}

export type Naming = "history" | "geometry";

export const nameText = (n: FaceName): string => `${n.op}:${n.role}`;

export interface NamedFace {
  face: ShapeRef;
  name: FaceName | null;
}

export interface OpRecord {
  op: string;
  kind: "extrude" | "cut" | "chamfer" | "fillet";
  ms: number;
  faces: number;
  unnamed: number;
  byHistory: number;
  byGeometry: number;
}

/** Edge query: edges whose two faces match the two name patterns (`*` matches any run of characters). */
export interface EdgeQuery {
  between: [string, string];
}

export interface EdgeReport {
  between: [string, string];
  at: Vec3;
  length: number;
  /** Largest finish size this edge allows on its own, metres. */
  allows: number;
}

export type FinishReply =
  | { ok: true; edges: number }
  | {
      ok: false;
      message: string;
      requested: number;
      tooShort: EdgeReport[];
      largestWorking: number | null;
      retry: string;
    };

const SAME_POINT = 1e-6; // metres
const glob = (pattern: string): RegExp =>
  new RegExp(
    "^" +
      pattern
        .split("*")
        .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
        .join(".*") +
      "$",
  );

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const dist = (a: Vec3, b: Vec3) =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const fmt = (v: number) => Number(v.toFixed(5)).toString();
const fmtP = (p: Vec3) => `(${p.map(fmt).join(", ")})`;

/** Index of result faces for fast "which face is this" lookups. */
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

export class ExactPart {
  readonly cad: Cad;
  shape: ShapeRef;
  faces: NamedFace[];
  readonly log: OpRecord[] = [];
  naming: Naming;

  private constructor(
    cad: Cad,
    shape: ShapeRef,
    faces: NamedFace[],
    naming: Naming,
  ) {
    this.cad = cad;
    this.shape = shape;
    this.faces = faces;
    this.naming = naming;
  }

  /** A body: a closed outline drawn in a frame, extruded along the frame normal. */
  static extrude(
    cad: Cad,
    args: {
      id: string;
      outline: Outline;
      frame: Frame;
      depth: number;
      naming?: Naming;
    },
  ): ExactPart {
    const t = performance.now();
    const named = prismNamed(
      cad,
      args.id,
      args.outline,
      args.frame,
      args.depth,
      "side",
      "cap.start",
      "cap.end",
    );
    const part = new ExactPart(
      cad,
      named.solid,
      named.faces,
      args.naming ?? "history",
    );
    part.record("extrude", args.id, t, named.faces.length);
    return part;
  }

  get unnamedCount(): number {
    return this.faces.filter((f) => !f.name).length;
  }

  names(): string[] {
    return this.faces.map((f) => (f.name ? nameText(f.name) : "(unnamed)"));
  }

  /**
   * Cut a pocket, slot or hole: the outline is extruded from the frame along its normal by
   * `depth` and removed. Tool faces are named `wall.<n>` (made by outline segment n),
   * `floor` (the far end) and `mouth` (the near end, usually outside the part).
   */
  cut(args: {
    id: string;
    outline: Outline;
    frame: Frame;
    depth: number;
  }): this {
    const t = performance.now();
    const tool = prismNamed(
      this.cad,
      args.id,
      args.outline,
      args.frame,
      args.depth,
      "wall",
      "mouth",
      "floor",
    );
    const res = this.cad.cut(this.shape, tool.solid);
    const sources: Source[] = [
      ...this.sourcesOf(),
      ...tool.faces.map((f) => ({ face: f.face, name: f.name! })),
    ];
    this.adopt(res.shape, sources, res.history, []);
    this.record("cut", args.id, t);
    return this;
  }

  /** Edges whose two faces match the query. */
  edges(q: EdgeQuery): { edge: ShapeRef; faces: [string, string] }[] {
    const [a, b] = [glob(q.between[0]), glob(q.between[1])];
    return this.edgeTable().filter(
      ({ faces }) =>
        (a.test(faces[0]) && b.test(faces[1])) ||
        (a.test(faces[1]) && b.test(faces[0])),
    );
  }

  /** Chamfer the queried edges by `distance` metres on both faces. */
  chamfer(args: {
    id: string;
    edges: EdgeQuery;
    distance: number;
  }): FinishReply {
    return this.finish("chamfer", args.id, args.edges, args.distance);
  }

  /** Round the queried edges with `radius` metres. */
  fillet(args: { id: string; edges: EdgeQuery; radius: number }): FinishReply {
    return this.finish("fillet", args.id, args.edges, args.radius);
  }

  // ----- internals -----

  private finish(
    kind: "chamfer" | "fillet",
    id: string,
    query: EdgeQuery,
    size: number,
  ): FinishReply {
    const t = performance.now();
    const selected = this.edges(query);
    if (selected.length === 0) {
      return {
        ok: false,
        message: `No edge lies between faces "${query.between[0]}" and "${query.between[1]}". List the face names with names() and query two that touch.`,
        requested: size,
        tooShort: [],
        largestWorking: null,
        retry: "",
      };
    }
    const edges = selected.map((s) => s.edge);
    const limits = this.edgeLimits(selected);
    const tooShort = limits.filter((l) => l.allows <= size);
    const run = (v: number) =>
      kind === "chamfer"
        ? this.cad.chamfer(this.shape, edges, v)
        : this.cad.fillet(this.shape, edges, v);
    const works = (v: number): boolean => {
      try {
        return this.cad.isValid(run(v).shape);
      } catch (e) {
        if (e instanceof CadError) return false;
        throw e;
      }
    };
    if (tooShort.length === 0) {
      try {
        const res = run(size);
        if (this.cad.isValid(res.shape)) {
          const generated = selected.map((s) => ({
            edge: s.edge,
            name: {
              op: id,
              role: `${kind}[${[...s.faces].sort().join("|")}]`,
              via: "history" as const,
            },
          }));
          this.adopt(res.shape, this.sourcesOf(), res.history, generated);
          this.record(kind, id, t);
          return { ok: true, edges: edges.length };
        }
      } catch (e) {
        if (!(e instanceof CadError)) throw e;
      }
    }
    // Too large (or the library refused): find the largest value that works for the whole selection.
    const bound = Math.min(size, ...limits.map((l) => l.allows));
    let best: number | null = null;
    let lo = 0;
    let hi = bound;
    const first = Math.floor(bound * 0.999 * 1e5) / 1e5; // 0.01 mm steps
    if (first > 0 && works(first)) best = first;
    else {
      for (let i = 0; i < 12; i++) {
        const mid = Math.floor(((lo + hi) / 2) * 1e5) / 1e5;
        if (mid <= 0) break;
        if (works(mid)) {
          best = mid;
          lo = mid;
        } else hi = mid;
      }
    }
    const what = kind === "chamfer" ? "Chamfer" : "Fillet";
    const listed = tooShort
      .slice(0, 6)
      .map(
        (l) =>
          `edge between "${l.between[0]}" and "${l.between[1]}" at ${fmtP(l.at)} m allows ${fmt(l.allows)} m`,
      );
    const more = tooShort.length > 6 ? `, and ${tooShort.length - 6} more` : "";
    const head =
      tooShort.length > 0
        ? `${what} ${fmt(size)} m is too large for ${tooShort.length} of ${edges.length} edges: ${listed.join("; ")}${more}.`
        : `${what} ${fmt(size)} m failed on ${edges.length} edges, though no single edge is too short by its faces.`;
    const retry =
      best !== null
        ? `${kind}({ edges: ${JSON.stringify(query)}, ${kind === "chamfer" ? "distance" : "radius"}: ${fmt(best)} })`
        : "";
    const tail =
      best !== null
        ? ` The largest value that works for the whole selection is ${fmt(best)} m. Call ${retry}.`
        : " No value down to 0.01 mm works; select fewer edges.";
    return {
      ok: false,
      message: head + tail,
      requested: size,
      tooShort,
      largestWorking: best,
      retry,
    };
  }

  /** Per edge: how large a chamfer its two faces allow (distance to the nearest edge of each face that does not touch it). */
  private edgeLimits(
    selected: { edge: ShapeRef; faces: [string, string] }[],
  ): EdgeReport[] {
    const table = this.edgeFaceIndex();
    const selectedSet = selected.map((s) => s.edge);
    return selected.map((s) => {
      const info = this.cad.edgeInfo(s.edge);
      let allows = Infinity;
      for (const fi of table.facesOf(s.edge)) {
        for (const other of this.cad.edges(this.faces[fi].face)) {
          if (this.cad.same(other, s.edge)) continue;
          const o = this.cad.edgeInfo(other);
          const touches = [o.start, o.end].some(
            (p) =>
              dist(p, info.start) < SAME_POINT ||
              dist(p, info.end) < SAME_POINT,
          );
          if (touches) continue;
          const gap = this.cad.distance(other, s.edge);
          const shared = selectedSet.some((e) => this.cad.same(e, other))
            ? gap / 2
            : gap;
          allows = Math.min(allows, shared);
        }
      }
      return { between: s.faces, at: info.mid, length: info.length, allows };
    });
  }

  private edgeFaceIndex() {
    const edgeList: ShapeRef[] = [];
    const faceLists: number[][] = [];
    const buckets = new Map<number, number[]>();
    this.faces.forEach((f, fi) => {
      for (const e of this.cad.edges(f.face)) {
        const h = this.cad.hash(e);
        const b = buckets.get(h) ?? [];
        let idx = b.find((i) => this.cad.same(edgeList[i], e));
        if (idx === undefined) {
          idx = edgeList.length;
          edgeList.push(e);
          faceLists.push([]);
          b.push(idx);
          buckets.set(h, b);
        }
        if (!faceLists[idx].includes(fi)) faceLists[idx].push(fi);
      }
    });
    const facesOf = (e: ShapeRef): number[] => {
      const b = buckets.get(this.cad.hash(e)) ?? [];
      const i = b.find((k) => this.cad.same(edgeList[k], e));
      return i === undefined ? [] : faceLists[i];
    };
    return { edgeList, faceLists, facesOf };
  }

  private edgeTable(): { edge: ShapeRef; faces: [string, string] }[] {
    const { edgeList, faceLists } = this.edgeFaceIndex();
    const out: { edge: ShapeRef; faces: [string, string] }[] = [];
    edgeList.forEach((e, i) => {
      const fl = faceLists[i];
      if (fl.length !== 2) return;
      const n = fl.map((fi) => this.faces[fi].name);
      if (!n[0] || !n[1]) return;
      out.push({ edge: e, faces: [nameText(n[0]), nameText(n[1])] });
    });
    return out;
  }

  private sourcesOf(): Source[] {
    return this.faces
      .filter((f) => f.name)
      .map((f) => ({ face: f.face, name: f.name! }));
  }

  /** Name every face of `shape` from the operation's history, then by geometry for the rest. */
  private adopt(
    shape: ShapeRef,
    sources: Source[],
    history: {
      modified(f: ShapeRef): ShapeRef[];
      deleted(f: ShapeRef): boolean;
      generated(f: ShapeRef): ShapeRef[];
    },
    generated: { edge: ShapeRef; name: FaceName }[],
  ): void {
    const index = new FaceIndex(this.cad, this.cad.faces(shape));
    const names: (FaceName | null)[] = index.faces.map(() => null);
    if (this.naming === "history") {
      for (const s of sources) {
        if (history.deleted(s.face)) continue;
        const mods = history.modified(s.face);
        const targets = mods.length ? mods : [s.face];
        for (const m of targets) {
          const i = index.find(m);
          if (i >= 0 && !names[i]) names[i] = { ...s.name, via: "history" };
        }
      }
      for (const g of generated) {
        for (const m of history.generated(g.edge)) {
          const i = index.find(m);
          if (i >= 0 && !names[i]) names[i] = { ...g.name, via: "history" };
        }
      }
    }
    // geometry for whatever history did not name
    const pending = names.map((n, i) => (n ? -1 : i)).filter((i) => i >= 0);
    if (pending.length) {
      const srcInfo = sources.map((s) => ({
        s,
        info: this.cad.faceInfo(s.face),
      }));
      for (const i of pending) {
        const info = this.cad.faceInfo(index.faces[i]);
        const hit = srcInfo.find(({ s, info: si }) => {
          if (si.surface !== info.surface) return false;
          if (
            info.surface === "PLANE" &&
            Math.abs(dot(si.normal, info.normal)) < 0.9999
          )
            return false;
          return this.cad.distanceToPoint(s.face, info.point) < SAME_POINT;
        });
        if (hit) {
          names[i] = { ...hit.s.name, via: "geometry" };
          continue;
        }
        // not on any input face: a face this operation made from one of its edges (chamfer, fillet)
        if (generated.length) {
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
    this.shape = shape;
    this.faces = index.faces.map((face, i) => ({ face, name: names[i] }));
  }

  private record(
    kind: OpRecord["kind"],
    op: string,
    t: number,
    faces = this.faces.length,
  ): void {
    this.log.push({
      op,
      kind,
      ms: performance.now() - t,
      faces,
      unnamed: this.unnamedCount,
      byHistory: this.faces.filter((f) => f.name?.via === "history").length,
      byGeometry: this.faces.filter((f) => f.name?.via === "geometry").length,
    });
  }
}

/** Extrude an outline and name its faces from the library's prism history. */
function prismNamed(
  cad: Cad,
  id: string,
  outline: Outline,
  frame: Frame,
  depth: number,
  sideRole: string,
  startRole: string,
  endRole: string,
): { solid: ShapeRef; faces: NamedFace[] } {
  const p = cad.prism(outline, frame, depth);
  const index = new FaceIndex(cad, cad.faces(p.solid));
  const names: (FaceName | null)[] = index.faces.map(() => null);
  const segOf = segmentMatcher(outline, frame);
  p.profileEdges.forEach((e, k) => {
    const n = segOf(cad.edgeInfo(e)) ?? k;
    for (const f of p.history.generated(e)) {
      const i = index.find(f);
      if (i >= 0)
        names[i] = { op: id, role: `${sideRole}.${n}`, via: "history" };
    }
  });
  const fi = index.find(p.first);
  const li = index.find(p.last);
  if (fi >= 0) names[fi] = { op: id, role: startRole, via: "history" };
  if (li >= 0) names[li] = { op: id, role: endRole, via: "history" };
  return {
    solid: p.solid,
    faces: index.faces.map((face, i) => ({ face, name: names[i] })),
  };
}

/** Map a profile edge to the drawn segment with the same two end points (none for circles and insets). */
function segmentMatcher(
  outline: Outline,
  frame: Frame,
): (e: { start: Vec3; end: Vec3 }) => number | null {
  if ("circle" in outline || outline.inset) return () => null;
  const x = frame.xDir;
  const n = frame.normal;
  const y: Vec3 = [
    n[1] * x[2] - n[2] * x[1],
    n[2] * x[0] - n[0] * x[2],
    n[0] * x[1] - n[1] * x[0],
  ];
  const to3 = (p: [number, number]): Vec3 =>
    [0, 1, 2].map((k) => frame.origin[k] + x[k] * p[0] + y[k] * p[1]) as Vec3;
  const pts = [outline.start, ...outline.segments.map((s) => s.to)].map(to3);
  return (e) => {
    for (let s = 0; s < outline.segments.length; s++) {
      const a = pts[s];
      const b = pts[s + 1];
      if (
        (dist(a, e.start) < SAME_POINT && dist(b, e.end) < SAME_POINT) ||
        (dist(a, e.end) < SAME_POINT && dist(b, e.start) < SAME_POINT)
      )
        return s;
    }
    return null;
  };
}
