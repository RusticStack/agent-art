// Plates: a thin body through any simple closed outline of 3 or more corners (convex or not, either
// winding), lifted points that are never exactly coplanar. The outline's plane is fitted by least
// squares and its residuals reported; the outline is flattened onto it, or keeps its own heights
// with `warp: true`. The body is a top and a bottom polygon (ear clipped, so a concave outline is
// never crossed) joined by a side band: closed and valid by construction.
//
// Edges: square (default), `edge: { taper: m }` (top and bottom faces inset by m, the rim thin:
// what makes a wing plate's leading and trailing edges read) or `edge: { chamfer: m }` (a 45 degree
// bevel of m on both faces). Thickness may differ at root and tip: `thickness: { root, tip }`, the
// root being the outline's side nearest the centre plane (X = 0), or `along` a stated direction.
//
// Regions `<op>:top`, `<op>:bottom`, `<op>:edge` and with a taper or chamfer `<op>:bevel.top`,
// `<op>:bevel.bottom`. Lines (hard edges): `<op>:chine.top`, `<op>:chine.bottom` (the face
// borders) and `<op>:chine.rim_top`, `<op>:chine.rim_bottom` when the edge is bevelled.
import { KernelError } from "../kernel/exact/errors.ts";
import { afterOp } from "../kernel/mesh/solid.ts";
import type { RegionMesh, Vec3 } from "../kernel/mesh/types.ts";
import { earClip } from "./cap.ts";
import {
  add,
  at3,
  cross,
  dot,
  len,
  metres,
  mul,
  norm,
  signedVolume,
  sub,
} from "./geom.ts";
import type { V2 } from "./geom.ts";
import type { NamedLine, SoftBody } from "./types.ts";
import { buildPlateSides } from "./plate-edges.ts";

export type PlateEdge =
  { taper: number; thickness?: number } | { chamfer: number };

/** One side of the outline with its own edge: `side` is its number (1 from the first corner) or its name. */
export type PlateSideEdge = { side: number | string } & (
  { taper: number; thickness?: number } | { chamfer: number } | { square: true }
);

export interface PlateSpec {
  /** A closed outline, metres: 3 or more corners, any winding, convex or not (the plate's mid surface unless `face`). */
  outline: Vec3[];
  /** Full thickness, metres; or a thickness at the root and at the tip. */
  thickness: number | { root: number; tip: number; along?: Vec3 };
  /**
   * Edge shape: square (default), `{ taper: m }` or `{ chamfer: m }` on every side; or a list per
   * side `[{ side: 1 | "leading", taper: m }, ...]` (sides not listed stay square, plate-edges.ts).
   */
  edge?: PlateEdge | PlateSideEdge[];
  /** Older form of `edge: { taper }`. */
  taper?: number;
  /** Which face the outline lies on: "mid" (default), "top" or "bottom" (along the normal that points up). */
  face?: "mid" | "top" | "bottom";
  /** true: keep the outline's own heights off the fitted plane (a gently warped plate). */
  warp?: boolean;
  detail?: number;
  /**
   * Degrees: the plate turns up (down when negative) about its root, the line along z through the
   * corner nearest the craft's middle plane (x 0): a wing's dihedral or a fin's anhedral.
   */
  dihedral?: number;
}

/** The outline turned about its root by `dihedral` degrees (see PlateSpec). */
export function withDihedral(p: PlateSpec): PlateSpec {
  const d = p.dihedral;
  if (!d) return p;
  const root = p.outline.reduce((a, q) =>
    Math.abs(q[0]) < Math.abs(a[0]) ? q : a,
  );
  const a = (d * Math.PI) / 180;
  const out = p.outline.map((q): Vec3 => {
    const dx = q[0] - root[0];
    const s = Math.sign(dx);
    const r = Math.abs(dx);
    return [root[0] + s * r * Math.cos(a), q[1] + r * Math.sin(a), q[2]];
  });
  return { ...p, outline: out, dihedral: undefined };
}

export const fail = (cause: string, place: string, retry: string) =>
  new KernelError("skin.plate", cause, place, retry);

