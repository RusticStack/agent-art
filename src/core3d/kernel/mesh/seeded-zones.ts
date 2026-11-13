// Seeded faceting, part 2: the working mesh, its cut at a symmetry plane, paths snapped to the
// dense edges, and the zones whose facets are built directly instead of from seeds: tubes as
// rings round a stated axis, and hand-stated facets. A zone's dense triangles are removed and
// its loop of dense edges becomes a kept line whose samples are exactly the zone's corners, so
// the seeded rest and the zone meet on the same corners (closed by construction).

import type { Vec3 } from "./types.ts";
import {
  Heap,
  TriTree,
  add,
  cross,
  dist,
  dot,
  ekey,
  len,
  minAngleOf,
  norm,
  pt,
  scale,
  sub,
  triN,
} from "./seeded-util.ts";

/** The working mesh: plain growable arrays (open while zones are cut out). */
export interface Work {
  P: number[];
  T: number[];
  R: number[];
}

export interface Adj {
  /** Neighbours of v: nb[off[v] .. off[v+1]), with edge lengths in el. */
  off: Int32Array;
  nb: Int32Array;
  el: Float64Array;
  /** Edge key -> triangles using it. */
  edgeTris: Map<number, number[]>;
  /** Vertex -> triangles. */
  vt: number[][];
}

export function buildAdj(W: Work): Adj {
  const n = W.P.length / 3;
  const T = W.T;
  const edgeTris = new Map<number, number[]>();
  const vt: number[][] = Array.from({ length: n }, () => []);
  for (let t = 0; t < T.length / 3; t++) {
    for (let k = 0; k < 3; k++) {
      const a = T[t * 3 + k];
      const b = T[t * 3 + ((k + 1) % 3)];
      vt[a].push(t);
      const key = ekey(a, b);
      const l = edgeTris.get(key);
      if (l) l.push(t);
      else edgeTris.set(key, [t]);
    }
  }
  const deg = new Int32Array(n);
  for (const key of edgeTris.keys()) {
    deg[Math.floor(key / 4194304)]++;
    deg[key % 4194304]++;
  }
  const off = new Int32Array(n + 1);
  for (let v = 0; v < n; v++) off[v + 1] = off[v] + deg[v];
  const nb = new Int32Array(off[n]);
  const el = new Float64Array(off[n]);
  const fill = off.slice(0, n);
  for (const key of edgeTris.keys()) {
    const a = Math.floor(key / 4194304);
    const b = key % 4194304;
    const l = dist(pt(W.P, a), pt(W.P, b));
    nb[fill[a]] = b;
    el[fill[a]++] = l;
    nb[fill[b]] = a;
    el[fill[b]++] = l;
  }
  return { off, nb, el, edgeTris, vt };
}

/** Signed distance of p from a plane. */
const side = (p: Vec3, n: Vec3, d: number) => dot(p, n) - d;

/**
 * Keeps the part of a closed mesh on the + side of the plane (normal n, offset d). Vertices
 * within `snap` of the plane are moved onto it, so the cut leaves no slivers. Returns an open
 * mesh whose boundary lies exactly in the plane.
 */
