// What relations measure on a parent: faces (plane, frame, extent), edges between two faces
// (a polyline with length and direction), name lookup with nearest names, and distance from
// points to regions. Built from a region mesh, so it works on exact parts (one region per
// named face) and on skins alike.

import type { Cad } from "../backends/cad.ts";
import type { Part } from "../kernel/exact/part.ts";
import type { RegionMesh } from "../kernel/mesh/types.ts";
import type { FaceFrame, Vec3 } from "./frame.ts";
import {
  add,
  cross,
  dot,
  faceFrame,
  fmtP,
  length,
  scale,
  sub,
  unit,
} from "./frame.ts";
import { PlaceError } from "./errors.ts";

export interface FaceInfo {
  name: string;
  /** Outward unit normal (area weighted). */
  normal: Vec3;
  /** True when every triangle is within 1 degree of the normal. */
  planar: boolean;
  area: number;
  /** Frame by the face frame rule; origin at the centre of the face's extent, on its plane. */
  frame: FaceFrame;
  /** Extent in the frame: [min, max] across and up, metres from the origin. */
  across: [number, number];
  up: [number, number];
  /** Width (across) and height (up), metres. */
  width: number;
  height: number;
  /** Vertex indices of the face. */
  vertices: number[];
}

export interface EdgeInfo {
  name: string;
  faces: [string, string];
  /** Ordered points along the edge, metres. */
  points: Vec3[];
  length: number;
  /** Unit direction from first to last point. */
  direction: Vec3;
  /** Point and unit tangent at a distance along the edge (clamped). */
  at(distance: number): { point: Vec3; tangent: Vec3 };
}

/**
 * Region mesh of an exact part, one region per named face, at one chord tolerance (m) and angle
 * (rad). For a document's mesh with rules per body use `meshDocument` (`mesh.ts`).
 */
export function partMesh(
  _cad: Cad,
  part: Part,
  tolerance = 0.0002,
  angle = 0.3,
): RegionMesh {
  const names = part.names();
  const c = part.mesh(tolerance, angle);
  const index = new Map<string, number>();
  const regions: { name: string; op: string }[] = [];
  const faceRegion = names.map((n) => {
    if (!index.has(n)) {
      index.set(n, regions.length);
      regions.push({ name: n, op: n.split(":")[0]! });
    }
    return index.get(n)!;
  });
  const T = c.faceOfTriangle.length;
  const region = new Uint32Array(T);
  for (let t = 0; t < T; t++)
    region[t] = faceRegion[Math.max(0, c.faceOfTriangle[t]!)]!;
  return {
    positions: c.positions,
    triangles: c.triangles,
    region,
    regions,
    hardEdges: new Uint32Array(0),
  };
}

/** Edit distance, for nearest names. */
function editDistance(a: string, b: string): number {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]!;
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const t = d[j]!;
      d[j] = Math.min(
        d[j]! + 1,
        d[j - 1]! + 1,
        prev + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      prev = t;
    }
  }
  return d[b.length]!;
}

/** The `n` names closest to `name`. */
export function nearestNames(name: string, names: string[], n = 3): string[] {
  return [...new Set(names)]
    .map((x) => ({ x, d: editDistance(name, x) }))
    .sort((a, b) => a.d - b.d || a.x.localeCompare(b.x, "en"))
    .slice(0, n)
    .map((e) => e.x);
}

/** Faces, edges and distances of one parent mesh. */
export class Geometry {
  readonly mesh: RegionMesh;
  private weld: Uint32Array;
  private faceCache = new Map<string, FaceInfo>();
  private edgeCache = new Map<string, EdgeInfo>();
  private pairs: Map<string, [number, number][]> | null = null;

  constructor(mesh: RegionMesh) {
    this.mesh = mesh;
    // weld vertices by position (10 micrometre grid) so borders are shared
    const V = mesh.positions.length / 3;
    this.weld = new Uint32Array(V);
    const seen = new Map<string, number>();
    for (let v = 0; v < V; v++) {
      const k = [0, 1, 2]
        .map((i) => Math.round(mesh.positions[v * 3 + i]! * 1e5))
        .join(",");
      const w = seen.get(k);
      if (w === undefined) {
        seen.set(k, v);
        this.weld[v] = v;
      } else this.weld[v] = w;
    }
  }

