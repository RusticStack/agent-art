// Named regions and landmarks on a frozen mesh. A region is a set of vertex ids, stated by box,
// sphere, plane side, growth over the surface from a point or landmark, or a face group of the
// source body; a landmark is a point on a face (barycentric), so both follow the mesh when it
// moves. A name with "left" or "right" in it also states its mirror partner by default.
import type { Vec3 } from "../../kernel/mesh/types.ts";
import {
  at3,
  closestOnSurface,
  fail,
  findLandmark,
  type FixedMesh,
  hasSide,
  m,
  mirrorCounts,
  mirrorPairs,
  pointOnFace,
  pt,
  regionVertices,
  surfaceDistance,
  swapSide,
  vcount,
} from "./mesh.ts";

export interface RegionStatement {
  region: string;
  /** Inside an axis-aligned box, metres. */
  box?: { min: Vec3; max: Vec3 };
  /** Inside a sphere. */
  sphere?: { centre: Vec3; radius: number };
  /** On the side of the plane the normal points to. */
  plane?: { point: Vec3; normal: Vec3 };
  /** Within `distance` metres over the surface of a landmark or a point. */
  grow?: { from: string | Vec3; distance: number };
  /** A face group of the source body (full name or the role after its op), or another region. */
  group?: string;
  /** Keep only vertices also in this region. */
  within?: string;
  /** Leave out vertices in this region. */
  minus?: string;
  /** Also state the mirrored region (default: true when the name says left or right). */
  symmetric?: boolean;
}

export interface LandmarkStatement {
  landmark: string;
  /** The closest surface point to this position. */
  at?: Vec3;
  /** Exactly on this vertex id. */
  vertex?: number;
  /** Also state the mirrored landmark (default: true when the name says left or right). */
  symmetric?: boolean;
}

export interface MirrorStatement {
  /** Recompute mirror pairs with this tolerance, metres. */
  mirror: { tolerance: number };
}

const ROLE = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/;

function checkName(kind: string, name: string) {
  if (!ROLE.test(name))
    throw fail(
      `fixed.${kind}`,
      `"${name}" is not a usable ${kind} name`,
      "fixed",
      "use letters, digits, _ . - (for example left_cheek)",
    );
}