export function cutHalf(W: Work, n: Vec3, d: number, snap: number): Work {
  const nn = norm(n);
  const P = W.P.slice();
  const nv = P.length / 3;
  const sd = new Float64Array(nv);
  const onPlane = (p: Vec3): Vec3 => {
    const s = side(p, nn, d);
    const q = sub(p, scale(nn, s));
    // an axis plane is kept exact: the coordinate is set, not computed
    for (let a = 0; a < 3; a++) if (Math.abs(nn[a]) === 1) q[a] = d * nn[a];
    return q;
  };
  // a triangle with all three corners on the plane would be kept by neither side (a hole):
  // a vertex is not snapped when that would put a whole triangle on the plane
  const exact = new Float64Array(nv);
  for (let v = 0; v < nv; v++) exact[v] = side(pt(P, v), nn, d);
  const trisOf: number[][] = Array.from({ length: nv }, () => []);
  for (let t = 0; t < W.T.length / 3; t++)
    for (let k = 0; k < 3; k++) trisOf[W.T[t * 3 + k]].push(t);
  const flat = new Uint8Array(nv);
  for (let v = 0; v < nv; v++) if (exact[v] === 0) flat[v] = 1;
  const order = [...Array(nv).keys()]
    .filter((v) => exact[v] !== 0 && Math.abs(exact[v]) < snap)
    .sort((a, b) => Math.abs(exact[a]) - Math.abs(exact[b]));
  const snapOk = new Uint8Array(nv);
  for (const v of order) {
    const blocks = trisOf[v].some((t) =>
      [0, 1, 2].every((k) => {
        const x = W.T[t * 3 + k];
        return x === v || flat[x] === 1;
      }),
    );
    if (blocks) continue;
    flat[v] = 1;
    snapOk[v] = 1;
  }
  for (let v = 0; v < nv; v++) {
    const p = pt(P, v);
    let s = side(p, nn, d);
    if (snapOk[v]) {
      const q = onPlane(p);
      P[v * 3] = q[0];
      P[v * 3 + 1] = q[1];
      P[v * 3 + 2] = q[2];
      s = 0;
    }
    sd[v] = s;
  }
  const T: number[] = [];
  const R: number[] = [];
  const cutAt = new Map<number, number>();
  const cutVertex = (a: number, b: number): number => {
    const key = ekey(a, b);
    const got = cutAt.get(key);
    if (got !== undefined) return got;
    const f = sd[a] / (sd[a] - sd[b]);
    const q = onPlane(add(pt(P, a), scale(sub(pt(P, b), pt(P, a)), f)));
    const id = P.length / 3;
    P.push(q[0], q[1], q[2]);
    cutAt.set(key, id);
    return id;
  };
  for (let t = 0; t < W.T.length / 3; t++) {
    const v = [W.T[t * 3], W.T[t * 3 + 1], W.T[t * 3 + 2]];
    const s = v.map((x) => sd[x]);
    if (s.every((x) => x >= 0)) {
      if (s.some((x) => x > 0)) {
        T.push(...v);
        R.push(W.R[t]);
      }
      continue;
    }
    if (s.every((x) => x <= 0)) continue;
    // clip the triangle polygon to s >= 0
    const poly: number[] = [];
    for (let k = 0; k < 3; k++) {
      const a = v[k];
      const b = v[(k + 1) % 3];
      const sa = sd[a];
      const sb = sd[b];
      if (sa >= 0) poly.push(a);
      if ((sa > 0 && sb < 0) || (sa < 0 && sb > 0)) poly.push(cutVertex(a, b));
    }
    if (poly.length === 3) {
      T.push(...poly);
      R.push(W.R[t]);
    } else if (poly.length === 4) {
      const d02 = dist(pt(P, poly[0]), pt(P, poly[2]));
      const d13 = dist(pt(P, poly[1]), pt(P, poly[3]));
      if (d02 <= d13)
        T.push(poly[0], poly[1], poly[2], poly[0], poly[2], poly[3]);
      else T.push(poly[0], poly[1], poly[3], poly[1], poly[2], poly[3]);
      R.push(W.R[t], W.R[t]);
    }
  }
  // drop zero-area pieces (a vertex exactly on the plane)
  const keepT: number[] = [];
  const keepR: number[] = [];
  for (let t = 0; t < T.length / 3; t++) {
    const [a, b, c] = [T[t * 3], T[t * 3 + 1], T[t * 3 + 2]];
    if (a === b || b === c || a === c) continue;
    if (len(triN(P, a, b, c)) < 1e-20) continue;
    keepT.push(a, b, c);
    keepR.push(R[t]);
  }
  return { P, T: keepT, R: keepR };
}

/** Boundary loops of an open mesh, each in the direction opposite to its triangles' edges. */
export function boundaryLoops(W: Work): number[][] {
  const half = new Map<number, number>(); // a -> b for boundary half-edge b->a reversed
  const used = new Set<string>();
  for (let t = 0; t < W.T.length / 3; t++)
    for (let k = 0; k < 3; k++)
      used.add(`${W.T[t * 3 + k]},${W.T[t * 3 + ((k + 1) % 3)]}`);
  const next = new Map<number, number[]>();
  for (const e of used) {
    const [a, b] = e.split(",").map(Number);
    if (used.has(`${b},${a}`)) continue;
    // the hole runs b -> a
    const l = next.get(b);
    if (l) l.push(a);
    else next.set(b, [a]);
    half.set(b, a);
  }
  const loops: number[][] = [];
  const seen = new Set<number>();
  for (const start of next.keys()) {
    if (seen.has(start)) continue;
    const loop: number[] = [];
    let v = start;
    for (let guard = 0; guard < 1e7; guard++) {
      if (seen.has(v)) break;
      seen.add(v);
      loop.push(v);
      const outs = next.get(v);
      if (!outs || outs.length === 0) break;
      v = outs.shift() as number;
    }
    if (loop.length >= 3) loops.push(loop);
  }
  return loops;
}