/** Eigenvector of the smallest eigenvalue of a symmetric 3x3 matrix (Jacobi rotations). */
function smallestAxis(m: number[][]): Vec3 {
  const a = m.map((r) => r.slice());
  const v = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  for (let sweep = 0; sweep < 50; sweep++) {
    let off = 0;
    for (let p = 0; p < 3; p++)
      for (let q = p + 1; q < 3; q++) off += a[p][q] * a[p][q];
    if (off < 1e-30) break;
    for (let p = 0; p < 3; p++)
      for (let q = p + 1; q < 3; q++) {
        if (Math.abs(a[p][q]) < 1e-300) continue;
        const th = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < 3; k++) {
          const akp = a[k][p];
          const akq = a[k][q];
          a[k][p] = c * akp - s * akq;
          a[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < 3; k++) {
          const apk = a[p][k];
          const aqk = a[q][k];
          a[p][k] = c * apk - s * aqk;
          a[q][k] = s * apk + c * aqk;
        }
        for (let k = 0; k < 3; k++) {
          const vkp = v[k][p];
          const vkq = v[k][q];
          v[k][p] = c * vkp - s * vkq;
          v[k][q] = s * vkp + c * vkq;
        }
      }
  }
  let best = 0;
  for (let i = 1; i < 3; i++) if (a[i][i] < a[best][best]) best = i;
  return norm([v[0][best], v[1][best], v[2][best]]);
}

/** The least-squares plane of points: centre, unit normal (pointing up, else +X), residuals. */
export function fitPlane(pts: Vec3[]): {
  centre: Vec3;
  normal: Vec3;
  rms: number;
  max: number;
  worst: number;
} {
  const n = pts.length;
  const c: Vec3 = [0, 1, 2].map(
    (k) => pts.reduce((s, p) => s + p[k], 0) / n,
  ) as Vec3;
  const m = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (const p of pts) {
    const d = sub(p, c);
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 3; j++) m[i][j] += d[i] * d[j];
  }
  let N = smallestAxis(m);
  if (N[1] < -1e-9 || (Math.abs(N[1]) <= 1e-9 && N[0] < 0)) N = mul(N, -1);
  let sq = 0;
  let max = 0;
  let worst = 0;
  pts.forEach((p, i) => {
    const d = Math.abs(dot(sub(p, c), N));
    sq += d * d;
    if (d > max) {
      max = d;
      worst = i;
    }
  });
  return { centre: c, normal: N, rms: Math.sqrt(sq / n), max, worst };
}

const cross2 = (o: V2, a: V2, b: V2) =>
  (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

/** Proper or touching crossing of segments ab and cd. */
function segmentsCross(a: V2, b: V2, c: V2, d: V2): boolean {
  const d1 = cross2(c, d, a);
  const d2 = cross2(c, d, b);
  const d3 = cross2(a, b, c);
  const d4 = cross2(a, b, d);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** The first pair of non-neighbouring edges that cross, or null for a simple polygon. */
export function selfCrossing(ring: V2[]): [number, number] | null {
  const n = ring.length;
  for (let i = 0; i < n; i++)
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segmentsCross(ring[i], ring[(i + 1) % n], ring[j], ring[(j + 1) % n]))
        return [i, j];
    }
  return null;
}

/**
 * Each corner moved inward by `d` (miter of its two edges, held to under half its shorter edge);
 * the ring runs counter-clockwise.
 */
function insetRing(ring: V2[], d: number[]): V2[] {
  const n = ring.length;
  return ring.map((p, i) => {
    const a = ring[(i - 1 + n) % n];
    const b = ring[(i + 1) % n];
    const e1: V2 = [p[0] - a[0], p[1] - a[1]];
    const e2: V2 = [b[0] - p[0], b[1] - p[1]];
    const l1 = Math.hypot(e1[0], e1[1]) || 1;
    const l2 = Math.hypot(e2[0], e2[1]) || 1;
    // inward normals of a counter-clockwise ring are the edges turned left
    const n1: V2 = [-e1[1] / l1, e1[0] / l1];
    const n2: V2 = [-e2[1] / l2, e2[0] / l2];
    const bis: V2 = [n1[0] + n2[0], n1[1] + n2[1]];
    const bl = Math.hypot(bis[0], bis[1]);
    if (bl < 1e-9) return [p[0] + n1[0] * d[i], p[1] + n1[1] * d[i]] as V2;
    const cosHalf = (bis[0] * n1[0] + bis[1] * n1[1]) / bl;
    const reach = Math.min(
      d[i] / Math.max(cosHalf, 0.2),
      0.45 * Math.min(l1, l2),
    );
    return [p[0] + (bis[0] / bl) * reach, p[1] + (bis[1] / bl) * reach] as V2;
  });
}