/** Applies a region statement; returns reply lines. Changes `f` in place (callers pass a copy). */
export function stateRegion(f: FixedMesh, s: RegionStatement): string[] {
  checkName("region", s.region);
  const V = vcount(f);
  const P = f.positions;
  const ways = ["box", "sphere", "plane", "grow", "group"].filter(
    (k) => (s as unknown as Record<string, unknown>)[k] !== undefined,
  );
  if (ways.length !== 1)
    throw fail(
      "fixed.region",
      ways.length
        ? `region ${s.region} states ${ways.join(" and ")}; state exactly one`
        : `region ${s.region} states no way to select`,
      "fixed",
      '{ region: "nose", sphere: { centre: [0, 0.02, 0.1], radius: 0.025 } } or box | plane | grow | group',
    );
  let keep = new Uint8Array(V);
  if (s.box) {
    const { min, max } = s.box;
    for (let v = 0; v < V; v++) {
      const p = pt(P, v);
      keep[v] =
        p[0] >= min[0] &&
        p[0] <= max[0] &&
        p[1] >= min[1] &&
        p[1] <= max[1] &&
        p[2] >= min[2] &&
        p[2] <= max[2]
          ? 1
          : 0;
    }
  } else if (s.sphere) {
    const { centre: c, radius } = s.sphere;
    for (let v = 0; v < V; v++)
      keep[v] =
        Math.hypot(P[v * 3] - c[0], P[v * 3 + 1] - c[1], P[v * 3 + 2] - c[2]) <=
        radius
          ? 1
          : 0;
  } else if (s.plane) {
    const { point: o, normal: n } = s.plane;
    for (let v = 0; v < V; v++)
      keep[v] =
        (P[v * 3] - o[0]) * n[0] +
          (P[v * 3 + 1] - o[1]) * n[1] +
          (P[v * 3 + 2] - o[2]) * n[2] >=
        0
          ? 1
          : 0;
  } else if (s.grow) {
    const D = surfaceDistance(f, seedsOf(f, s.grow.from), {
      limit: s.grow.distance,
    });
    for (let v = 0; v < V; v++) keep[v] = D[v] <= s.grow.distance ? 1 : 0;
  } else if (s.group) {
    for (const v of regionVertices(f, s.group)) keep[v] = 1;
  }
  if (s.within) {
    const w = new Uint8Array(V);
    for (const v of regionVertices(f, s.within)) w[v] = 1;
    for (let v = 0; v < V; v++) keep[v] &= w[v];
  }
  if (s.minus) for (const v of regionVertices(f, s.minus)) keep[v] = 0;
  const ids: number[] = [];
  for (let v = 0; v < V; v++) if (keep[v]) ids.push(v);
  if (!ids.length)
    throw fail(
      "fixed.region",
      `region ${s.region} selects no vertex`,
      `fixed, ${JSON.stringify(s).slice(0, 160)}`,
      "check the place in metres against the mesh's box (the freeze reply), or grow further",
    );
  setRegion(f, s.region, Uint32Array.from(ids), s);
  const out = [`region ${s.region}: ${ids.length} vertices (${ways[0]}).`];
  if (s.symmetric ?? hasSide(s.region)) {
    const name = swapSide(s.region);
    if (name === s.region)
      throw fail(
        "fixed.region",
        `symmetric region ${s.region} has no left or right in its name`,
        "fixed",
        "name it left_... or right_..., or give symmetric: false",
      );
    let lost = 0;
    const mir: number[] = [];
    for (const v of ids) {
      const u = f.mirror[v];
      if (u < 0) lost++;
      else mir.push(u);
    }
    mir.sort((a, b) => a - b);
    setRegion(f, name, Uint32Array.from(mir), { mirrorOf: s.region });
    out.push(
      `region ${name}: ${mir.length} vertices (mirror of ${s.region}${lost ? `; ${lost} vertices have no partner and are left out` : ""}).`,
    );
  }
  return out;
}

function setRegion(
  f: FixedMesh,
  name: string,
  vertices: Uint32Array,
  how: object,
) {
  const i = f.regions.findIndex((r) => r.name === name);
  const r = { name, vertices, how };
  if (i >= 0) f.regions[i] = r;
  else f.regions.push(r);
}

/** Seeds of a surface distance from a landmark name or a point (snapped to the surface). */
export function seedsOf(f: FixedMesh, from: string | Vec3) {
  const l =
    typeof from === "string"
      ? findLandmark(f, from)
      : (() => {
          const c = closestOnSurface(f.positions, f.triangles, from);
          return { face: c.face, bary: c.bary };
        })();
  const p = pointOnFace(f, l);
  return [0, 1, 2].map((k) => {
    const v = f.triangles[l.face * 3 + k];
    return {
      vertex: v,
      d: Math.hypot(
        f.positions[v * 3] - p[0],
        f.positions[v * 3 + 1] - p[1],
        f.positions[v * 3 + 2] - p[2],
      ),
    };
  });
}