/**
 * Shortest run of dense edges from a to b that keeps near the straight segment between them
 * (cost: length plus a penalty for straying). Vertices with banned[v] are avoided.
 */
export function snapPath(
  W: Work,
  adj: Adj,
  a: number,
  b: number,
  h: number,
  banned?: Uint8Array,
): number[] | null {
  const n = W.P.length / 3;
  const pa = pt(W.P, a);
  const pb = pt(W.P, b);
  const ab = sub(pb, pa);
  const L2 = dot(ab, ab) || 1;
  const segDist = (p: Vec3) => {
    const t = Math.max(0, Math.min(1, dot(sub(p, pa), ab) / L2));
    return dist(p, add(pa, scale(ab, t)));
  };
  const scaleLen = Math.max(Math.sqrt(L2) * 0.25, h);
  const D = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const heap = new Heap();
  D[a] = 0;
  heap.push(0, a);
  while (heap.size) {
    const v = heap.pop();
    const dv = heap.lastKey;
    if (dv > D[v]) continue;
    if (v === b) break;
    for (let i = adj.off[v]; i < adj.off[v + 1]; i++) {
      const w = adj.nb[i];
      if (banned && banned[w] && w !== b) continue;
      const mid = scale(add(pt(W.P, v), pt(W.P, w)), 0.5);
      const c = adj.el[i] * (1 + (2 * segDist(mid)) / scaleLen);
      if (dv + c < D[w]) {
        D[w] = dv + c;
        prev[w] = v;
        heap.push(D[w], w);
      }
    }
  }
  if (D[b] === Infinity) return null;
  const path = [b];
  while (path[path.length - 1] !== a) path.push(prev[path[path.length - 1]]);
  return path.reverse();
}

/** Nearest vertex of the triangles in `tree` to p. */
export function nearestVertex(W: Work, tree: TriTree, p: Vec3): number {
  const hit = tree.closest(p);
  if (!hit) return -1;
  let best = -1;
  let bd = Infinity;
  for (let k = 0; k < 3; k++) {
    const v = W.T[hit.tri * 3 + k];
    const d = dist(pt(W.P, v), hit.point);
    if (d < bd) {
      bd = d;
      best = v;
    }
  }
  return best;
}

/** A zone: dense triangles replaced by triangles built over stated corners. */
export interface Zone {
  kind: "tube" | "facet";
  name: string;
  /** Dense triangles removed. */
  remove: Set<number>;
  /** Corner vertices on the zone's loop (the loop's only samples). */
  fixed: number[];
  /** The zone's triangles, given its loop as it is after the contraction (in loop order). */
  finish: (loop: number[]) => number[];
  region: number;
  /** Stated facets: largest corner distance from the facet's plane, metres. */
  planarity?: number;
  /** Tubes: corners per ring and number of rings. */
  corners?: number;
  rings?: number;
}

const majority = (W: Work, tris: Iterable<number>): number => {
  const c = new Map<number, number>();
  for (const t of tris) c.set(W.R[t], (c.get(W.R[t]) ?? 0) + 1);
  let best = 0;
  let bn = -1;
  for (const [r, n] of c)
    if (n > bn) {
      bn = n;
      best = r;
    }
  return best;
};