/** Thickness at a point of the outline, and the reply's words for it. */
export function thicknessRule(
  t: PlateSpec["thickness"],
  pts: Vec3[],
  N: Vec3,
  op: string,
): { at: (i: number) => number; words: string; least: number } {
  if (typeof t === "number") {
    if (!(t > 0))
      throw fail("a plate needs a thickness above 0 m", op, "thickness: 0.2");
    return { at: () => t, words: `thickness ${metres(t)}`, least: t };
  }
  if (!t || !(t.root > 0) || !(t.tip > 0))
    throw fail(
      "a plate's root and tip thickness must both be above 0 m",
      op,
      "thickness: { root: 0.3, tip: 0.1 }",
    );
  // the span direction: stated, else away from the centre plane in the plate's plane, else up
  let dir: Vec3;
  let how: string;
  if (t.along) {
    dir = norm(sub(t.along, mul(N, dot(t.along, N))));
    how = "along the stated direction";
  } else {
    const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
    const x: Vec3 = [cx < 0 ? -1 : 1, 0, 0];
    const inPlane = sub(x, mul(N, dot(x, N)));
    if (len(inPlane) > 0.3) {
      dir = norm(inPlane);
      how = "root nearest the centre plane, tip farthest";
    } else {
      const y: Vec3 = [0, 1, 0];
      dir = norm(sub(y, mul(N, dot(y, N))));
      how = "root lowest, tip highest (the plate stands on the centre plane)";
    }
  }
  const s = pts.map((p) => dot(p, dir));
  const lo = Math.min(...s);
  const hi = Math.max(...s);
  const span = hi - lo || 1;
  return {
    at: (i) => t.root + ((t.tip - t.root) * (s[i] - lo)) / span,
    words: `thickness ${metres(t.root)} at the root to ${metres(t.tip)} at the tip (${how})`,
    least: Math.min(t.root, t.tip),
  };
}