/** Applies a landmark statement; returns reply lines. */
export function stateLandmark(f: FixedMesh, s: LandmarkStatement): string[] {
  checkName("landmark", s.landmark);
  let face: number;
  let bary: [number, number, number];
  let off = 0;
  if (s.vertex !== undefined) {
    if (!(s.vertex >= 0 && s.vertex < vcount(f)))
      throw fail(
        "fixed.landmark",
        `vertex ${s.vertex} is not a vertex id (0 to ${vcount(f) - 1})`,
        "fixed",
        "give at: [x, y, z] instead",
      );
    face = -1;
    bary = [1, 0, 0];
    for (let t = 0; t < f.triangles.length / 3 && face < 0; t++)
      for (let k = 0; k < 3; k++)
        if (f.triangles[t * 3 + k] === s.vertex) {
          face = t;
          bary = [0, 0, 0];
          bary[k] = 1;
          break;
        }
  } else if (s.at) {
    const c = closestOnSurface(f.positions, f.triangles, s.at);
    face = c.face;
    bary = c.bary;
    off = c.d;
  } else
    throw fail(
      "fixed.landmark",
      `landmark ${s.landmark} states no place`,
      "fixed",
      '{ landmark: "nose_tip", at: [0, 0.02, 0.11] } or { landmark, vertex: <id> }',
    );
  setLandmark(f, s.landmark, face, bary, s);
  const p = pointOnFace(f, { face, bary });
  const out = [
    `landmark ${s.landmark} at ${at3(p)}${off > 1e-4 ? ` (${m(off)} from the stated point, on the surface)` : ""}.`,
  ];
  if (s.symmetric ?? hasSide(s.landmark)) {
    const name = swapSide(s.landmark);
    const q: Vec3 = [-p[0], p[1], p[2]];
    const c = mirroredOnFace(f, face, bary) ?? {
      ...closestOnSurface(f.positions, f.triangles, q),
    };
    setLandmark(f, name, c.face, c.bary, { mirrorOf: s.landmark });
    out.push(
      `landmark ${name} at ${at3(c.at)} (mirror of ${s.landmark}${c.d > 1e-4 ? `, ${m(c.d)} off the exact mirror: the mesh is not symmetric there` : ""}).`,
    );
  }
  return out;
}

/**
 * The mirror of a point on a face by the mirror pairs: the face whose corners are the partners
 * of this face's corners, with the weights carried over (exact, and it stays the mirror when
 * the mesh moves symmetrically). When the partner corners are not one face (the other diagonal
 * of a quad), the point on the nearest face to the mirrored corner weights.
 */
function mirroredOnFace(
  f: FixedMesh,
  face: number,
  bary: [number, number, number],
): {
  face: number;
  bary: [number, number, number];
  at: Vec3;
  d: number;
} | null {
  const T = f.triangles;
  const part = [0, 1, 2].map((k) => f.mirror[T[face * 3 + k]]);
  if (part.some((u) => u < 0)) return null;
  for (let t = 0; t < T.length / 3; t++) {
    const idx = part.map((u) => [0, 1, 2].find((k) => T[t * 3 + k] === u));
    if (idx.some((k) => k === undefined)) continue;
    const b: [number, number, number] = [0, 0, 0];
    idx.forEach((k, j) => (b[k as number] = bary[j]));
    const at = pointOnFace(f, { face: t, bary: b });
    return { face: t, bary: b, at, d: 0 };
  }
  const q: Vec3 = [0, 0, 0];
  part.forEach((u, j) => {
    q[0] += f.positions[u * 3] * bary[j];
    q[1] += f.positions[u * 3 + 1] * bary[j];
    q[2] += f.positions[u * 3 + 2] * bary[j];
  });
  const c = closestOnSurface(f.positions, f.triangles, q);
  return { face: c.face, bary: c.bary, at: c.at, d: c.d };
}

function setLandmark(
  f: FixedMesh,
  name: string,
  face: number,
  bary: [number, number, number],
  how: object,
) {
  const i = f.landmarks.findIndex((r) => r.name === name);
  const l = { name, face, bary, how };
  if (i >= 0) f.landmarks[i] = l;
  else f.landmarks.push(l);
}

export function stateMirror(f: FixedMesh, s: MirrorStatement): string[] {
  f.mirror = mirrorPairs(f.positions, s.mirror.tolerance);
  const c = mirrorCounts(f.mirror);
  return [
    `mirror across X = 0: ${c.pairs} pairs, ${c.onPlane} on the plane, ${c.unpaired} without a partner (tolerance ${m(s.mirror.tolerance)}).`,
  ];
}