/** The zone's boundary as one loop of vertices (in the direction of the zone's own edges). */
function zoneLoop(W: Work, zone: Set<number>): number[][] {
  const he = new Set<string>();
  for (const t of zone)
    for (let k = 0; k < 3; k++)
      he.add(`${W.T[t * 3 + k]},${W.T[t * 3 + ((k + 1) % 3)]}`);
  const next = new Map<number, number[]>();
  for (const e of he) {
    const [a, b] = e.split(",").map(Number);
    if (he.has(`${b},${a}`)) continue;
    const l = next.get(a);
    if (l) l.push(b);
    else next.set(a, [b]);
  }
  const loops: number[][] = [];
  const seen = new Set<number>();
  for (const [start, outs] of next) {
    if (seen.has(start) || outs.length > 1) continue;
    const loop: number[] = [];
    let v = start;
    while (!seen.has(v)) {
      seen.add(v);
      loop.push(v);
      const o = next.get(v);
      if (!o || o.length !== 1) return [];
      v = o[0];
    }
    if (v !== start) return [];
    loops.push(loop);
  }
  if ([...next.values()].some((o) => o.length !== 1)) return [];
  return loops;
}

/** Frame (u, v) perpendicular to t, carried from `prev` by parallel transport. */
function frameAt(t: Vec3, prev?: Vec3): [Vec3, Vec3] {
  let u: Vec3;
  if (prev) u = sub(prev, scale(t, dot(prev, t)));
  else {
    const ref: Vec3 =
      Math.abs(t[1]) < 0.9
        ? [0, 1, 0]
        : Math.abs(t[0]) < 0.9
          ? [1, 0, 0]
          : [0, 0, 1];
    u = cross(t, ref);
  }
  u = norm(u);
  return [u, cross(t, u)];
}

/** Joins two rings (each counter-clockwise about the axis, with angles) by triangles. */
function zipper(
  W: Work,
  A: number[],
  aAng: number[],
  B: number[],
  bAng: number[],
  out: number[],
): void {
  const p = A.length;
  const q = B.length;
  // start B at the corner nearest A[0] in angle
  let j0 = 0;
  let bd = Infinity;
  for (let j = 0; j < q; j++) {
    const d = Math.abs(
      Math.atan2(Math.sin(bAng[j] - aAng[0]), Math.cos(bAng[j] - aAng[0])),
    );
    if (d < bd) {
      bd = d;
      j0 = j;
    }
  }
  const unwrap = (ang: number[], s: number, base: number) => {
    const n = ang.length;
    const r: number[] = [];
    for (let i = 0; i <= n; i++) {
      let x = ang[(s + i) % n] - base;
      while (x < -Math.PI) x += 2 * Math.PI;
      while (r.length && x < r[r.length - 1]) x += 2 * Math.PI;
      r.push(x);
    }
    r[n] = r[0] + 2 * Math.PI;
    return r;
  };
  const ua = unwrap(aAng, 0, aAng[0]);
  const ub = unwrap(bAng, j0, aAng[0]);
  const a = (i: number) => A[i % p];
  const b = (j: number) => B[(j0 + j) % q];
  let i = 0;
  let j = 0;
  while (i < p || j < q) {
    let advanceA: boolean;
    if (i >= p) advanceA = false;
    else if (j >= q) advanceA = true;
    else {
      const na = ua[i + 1];
      const nb = ub[j + 1];
      if (Math.abs(na - nb) < 1e-9) {
        const dA = dist(pt(W.P, a(i + 1)), pt(W.P, b(j)));
        const dB = dist(pt(W.P, a(i)), pt(W.P, b(j + 1)));
        advanceA = dA <= dB;
      } else advanceA = na < nb;
    }
    if (advanceA) {
      out.push(a(i), a(i + 1), b(j));
      i++;
    } else {
      out.push(a(i), b(j + 1), b(j));
      j++;
    }
  }
}

export interface AxisSpec {
  name?: string;
  /** Polyline inside the tube: the first point is the base station, the last the tip end. */
  points?: Vec3[];
  /** No points: find the axis of this region from its shape. */
  region?: string;
  /** The points are joints of a bone: moved to the centres of the skin's sections. */
  bone?: boolean;
  /** Corners per ring (default from the facet size, at least 6). */
  corners?: number;
}