  point(v: number): Vec3 {
    const p = this.mesh.positions;
    return [p[v * 3]!, p[v * 3 + 1]!, p[v * 3 + 2]!];
  }

  /** All region names. */
  faceNames(): string[] {
    return this.mesh.regions.map((r) => r.name);
  }

  /** All edge names (`faceA|faceB`, faces in name order). */
  edgeNames(): string[] {
    return [...this.edgePairs().keys()];
  }

  /** Resolves a face name: exact, or the base name when only one piece `#k` carries it. */
  private regionIndex(name: string): number[] {
    const regs = this.mesh.regions;
    const exact = regs.findIndex((r) => r.name === name);
    if (exact >= 0) return [exact];
    const pieces = regs
      .map((r, i) => (r.name.replace(/#\d+$/, "") === name ? i : -1))
      .filter((i) => i >= 0);
    return pieces.length === 1 ? pieces : [];
  }

  hasFace(name: string): boolean {
    return this.regionIndex(name).length > 0;
  }

  /** Faces whose name starts with `prefix` (for example `pocket:` for a cut's faces). */
  facesStarting(prefix: string): string[] {
    return this.faceNames().filter((n) => n.startsWith(prefix));
  }

  face(name: string, relation: string): FaceInfo {
    const cached = this.faceCache.get(name);
    if (cached) return cached;
    const idx = this.regionIndex(name);
    if (!idx.length)
      throw new PlaceError(
        "place.name",
        `${relation}: no face is named "${name}".`,
        `nearest faces: ${nearestNames(name, this.faceNames()).join(", ")}`,
        `use one of those names`,
      );
    const r = idx[0]!;
    const m = this.mesh;
    let nSum: Vec3 = [0, 0, 0];
    let area = 0;
    const tris: number[] = [];
    const verts = new Set<number>();
    for (let t = 0; t < m.region.length; t++) {
      if (m.region[t] !== r) continue;
      tris.push(t);
      const [a, b, c] = [0, 1, 2].map((k) => m.triangles[t * 3 + k]!);
      const pa = this.point(a!),
        pb = this.point(b!),
        pc = this.point(c!);
      const n = cross(sub(pb, pa), sub(pc, pa));
      nSum = add(nSum, n);
      area += length(n) / 2;
      verts.add(a!).add(b!).add(c!);
    }
    const normal = unit(nSum);
    let planar = true;
    for (const t of tris) {
      const [a, b, c] = [0, 1, 2].map((k) =>
        this.point(m.triangles[t * 3 + k]!),
      );
      const n = unit(cross(sub(b!, a!), sub(c!, a!)));
      if (dot(n, normal) < Math.cos(Math.PI / 180)) planar = false;
    }
    const f0 = faceFrame(normal);
    const vs = [...verts];
    const pts = vs.map((v) => this.point(v));
    const span = (axis: Vec3): [number, number] => {
      let lo = Infinity,
        hi = -Infinity;
      for (const p of pts) {
        const k = dot(p, axis);
        lo = Math.min(lo, k);
        hi = Math.max(hi, k);
      }
      return [lo, hi];
    };
    const sa = span(f0.across);
    const su = span(f0.up);
    const sn = span(f0.normal);
    const ca = (sa[0] + sa[1]) / 2;
    const cu = (su[0] + su[1]) / 2;
    const cn = planar ? (sn[0] + sn[1]) / 2 : sn[1];
    const origin = add(
      add(scale(f0.across, ca), scale(f0.up, cu)),
      scale(f0.normal, cn),
    );
    const info: FaceInfo = {
      name: m.regions[r]!.name,
      normal,
      planar,
      area,
      frame: faceFrame(normal, origin),
      across: [sa[0] - ca, sa[1] - ca],
      up: [su[0] - cu, su[1] - cu],
      width: sa[1] - sa[0],
      height: su[1] - su[0],
      vertices: vs,
    };
    this.faceCache.set(name, info);
    return info;
  }

  /** Points of a face (or of several faces). */
  facePoints(names: string[], relation: string): Vec3[] {
    return names.flatMap((n) =>
      this.face(n, relation).vertices.map((v) => this.point(v)),
    );
  }

  private edgePairs(): Map<string, [number, number][]> {
    if (this.pairs) return this.pairs;
    const m = this.mesh;
    const owner = new Map<string, number>();
    const pairs = new Map<string, [number, number][]>();
    for (let t = 0; t < m.region.length; t++) {
      for (let k = 0; k < 3; k++) {
        const a = this.weld[m.triangles[t * 3 + k]!]!;
        const b = this.weld[m.triangles[t * 3 + ((k + 1) % 3)]!]!;
        const key = a < b ? `${a},${b}` : `${b},${a}`;
        const o = owner.get(key);
        if (o === undefined) {
          owner.set(key, t);
          continue;
        }
        const ra = m.region[o]!,
          rb = m.region[t]!;
        if (ra === rb) continue;
        const na = m.regions[ra]!.name,
          nb = m.regions[rb]!.name;
        const name = na < nb ? `${na}|${nb}` : `${nb}|${na}`;
        if (!pairs.has(name)) pairs.set(name, []);
        pairs.get(name)!.push([Math.min(a, b), Math.max(a, b)]);
      }
    }
    this.pairs = pairs;
    return pairs;
  }

  /** An edge by name `faceA|faceB` (either order; base names of single pieces accepted). */
  edge(name: string, relation: string): EdgeInfo {
    const cached = this.edgeCache.get(name);
    if (cached) return cached;
    const parts = name.split("|");
    const all = this.edgePairs();
    const fail = () =>
      new PlaceError(
        "place.name",
        `${relation}: no edge is named "${name}".`,
        `nearest edges: ${nearestNames(name, [...all.keys()]).join(", ")}`,
        `name an edge as faceA|faceB with two faces that meet`,
      );
    if (parts.length !== 2) throw fail();
    const resolve = (n: string) => {
      const i = this.regionIndex(n);
      return i.length ? this.mesh.regions[i[0]!]!.name : n;
    };
    const [a, b] = parts.map(resolve) as [string, string];
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    const segs = all.get(key);
    if (!segs) throw fail();
    // chain the segments into the longest polyline
    const adj = new Map<number, number[]>();
    for (const [p, q] of segs) {
      if (!adj.has(p)) adj.set(p, []);
      if (!adj.has(q)) adj.set(q, []);
      adj.get(p)!.push(q);
      adj.get(q)!.push(p);
    }
    const used = new Set<string>();
    const chains: number[][] = [];
    const ends = [...adj.keys()].filter((v) => adj.get(v)!.length !== 2);
    for (const start of [...ends, ...adj.keys()]) {
      for (const next of adj.get(start)!) {
        const k0 = start < next ? `${start},${next}` : `${next},${start}`;
        if (used.has(k0)) continue;
        const chain = [start];
        let prev = start,
          cur = next;
        used.add(k0);
        for (;;) {
          chain.push(cur);
          const nb = adj
            .get(cur)!
            .find(
              (x) =>
                x !== prev &&
                !used.has(cur < x ? `${cur},${x}` : `${x},${cur}`),
            );
          if (nb === undefined || adj.get(cur)!.length !== 2) break;
          used.add(cur < nb ? `${cur},${nb}` : `${nb},${cur}`);
          prev = cur;
          cur = nb;
        }
        chains.push(chain);
      }
    }
    const lenOf = (c: number[]) => {
      let s = 0;
      for (let i = 1; i < c.length; i++)
        s += length(sub(this.point(c[i]!), this.point(c[i - 1]!)));
      return s;
    };
    chains.sort((x, y) => lenOf(y) - lenOf(x));
    let pts = chains[0]!.map((v) => this.point(v));
    // a stated order: the edge runs towards +X, else +Y, else +Z (ties within 1 micrometre)
    const d0 = sub(pts[pts.length - 1]!, pts[0]!);
    const key0 =
      Math.abs(d0[0]) > 1e-6 ? d0[0] : Math.abs(d0[1]) > 1e-6 ? d0[1] : d0[2];
    if (key0 < 0) pts = pts.reverse();
    const cum = [0];
    for (let i = 1; i < pts.length; i++)
      cum.push(cum[i - 1]! + length(sub(pts[i]!, pts[i - 1]!)));
    const total = cum[cum.length - 1]!;
    const info: EdgeInfo = {
      name: key,
      faces: [a, b],
      points: pts,
      length: total,
      direction: unit(sub(pts[pts.length - 1]!, pts[0]!)),
      at(s: number) {
        const x = Math.max(0, Math.min(total, s));
        let i = 1;
        while (i < cum.length - 1 && cum[i]! < x) i++;
        const seg = cum[i]! - cum[i - 1]! || 1;
        const t = (x - cum[i - 1]!) / seg;
        const p = add(pts[i - 1]!, scale(sub(pts[i]!, pts[i - 1]!), t));
        return { point: p, tangent: unit(sub(pts[i]!, pts[i - 1]!)) };
      },
    };
    this.edgeCache.set(name, info);
    return info;
  }

  /** Smallest distance from any of `points` to each region; regions farther than `limit` left out. */
  distances(points: Vec3[], limit: number): Map<string, number> {
    const m = this.mesh;
    const out = new Map<string, number>();
    for (let t = 0; t < m.region.length; t++) {
      const a = this.point(m.triangles[t * 3]!);
      const b = this.point(m.triangles[t * 3 + 1]!);
      const c = this.point(m.triangles[t * 3 + 2]!);
      const name = m.regions[m.region[t]!]!.name;
      let best = out.get(name) ?? Infinity;
      for (const p of points) {
        const d = pointTriangle(p, a, b, c);
        if (d < best) best = d;
      }
      if (best <= limit) out.set(name, best);
    }
    return out;
  }

  /** True when the point is inside the closed parent (ray parity along a skew direction). */
  inside(p: Vec3): boolean {
    const m = this.mesh;
    const dir: Vec3 = unit([0.5773, 0.5779, 0.5767]);
    let n = 0;
    for (let t = 0; t < m.region.length; t++) {
      const a = this.point(m.triangles[t * 3]!);
      const e1 = sub(this.point(m.triangles[t * 3 + 1]!), a);
      const e2 = sub(this.point(m.triangles[t * 3 + 2]!), a);
      const h = cross(dir, e2);
      const det = dot(e1, h);
      if (Math.abs(det) < 1e-15) continue;
      const s = sub(p, a);
      const u = dot(s, h) / det;
      if (u < 0 || u > 1) continue;
      const q = cross(s, e1);
      const v = dot(dir, q) / det;
      if (v < 0 || u + v > 1) continue;
      if (dot(e2, q) / det > 0) n++;
    }
    return n % 2 === 1;
  }

  describeFace(name: string): string {
    const f = this.face(name, "describe");
    return `${f.name} at ${fmtP(f.frame.origin)} m`;
  }
}

/** Distance from a point to a triangle, metres. */
export function pointTriangle(p: Vec3, a: Vec3, b: Vec3, c: Vec3): number {
  // Ericson, closest point on triangle
  const ab = sub(b, a),
    ac = sub(c, a),
    ap = sub(p, a);
  const d1 = dot(ab, ap),
    d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return length(ap);
  const bp = sub(p, b);
  const d3 = dot(ab, bp),
    d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return length(bp);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return length(sub(p, add(a, scale(ab, v))));
  }
  const cp = sub(p, c);
  const d5 = dot(ab, cp),
    d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return length(cp);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return length(sub(p, add(a, scale(ac, w))));
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return length(sub(p, add(b, scale(sub(c, b), w))));
  }
  const denom = 1 / (va + vb + vc);
  const v = vb * denom,
    w = vc * denom;
  return length(sub(p, add(a, add(scale(ab, v), scale(ac, w)))));
}