/** The outline of a plate in its fitted plane: counter-clockwise ring, heights, stated corner of each ring corner. */
export function plateFrame(op: string, p: PlateSpec) {
  const O0 = p.outline;
  if (!Array.isArray(O0) || O0.length < 3)
    throw fail(
      `a plate needs a closed outline of at least 3 corners, got ${O0?.length ?? 0}`,
      op,
      "outline: [[x,y,z], [x,y,z], [x,y,z], ...]",
    );
  // drop repeated corners (the closing point too)
  const O: Vec3[] = [];
  for (const q of O0) {
    const last = O[O.length - 1];
    if (!last || Math.hypot(...sub(q, last)) > 1e-6) O.push(q);
  }
  if (O.length > 2 && Math.hypot(...sub(O[0], O[O.length - 1])) <= 1e-6)
    O.pop();
  const plane = fitPlane(O);
  const N = plane.normal;
  const any: Vec3 = Math.abs(N[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const e1 = norm(sub(any, mul(N, dot(any, N))));
  const e2 = cross(N, e1);
  let ring: V2[] = O.map((q) => {
    const d = sub(q, plane.centre);
    return [dot(d, e1), dot(d, e2)] as V2;
  });
  let height = O.map((q) => (p.warp ? dot(sub(q, plane.centre), N) : 0));
  // drop corners on a straight run (they make zero-area triangles)
  let size = 0;
  for (const a of ring)
    for (const b of ring)
      size = Math.max(size, Math.hypot(a[0] - b[0], a[1] - b[1]));
  const keep = ring.map((q, i) => {
    const a = ring[(i - 1 + ring.length) % ring.length];
    const b = ring[(i + 1) % ring.length];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return Math.abs(cross2(a, q, b)) / l > 1e-4 * size;
  });
  const dropped = keep.filter((k) => !k).length;
  let src = O.map((_, i) => i).filter((i) => keep[i]);
  if (src.length < 3)
    throw fail(
      "the outline has no area (its corners lie on one line)",
      op,
      "give a closed outline that encloses an area",
    );
  ring = src.map((i) => ring[i]);
  height = src.map((i) => height[i]);
  let area = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    area += a[0] * b[1] - b[0] * a[1];
  }
  const reversed = area < 0;
  if (area < 0) {
    ring.reverse();
    height.reverse();
    src = src.reverse();
  }
  const x = selfCrossing(ring);
  if (x)
    throw fail(
      `the outline crosses itself: its edge from corner ${src[x[0]] + 1} crosses the edge from corner ${src[x[1]] + 1} (seen along the plate's normal)`,
      `${op}, near ${at3(O[src[x[0]]])}`,
      "give the corners in order round the outline, without a figure of eight",
    );
  const n = ring.length;
  const mids: Vec3[] = ring.map((q, i) =>
    add(
      plane.centre,
      add(add(mul(e1, q[0]), mul(e2, q[1])), mul(N, height[i])),
    ),
  );
  return { O, plane, N, e1, e2, ring, height, src, dropped, n, mids, reversed };
}

/** A plate body through a closed outline (see the file head). */
export function buildPlate(op: string, spec: PlateSpec): SoftBody {
  const p = withDihedral(spec);
  if (Array.isArray(p.edge)) return buildPlateSides(op, p);
  const { O, plane, N, e1, e2, ring, height, src, dropped, n, mids } =
    plateFrame(op, p);
  void O;
  void src;
  const th = thicknessRule(p.thickness, mids, N, op);
  const h = ring.map((_, i) => th.at(i));
  // edge: inset of the faces and the rim's half height per corner
  const edge: PlateEdge | undefined =
    (p.edge as PlateEdge | undefined) ??
    (p.taper && p.taper > 0 ? { taper: p.taper } : undefined);
  let inset = 0;
  let rim = (i: number) => h[i] / 2;
  let edgeWords = "square edges";
  if (edge && "taper" in edge && edge.taper > 0) {
    inset = edge.taper;
    const et = edge.thickness;
    rim = (i) => Math.min(h[i], et ?? 0.2 * h[i]) / 2;
    edgeWords = `edges tapered over ${metres(inset)} to a rim ${et !== undefined ? metres(et) : "a fifth of the thickness"}`;
  } else if (edge && "chamfer" in edge && edge.chamfer > 0) {
    inset = edge.chamfer;
    rim = (i) => Math.max(h[i] / 2 - edge.chamfer, 0.05 * h[i]);
    edgeWords = `edges chamfered ${metres(inset)}`;
  } else if (edge && !("taper" in edge) && !("chamfer" in edge))
    throw fail(
      "edge must be { taper: m } or { chamfer: m }",
      op,
      "edge: { taper: 0.3 }",
    );
  let inner = ring;
  let insetNote = "";
  if (inset > 0) {
    let d = inset;
    for (let tries = 0; tries < 8; tries++) {
      inner = insetRing(
        ring,
        ring.map(() => d),
      );
      let a2 = 0;
      for (let i = 0; i < n; i++) {
        const a = inner[i];
        const b = inner[(i + 1) % n];
        a2 += a[0] * b[1] - b[0] * a[1];
      }
      if (a2 > 0 && !selfCrossing(inner)) break;
      d /= 2;
      inner = ring;
    }
    if (d < inset)
      insetNote = ` (the inset was cut to ${metres(d)}: a larger one folds the faces at narrow corners)`;
    if (inner === ring) {
      inset = 0;
      rim = (i) => h[i] / 2;
      insetNote = " (no inset fits: square edges kept)";
    }
  }
  const shift = p.face === "top" ? -1 : p.face === "bottom" ? 1 : 0;
  const pos: number[] = [];
  const at = (q: V2, i: number, off: number): number => {
    const w = add(
      plane.centre,
      add(
        add(mul(e1, q[0]), mul(e2, q[1])),
        mul(N, height[i] + off + (shift * h[i]) / 2),
      ),
    );
    pos.push(w[0], w[1], w[2]);
    return pos.length / 3 - 1;
  };
  const bev = inset > 0;
  // Faces are domed by at most 0.1 mm at their middle: exactly coplanar triangles that do not touch
  // are misjudged as crossing by the mesh check (a kernel fault, reported), a dome keeps every
  // triangle of a face in its own plane.
  const ic: V2 = [
    inner.reduce((s, q) => s + q[0], 0) / n,
    inner.reduce((s, q) => s + q[1], 0) / n,
  ];
  const R = Math.max(
    ...inner.map((q) => Math.hypot(q[0] - ic[0], q[1] - ic[1])),
  );
  const dome = Math.min(1e-4, 0.01 * th.least);
  const domeAt = (i: number) =>
    dome *
    (1 - (Math.hypot(inner[i][0] - ic[0], inner[i][1] - ic[1]) / R) ** 2);
  const topF = ring.map((_, i) => at(inner[i], i, h[i] / 2 + domeAt(i)));
  const botF = ring.map((_, i) => at(inner[i], i, -h[i] / 2 - domeAt(i)));
  const rimT = bev ? ring.map((q, i) => at(q, i, rim(i))) : topF;
  const rimB = bev ? ring.map((q, i) => at(q, i, -rim(i))) : botF;
  const tris: number[] = [];
  const reg: string[] = [];
  const hard: number[] = [];
  const T = (a: number, b: number, c: number, r: string) => {
    tris.push(a, b, c);
    reg.push(r);
  };
  // faces: the ring runs counter-clockwise about N, so the top keeps that winding
  for (const [a, b, c] of earClip(inner)) {
    T(topF[a], topF[b], topF[c], `${op}:top`);
    T(botF[a], botF[c], botF[b], `${op}:bottom`);
  }
  const band = (up: number[], down: number[], r: string) => {
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      T(up[i], down[i], down[j], r);
      T(up[i], down[j], up[j], r);
    }
  };
  if (bev) {
    band(topF, rimT, `${op}:bevel.top`);
    band(rimT, rimB, `${op}:edge`);
    band(rimB, botF, `${op}:bevel.bottom`);
  } else band(topF, botF, `${op}:edge`);
  const rings = bev ? [topF, rimT, rimB, botF] : [topF, botF];
  for (const r of rings)
    for (let i = 0; i < n; i++) hard.push(r[i], r[(i + 1) % n]);
  // corners of the outline are chines across the band
  for (let i = 0; i < n; i++)
    for (let k = 0; k + 1 < rings.length; k++)
      hard.push(rings[k][i], rings[k + 1][i]);
  const names = [...new Set(reg)];
  const idx = new Map(names.map((nm, i) => [nm, i]));
  const mesh: RegionMesh = {
    positions: Float64Array.from(pos),
    triangles: Uint32Array.from(tris),
    region: Uint32Array.from(reg.map((r) => idx.get(r) as number)),
    regions: names.map((name) => ({ name, op })),
    hardEdges: Uint32Array.from(
      hard.flatMap((v, i) =>
        i % 2 ? [] : [Math.min(v, hard[i + 1]), Math.max(v, hard[i + 1])],
      ),
    ),
  };
  if (signedVolume(mesh.positions, mesh.triangles) < 0)
    for (let t = 0; t < mesh.triangles.length; t += 3) {
      const s = mesh.triangles[t + 1];
      mesh.triangles[t + 1] = mesh.triangles[t + 2];
      mesh.triangles[t + 2] = s;
    }
  afterOp(mesh);
  if (!mesh.check?.ok) {
    const f = mesh.check?.faults[0];
    throw fail(
      `the plate is not a valid closed solid: ${mesh.check?.message}`,
      f ? `${op}, region ${f.region} at ${at3(f.at)}` : op,
      "give a thicker plate, a smaller warp, or fewer corners close together",
    );
  }
  const P = (v: number): Vec3 => [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
  const loop = (r: number[]) => [...r, r[0]].map(P);
  const lines: NamedLine[] = [
    { name: `${op}:chine.top`, kind: "chine", points: loop(topF) },
    { name: `${op}:chine.bottom`, kind: "chine", points: loop(botF) },
    ...(bev
      ? ([
          { name: `${op}:chine.rim_top`, kind: "chine", points: loop(rimT) },
          { name: `${op}:chine.rim_bottom`, kind: "chine", points: loop(rimB) },
        ] as NamedLine[])
      : []),
  ];
  const vol = signedVolume(mesh.positions, mesh.triangles);
  const report = [
    `plate ${op}: closed and valid, ${n} corners${dropped ? ` (${dropped} on a straight run dropped)` : ""}, ${th.words}, ${edgeWords}${insetNote}, volume ${+vol.toFixed(4)} m3, ${mesh.triangles.length / 3} triangles.`,
    `fitted plane: normal (${N.map((v) => v.toFixed(3)).join(", ")}), residual rms ${metres(plane.rms)}, largest ${metres(plane.max)} at corner ${plane.worst + 1}; ${p.warp ? "the outline's own heights kept (warp: true)" : "the outline flattened onto it (warp: true keeps its heights)"}.`,
    `regions: ${names.map((nm) => nm.slice(op.length + 1)).join(", ")}.`,
  ];
  return {
    mesh,
    lines,
    landmarks: [],
    report,
    structure: { kind: "plate", op, spec: p },
  };
}