/** A tube as rings round a stated axis (see `AxisSpec`). */
export function tubeZone(
  W: Work,
  tree: TriTree,
  spec: AxisSpec,
  sizeAt: (p: Vec3) => number,
  onVertices: boolean,
  taken: Set<number>,
): Zone {
  const name = spec.name ?? "axis";
  const stated = spec.points as Vec3[];
  if (!stated || stated.length < 2)
    throw new Error(`facet seeded: axis "${name}" needs at least 2 points.`);
  const stations = (A: Vec3[]) => {
    const m = A.length;
    const tang: Vec3[] = A.map((_, i) =>
      norm(sub(A[Math.min(m - 1, i + 1)], A[Math.max(0, i - 1)])),
    );
    const frames: [Vec3, Vec3][] = [];
    for (let i = 0; i < m; i++)
      frames.push(frameAt(tang[i], i ? frames[i - 1][0] : undefined));
    // radius estimate at each station
    const radius: number[] = [];
    for (let i = 0; i < m; i++) {
      const [u, v] = frames[i];
      const hits = [u, v, scale(u, -1), scale(v, -1)]
        .map((d) => tree.ray(A[i], d))
        .filter((h) => h !== null)
        .map((h) => h.t);
      if (hits.length < 4)
        throw new Error(
          `facet seeded: axis "${name}" point (${A[i].map((x) => x.toFixed(3)).join(", ")}) m is not inside the surface; put every axis point inside the tube.`,
        );
      radius.push(hits.reduce((s, x) => s + x, 0) / hits.length);
    }
    return { m, tang, frames, radius };
  };
  const pre = stations(stated);
  const n =
    spec.corners ??
    Math.max(
      6,
      Math.min(
        16,
        Math.round((2 * Math.PI * pre.radius[0]) / sizeAt(stated[0])),
      ),
    );
  if (!(n >= 3))
    throw new Error(`facet seeded: axis "${name}": corners must be 3 or more.`);
  // stated stations stay; a long segment gets stations between, about 1.5 corner spacings apart
  const A: Vec3[] = [stated[0]];
  for (let i = 0; i + 1 < stated.length; i++) {
    const cs = (Math.PI * (pre.radius[i] + pre.radius[i + 1])) / n;
    const pieces = Math.max(
      1,
      Math.round(dist(stated[i], stated[i + 1]) / (1.5 * cs)),
    );
    for (let j = 1; j <= pieces; j++)
      A.push(add(stated[i], scale(sub(stated[i + 1], stated[i]), j / pieces)));
  }
  const { m, tang, frames, radius } = stations(A);
  const rMax = Math.max(...radius);
  const distToAxis = (p: Vec3) => {
    let best = Infinity;
    for (let i = 0; i + 1 < m; i++) {
      const ab = sub(A[i + 1], A[i]);
      const t = Math.max(
        0,
        Math.min(1, dot(sub(p, A[i]), ab) / (dot(ab, ab) || 1)),
      );
      best = Math.min(best, dist(p, add(A[i], scale(ab, t))));
    }
    return best;
  };
  // the tube's dense triangles: flood from the tip, beyond the base plane, near the axis
  const tipHit = tree.ray(A[m - 1], tang[m - 1]);
  if (!tipHit)
    throw new Error(
      `facet seeded: axis "${name}": no surface beyond its last point; end the axis inside the tube's tip.`,
    );
  const nT = W.T.length / 3;
  const cen = (t: number): Vec3 =>
    scale(
      add(
        add(pt(W.P, W.T[t * 3]), pt(W.P, W.T[t * 3 + 1])),
        pt(W.P, W.T[t * 3 + 2]),
      ),
      1 / 3,
    );
  const edgeTris = new Map<number, number[]>();
  for (let t = 0; t < nT; t++)
    for (let k = 0; k < 3; k++) {
      const key = ekey(W.T[t * 3 + k], W.T[t * 3 + ((k + 1) % 3)]);
      const l = edgeTris.get(key);
      if (l) l.push(t);
      else edgeTris.set(key, [t]);
    }
  const inside = (t: number) => {
    const c = cen(t);
    return dot(sub(c, A[0]), tang[0]) > 0 && distToAxis(c) < 2.5 * rMax;
  };
  const zone = new Set<number>([tipHit.tri]);
  const stack = [tipHit.tri];
  while (stack.length) {
    const t = stack.pop() as number;
    for (let k = 0; k < 3; k++) {
      const key = ekey(W.T[t * 3 + k], W.T[t * 3 + ((k + 1) % 3)]);
      for (const u of edgeTris.get(key) ?? [])
        if (!zone.has(u) && inside(u)) {
          zone.add(u);
          stack.push(u);
        }
    }
  }
  for (const t of zone)
    if (taken.has(t))
      throw new Error(`facet seeded: axis "${name}" overlaps another zone.`);
  const loops = zoneLoop(W, zone);
  if (loops.length !== 1)
    throw new Error(
      `facet seeded: axis "${name}": its first point (${A[0].map((x) => x.toFixed(3)).join(", ")}) m does not cut the tube in one clean loop; move it along the tube, away from where the tube joins the body.`,
    );
  const loop = loops[0];
  const angleAt = (i: number, p: Vec3) => {
    const [u, v] = frames[i];
    const d = sub(p, A[i]);
    return Math.atan2(dot(d, v), dot(d, u));
  };
  // ring 0: loop vertices nearest the n directions, in loop order
  const loopAng = loop.map((v) => angleAt(0, pt(W.P, v)));
  const picked = new Set<number>();
  for (let k = 0; k < n; k++) {
    const th = (2 * Math.PI * k) / n - Math.PI;
    let best = -1;
    let bd = Infinity;
    loopAng.forEach((a, i) => {
      const d = Math.abs(Math.atan2(Math.sin(a - th), Math.cos(a - th)));
      if (d < bd) {
        bd = d;
        best = i;
      }
    });
    picked.add(best);
  }
  let ring0 = [...picked].sort((x, y) => x - y).map((i) => loop[i]);
  let ang0 = ring0.map((v) => angleAt(0, pt(W.P, v)));
  // counter-clockwise about the axis
  const order0 = ring0.map((_, i) => i).sort((x, y) => ang0[x] - ang0[y]);
  ring0 = order0.map((i) => ring0[i]);
  ang0 = order0.map((i) => ang0[i]);
  const zoneList = [...zone];
  const ztree = new TriTree(W.P, W.T, zoneList);
  const snapToVertex = (p: Vec3): Vec3 => {
    const hit = ztree.closest(p);
    if (!hit) return p;
    let best = p;
    let bd = Infinity;
    for (let k = 0; k < 3; k++) {
      const q = pt(W.P, W.T[hit.tri * 3 + k]);
      const d = dist(q, p);
      if (d < bd) {
        bd = d;
        best = q;
      }
    }
    return best;
  };
  const kf = (1 + 1 / Math.cos(Math.PI / n)) / 2;
  const newVertex = (p: Vec3) => {
    const id = W.P.length / 3;
    W.P.push(p[0], p[1], p[2]);
    return id;
  };
  const rings: { ids: number[]; ang: number[] }[] = [];
  for (let i = 1; i < m; i++) {
    const ring: number[] = [];
    const ang: number[] = [];
    const [u, v] = frames[i];
    for (let k = 0; k < n; k++) {
      const th = (2 * Math.PI * k) / n - Math.PI;
      const d = add(scale(u, Math.cos(th)), scale(v, Math.sin(th)));
      const hit = ztree.ray(A[i], d);
      if (!hit)
        throw new Error(
          `facet seeded: axis "${name}" point ${i}: a ring ray found no tube wall; keep the axis inside the tube.`,
        );
      let p = add(A[i], scale(d, hit.t));
      if (onVertices) p = snapToVertex(p);
      else p = add(A[i], scale(sub(p, A[i]), kf));
      ring.push(newVertex(p));
      ang.push(th);
    }
    rings.push({ ids: ring, ang });
  }
  // the tip: two or three shrinking rings on the wall beyond the last station, aligned with
  // the rings before (same frame, the same angles or every other one), then a small cap
  {
    const c0 = A[m - 1];
    const td = tang[m - 1];
    const [u, v] = frames[m - 1];
    const phis = n >= 10 ? [28, 50, 70] : [35, 62];
    for (let j = 0; j < phis.length; j++) {
      const ph = (phis[j] * Math.PI) / 180;
      const half = j === phis.length - 1 && n >= 8 && n % 2 === 0;
      const step = half ? 2 : 1;
      const nj = n / step;
      const kfj = (1 + 1 / Math.cos(Math.PI / nj)) / 2;
      const ring: number[] = [];
      const ang: number[] = [];
      let ok = true;
      const pts: Vec3[] = [];
      for (let k = 0; k < n; k += step) {
        const th = (2 * Math.PI * k) / n - Math.PI;
        const radial = add(scale(u, Math.cos(th)), scale(v, Math.sin(th)));
        const d = add(scale(radial, Math.cos(ph)), scale(td, Math.sin(ph)));
        const hit = ztree.ray(c0, d);
        if (!hit) {
          ok = false;
          break;
        }
        let p = add(c0, scale(d, hit.t));
        if (onVertices) p = snapToVertex(p);
        else {
          const along = dot(sub(p, c0), td);
          const cc = add(c0, scale(td, along));
          p = add(cc, scale(sub(p, cc), kfj));
        }
        pts.push(p);
        ang.push(th);
      }
      if (!ok) break;
      for (const p of pts) ring.push(newVertex(p));
      rings.push({ ids: ring, ang });
    }
  }
  const ringTris: number[] = [];
  for (let i = 0; i + 1 < rings.length; i++)
    zipper(
      W,
      rings[i].ids,
      rings[i].ang,
      rings[i + 1].ids,
      rings[i + 1].ang,
      ringTris,
    );
  let apex = add(A[m - 1], scale(tang[m - 1], tipHit.t));
  if (onVertices) apex = snapToVertex(apex);
  const ap = newVertex(apex);
  const last = rings[rings.length - 1].ids;
  for (let k = 0; k < last.length; k++)
    ringTris.push(last[k], last[(k + 1) % last.length], ap);
  // the zone's triangles must face the way the removed surface faced
  let outward = 0;
  for (let t = 0; t < ringTris.length / 3; t++) {
    const a = ringTris[t * 3];
    const b = ringTris[t * 3 + 1];
    const c = ringTris[t * 3 + 2];
    const cen = scale(add(add(pt(W.P, a), pt(W.P, b)), pt(W.P, c)), 1 / 3);
    const hit = ztree.closest(cen);
    if (hit)
      outward += dot(
        triN(W.P, a, b, c),
        norm(
          triN(
            W.P,
            W.T[hit.tri * 3],
            W.T[hit.tri * 3 + 1],
            W.T[hit.tri * 3 + 2],
          ),
        ),
      );
  }
  const flip = (tris: number[]) => {
    if (outward < 0)
      for (let t = 0; t < tris.length / 3; t++) {
        const x = tris[t * 3 + 1];
        tris[t * 3 + 1] = tris[t * 3 + 2];
        tris[t * 3 + 2] = x;
      }
    return tris;
  };
  flip(ringTris);
  const finish = (base: number[]): number[] => {
    const ids = [...new Set(base)];
    const ang = ids.map((v) => angleAt(0, pt(W.P, v)));
    const order = ids.map((_, i) => i).sort((x, y) => ang[x] - ang[y]);
    const out: number[] = [];
    zipper(
      W,
      order.map((i) => ids[i]),
      order.map((i) => ang[i]),
      rings[0].ids,
      rings[0].ang,
      out,
    );
    return [...flip(out), ...ringTris];
  };
  return {
    kind: "tube",
    name,
    remove: zone,
    fixed: ring0,
    finish,
    region: majority(W, zone),
    corners: n,
    rings: rings.length,
  };
}

export interface FacetSpec {
  name?: string;
  /** Corners of the facet, on (or near) the surface, in order round it. */
  points: Vec3[];
}

/** A hand-stated facet: its corners snapped to dense vertices, its inside one flat polygon. */
export function facetZone(
  W: Work,
  adj: Adj,
  tree: TriTree,
  spec: FacetSpec,
  h: number,
  taken: Set<number>,
  banned: Uint8Array,
): Zone {
  const name = spec.name ?? "facet";
  if (!spec.points || spec.points.length < 3)
    throw new Error(`facet seeded: facet "${name}" needs at least 3 points.`);
  const corners = spec.points.map((p) => nearestVertex(W, tree, p));
  if (new Set(corners).size !== corners.length)
    throw new Error(
      `facet seeded: facet "${name}": two corners land on the same vertex; spread them further apart.`,
    );
  const loop: number[] = [];
  for (let i = 0; i < corners.length; i++) {
    const path = snapPath(
      W,
      adj,
      corners[i],
      corners[(i + 1) % corners.length],
      h,
      banned,
    );
    if (!path)
      throw new Error(
        `facet seeded: facet "${name}": no path between corners ${i} and ${i + 1}.`,
      );
    loop.push(...path.slice(0, -1));
  }
  if (new Set(loop).size !== loop.length)
    throw new Error(
      `facet seeded: facet "${name}": its edges cross themselves; give the corners in order round the facet.`,
    );
  const loopEdges = new Set<number>();
  for (let i = 0; i < loop.length; i++)
    loopEdges.add(ekey(loop[i], loop[(i + 1) % loop.length]));
  const c = scale(
    spec.points.reduce((s, p) => add(s, p), [0, 0, 0] as Vec3),
    1 / spec.points.length,
  );
  const start = tree.closest(c);
  if (!start)
    throw new Error(`facet seeded: facet "${name}": no surface near it.`);
  const zone = new Set<number>([start.tri]);
  const stack = [start.tri];
  while (stack.length) {
    const t = stack.pop() as number;
    for (let k = 0; k < 3; k++) {
      const key = ekey(W.T[t * 3 + k], W.T[t * 3 + ((k + 1) % 3)]);
      if (loopEdges.has(key)) continue;
      for (const u of adj.edgeTris.get(key) ?? [])
        if (!zone.has(u)) {
          zone.add(u);
          stack.push(u);
        }
    }
  }
  if (zone.size > W.T.length / 6)
    throw new Error(
      `facet seeded: facet "${name}" does not close off a small part of the surface; check its corners.`,
    );
  for (const t of zone)
    if (taken.has(t))
      throw new Error(`facet seeded: facet "${name}" overlaps another zone.`);
  // normal of the removed surface
  let nrm: Vec3 = [0, 0, 0];
  for (const t of zone)
    nrm = add(nrm, triN(W.P, W.T[t * 3], W.T[t * 3 + 1], W.T[t * 3 + 2]));
  nrm = norm(nrm);
  const P = corners.map((v) => pt(W.P, v));
  const cen = scale(
    P.reduce((s, p) => add(s, p), [0, 0, 0] as Vec3),
    1 / P.length,
  );
  const planarity = Math.max(...P.map((p) => Math.abs(dot(sub(p, cen), nrm))));
  // the polygon over the loop as it ends up, counter-clockwise seen from outside
  const finish = (loop: number[]): number[] => {
    let ids = [...new Set(loop)];
    const Q = ids.map((v) => pt(W.P, v));
    let pn: Vec3 = [0, 0, 0];
    for (let i = 0; i < Q.length; i++)
      pn = add(pn, cross(Q[i], Q[(i + 1) % Q.length]));
    if (dot(pn, nrm) < 0) ids = ids.reverse();
    return earClip(W, ids, nrm);
  };
  return {
    kind: "facet",
    name,
    remove: zone,
    fixed: corners,
    finish,
    region: majority(W, zone),
    planarity,
  };
}

/** Ear clipping in the plane of normal n, each step taking the ear with the largest smallest angle. */
export function earClip(W: Work, ids: number[], n: Vec3): number[] {
  const out: number[] = [];
  const poly = ids.slice();
  const [u] = frameAt(n);
  const v = cross(n, u);
  const flat = (id: number): [number, number] => {
    const p = pt(W.P, id);
    return [dot(p, u), dot(p, v)];
  };
  const area2 = (
    a: [number, number],
    b: [number, number],
    c: [number, number],
  ) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  while (poly.length > 3) {
    let best = -1;
    let bq = -Infinity;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[(i + poly.length - 1) % poly.length];
      const b = poly[i];
      const c = poly[(i + 1) % poly.length];
      const fa = flat(a);
      const fb = flat(b);
      const fc = flat(c);
      if (area2(fa, fb, fc) <= 0) continue;
      let ok = true;
      for (const o of poly) {
        if (o === a || o === b || o === c) continue;
        const fo = flat(o);
        if (
          area2(fa, fb, fo) >= 0 &&
          area2(fb, fc, fo) >= 0 &&
          area2(fc, fa, fo) >= 0
        ) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      const q = minAngleOf(pt(W.P, a), pt(W.P, b), pt(W.P, c));
      if (q > bq) {
        bq = q;
        best = i;
      }
    }
    if (best < 0) best = 0;
    const a = poly[(best + poly.length - 1) % poly.length];
    const c = poly[(best + 1) % poly.length];
    out.push(a, poly[best], c);
    poly.splice(best, 1);
  }
  out.push(poly[0], poly[1], poly[2]);
  return out;
}
