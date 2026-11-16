// Faceting of a dense closed mesh into a fixed faceted topology whose corners are a subset of the
// dense vertices. Every non-corner vertex is collapsed onto a neighbour (half-edge collapse with
// the link condition), so each facet is one planar triangle and the result stays closed. The
// corners keep their dense ids: positions of any other shape of the same dense mesh (the second
// sex, a morph, a target) are read at those ids, never transferred.
//
// Corners come from seeds thrown with a size per vertex (dart throwing, seeded), from forced
// vertices, and from stated lines (paths over the dense edges kept as creases: a line vertex only
// collapses along its line). Optional mirror pairs keep the result symmetric. Then edge flips raise
// the smallest angles, a sliver pass removes thin triangles, and a repair loop halves the facet
// size round each fault the kernel's check finds (on every shape given) and runs again.
import { makeMesh } from "../../kernel/mesh/types.ts";
import { checkMesh } from "../../kernel/mesh/validity.ts";

type V3 = [number, number, number];

export interface DenseFacetInput {
  /** Dense positions, metres, x y z per vertex: the shape the facets are laid out on. */
  positions: Float64Array;
  /** Dense triangles, counter-clockwise from outside; the mesh is closed and manifold. */
  triangles: Uint32Array;
  /** Other shapes of the same dense mesh (same ids) that must stay valid too. */
  check?: Float64Array[];
  /** Facet size per vertex in metres (seed spacing), or one size for all. */
  size: Float64Array | number;
  /** 1 where a vertex must not become a seed (only forced and line corners there). */
  noSeed?: Uint8Array;
  /** Vertices that stay corners. */
  forced?: number[];
  /** Polylines of vertex ids; each consecutive pair is joined by the shortest dense path, kept as a crease. */
  lines?: number[][];
  /** Chains of adjacent vertex ids kept as creases; their vertices are not forced (a closed chain repeats its first id). */
  creaseChains?: number[][];
  /** Dense dihedral angle over which an edge is kept as a crease (0 = none). Default 0. */
  creaseDegrees?: number;
  /** Seed spacing spread, 0 (even) to 1. Default 0.6. */
  uneven?: number;
  seed?: number;
  /** Mirror partner per vertex (itself on the plane, -1 none). Null for no symmetry. */
  mirror?: Int32Array | null;
  /** Triangles under this angle (degrees) are worked on by the sliver pass. Default 12. */
  minAngle?: number;
  /** Repair runs at most. Default 4. */
  repairs?: number;
}

export interface DenseFacetResult {
  /** Dense id of each output vertex. */
  corners: Uint32Array;
  /** Output triangles over the output vertex indices. */
  triangles: Uint32Array;
  stats: {
    seeds: number;
    corners: number;
    triangles: number;
    leftover: number;
    flips: number;
    slivers: number;
    smallestAngle: number;
    under12: number;
    valid: boolean[];
    validity: string[];
    repairs: number;
    ms: number;
  };
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V3): V3 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

const at = (P: ArrayLike<number>, i: number): V3 => [
  P[i * 3],
  P[i * 3 + 1],
  P[i * 3 + 2],
];

function triNormal(P: ArrayLike<number>, a: number, b: number, c: number): V3 {
  const A = at(P, a);
  return norm(cross(sub(at(P, b), A), sub(at(P, c), A)));
}
function triArea(
  P: ArrayLike<number>,
  a: number,
  b: number,
  c: number,
): number {
  const A = at(P, a);
  return len(cross(sub(at(P, b), A), sub(at(P, c), A))) / 2;
}
/** Smallest angle of a triangle, degrees. */
export function smallestAngle(
  P: ArrayLike<number>,
  a: number,
  b: number,
  c: number,
): number {
  const ang = (o: V3, p: V3, q: V3) => {
    const u = sub(p, o);
    const v = sub(q, o);
    const d = dot(u, v) / (len(u) * len(v) || 1);
    return (Math.acos(Math.max(-1, Math.min(1, d))) * 180) / Math.PI;
  };
  const A = at(P, a);
  const B = at(P, b);
  const C = at(P, c);
  return Math.min(ang(A, B, C), ang(B, C, A), ang(C, A, B));
}

/** Facet a dense mesh; on a fault in any shape, halve the size within 2 cm of it and run again. */
export function facetDense(input: DenseFacetInput): DenseFacetResult {
  const t0 = performance.now();
  const n = input.positions.length / 3;
  const base =
    typeof input.size === "number"
      ? new Float64Array(n).fill(input.size)
      : Float64Array.from(input.size);
  const size = Float64Array.from(base);
  let r = facetOnce(input, size);
  let repairs = 0;
  const tries = input.repairs ?? 4;
  while (r.stats.valid.some((v) => !v) && repairs < tries) {
    const shapes = [input.positions, ...(input.check ?? [])];
    const at3: V3[] = [];
    shapes.forEach((S, k) => {
      if (r.stats.valid[k]) return;
      const P = new Float64Array(r.corners.length * 3);
      r.corners.forEach((c, i) => {
        P[i * 3] = S[c * 3];
        P[i * 3 + 1] = S[c * 3 + 1];
        P[i * 3 + 2] = S[c * 3 + 2];
      });
      const rep = checkMesh(
        makeMesh({ positions: P, triangles: r.triangles }),
        {
          listLimit: 60,
        },
      );
      for (const f of rep.faults) if (f.at) at3.push(f.at as V3);
    });
    if (!at3.length) break;
    const M = input.mirror;
    for (let i = 0; i < n; i++) {
      const p = at(input.positions, i);
      for (const q of at3)
        if (
          Math.abs(p[0] - q[0]) < 0.02 &&
          Math.abs(p[1] - q[1]) < 0.02 &&
          Math.abs(p[2] - q[2]) < 0.02
        ) {
          size[i] *= 0.5;
          if (M && M[i] >= 0 && M[i] !== i) size[M[i]] = size[i];
          break;
        }
    }
    r = facetOnce(input, size);
    repairs++;
  }
  r.stats.repairs = repairs;
  r.stats.ms = Math.round(performance.now() - t0);
  return r;
}

function facetOnce(o: DenseFacetInput, size: Float64Array): DenseFacetResult {
  const P = o.positions;
  const shapes = [P, ...(o.check ?? [])];
  const n = P.length / 3;
  const T = Int32Array.from(o.triangles);
  const nt = T.length / 3;
  const alive = new Uint8Array(nt).fill(1);
  const vt: Set<number>[] = Array.from({ length: n }, () => new Set<number>());
  for (let t = 0; t < nt; t++)
    for (let k = 0; k < 3; k++) vt[T[t * 3 + k]].add(t);
  const vnorm: V3[] = Array.from({ length: n }, () => [0, 0, 0] as V3);
  for (let t = 0; t < nt; t++) {
    const a = T[t * 3];
    const A = at(P, a);
    const nn = cross(sub(at(P, T[t * 3 + 1]), A), sub(at(P, T[t * 3 + 2]), A));
    for (let k = 0; k < 3; k++) {
      const v = vnorm[T[t * 3 + k]];
      v[0] += nn[0];
      v[1] += nn[1];
      v[2] += nn[2];
    }
  }
  for (let i = 0; i < n; i++) vnorm[i] = norm(vnorm[i]);

  const sym = !!o.mirror;
  const M = new Int32Array(n);
  for (let i = 0; i < n; i++)
    M[i] = o.mirror && o.mirror[i] >= 0 ? o.mirror[i] : i;
  const centre = (i: number) => sym && M[i] === i;
  const left = (i: number) => !sym || P[i * 3] >= -1e-7; // the half that leads (x >= 0)

  // neighbours and creases
  const nbrs = (v: number) => {
    const s = new Set<number>();
    for (const t of vt[v]) for (let k = 0; k < 3; k++) s.add(T[t * 3 + k]);
    s.delete(v);
    return s;
  };
  const ek = (a: number, b: number) => (a < b ? a * n + b : b * n + a);
  const crease = new Set<number>();
  if ((o.creaseDegrees ?? 0) > 0) {
    const c = Math.cos(((o.creaseDegrees ?? 0) * Math.PI) / 180);
    const m = new Map<number, number>();
    for (let t = 0; t < nt; t++)
      for (let k = 0; k < 3; k++) {
        const key = ek(T[t * 3 + k], T[t * 3 + ((k + 1) % 3)]);
        const other = m.get(key);
        if (other === undefined) m.set(key, t);
        else {
          const n0 = triNormal(P, T[t * 3], T[t * 3 + 1], T[t * 3 + 2]);
          const n1 = triNormal(
            P,
            T[other * 3],
            T[other * 3 + 1],
            T[other * 3 + 2],
          );
          if (dot(n0, n1) < c) crease.add(key);
        }
      }
  }
  const forced = new Set<number>();
  for (const v of o.forced ?? []) forced.add(v);
  const path = (a: number, b: number): number[] => {
    // Dijkstra over dense edges (binary heap)
    const D = new Map<number, number>([[a, 0]]);
    const prev = new Map<number, number>();
    const heap: [number, number][] = [[0, a]];
    const push = (x: [number, number]) => {
      heap.push(x);
      let i = heap.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heap[p][0] <= heap[i][0]) break;
        [heap[p], heap[i]] = [heap[i], heap[p]];
        i = p;
      }
    };
    const pop = () => {
      const top = heap[0];
      const last = heap.pop()!;
      if (heap.length) {
        heap[0] = last;
        let i = 0;
        for (;;) {
          const l = i * 2 + 1;
          const r = l + 1;
          let s = i;
          if (l < heap.length && heap[l][0] < heap[s][0]) s = l;
          if (r < heap.length && heap[r][0] < heap[s][0]) s = r;
          if (s === i) break;
          [heap[s], heap[i]] = [heap[i], heap[s]];
          i = s;
        }
      }
      return top;
    };
    while (heap.length) {
      const [d, v] = pop();
      if (v === b) break;
      if (d > (D.get(v) ?? Infinity)) continue;
      for (const w of nbrs(v)) {
        const nd = d + len(sub(at(P, v), at(P, w)));
        if (nd < (D.get(w) ?? Infinity)) {
          D.set(w, nd);
          prev.set(w, v);
          push([nd, w]);
        }
      }
    }
    const out: number[] = [];
    for (let v: number | undefined = b; v !== undefined; v = prev.get(v))
      out.push(v);
    return out.reverse();
  };
  for (const line of o.lines ?? [])
    for (let i = 0; i + 1 < line.length; i++) {
      forced.add(line[i]);
      forced.add(line[i + 1]);
      const p = path(line[i], line[i + 1]);
      for (let k = 0; k + 1 < p.length; k++) crease.add(ek(p[k], p[k + 1]));
    }
  for (const ch of o.creaseChains ?? [])
    for (let k = 0; k + 1 < ch.length; k++) crease.add(ek(ch[k], ch[k + 1]));
  // the symmetry plane is a crease
  if (sym)
    for (let t = 0; t < nt; t++)
      for (let k = 0; k < 3; k++) {
        const a = T[t * 3 + k];
        const b = T[t * 3 + ((k + 1) % 3)];
        if (centre(a) && centre(b)) crease.add(ek(a, b));
      }
  const creaseDeg = (v: number) => {
    let c = 0;
    for (const w of nbrs(v)) if (crease.has(ek(v, w))) c++;
    return c;
  };
  for (let i = 0; i < n; i++) if (creaseDeg(i) >= 3) forced.add(i);
  if (sym) for (const i of [...forced]) forced.add(M[i]);

  // seeds
  const rand = rng(o.seed ?? 1);
  const uneven = o.uneven ?? 0.6;
  const isSeed = new Uint8Array(n);
  const rad = new Float64Array(n);
  for (let i = 0; i < n; i++)
    rad[i] = size[i] * (1 - 0.45 * uneven + 1.2 * uneven * rand());
  if (sym) for (let i = 0; i < n; i++) if (!left(i)) rad[i] = rad[M[i]];
  let maxRad = 0;
  for (let i = 0; i < n; i++) maxRad = Math.max(maxRad, rad[i]);
  const cell = Math.max(0.004, maxRad / 3);
  const grid = new Map<number, number[]>();
  const gk = (x: number, y: number, z: number) =>
    (x + 1024) * 4194304 + (y + 1024) * 2048 + (z + 1024);
  const cellOf = (i: number) => [
    Math.floor(P[i * 3] / cell),
    Math.floor(P[i * 3 + 1] / cell),
    Math.floor(P[i * 3 + 2] / cell),
  ];
  let seeds = 0;
  const place = (i: number) => {
    if (isSeed[i]) return;
    isSeed[i] = 1;
    seeds++;
    const [x, y, z] = cellOf(i);
    const k = gk(x, y, z);
    const l = grid.get(k);
    if (l) l.push(i);
    else grid.set(k, [i]);
  };
  const free = (i: number, r: number) => {
    const R = Math.ceil(r / cell);
    const [cx, cy, cz] = cellOf(i);
    const p = at(P, i);
    for (let dx = -R; dx <= R; dx++)
      for (let dy = -R; dy <= R; dy++)
        for (let dz = -R; dz <= R; dz++) {
          const l = grid.get(gk(cx + dx, cy + dy, cz + dz));
          if (!l) continue;
          for (const j of l)
            if (
              len(sub(p, at(P, j))) < Math.min(r, rad[j]) &&
              dot(vnorm[i], vnorm[j]) > 0.2
            )
              return false;
        }
    return true;
  };
  for (const i of forced) place(i);
  const order: number[] = [];
  for (let i = 0; i < n; i++) if (left(i) && vt[i].size) order.push(i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const creaseV = order.filter((i) => creaseDeg(i) > 0);
  for (const pass of [creaseV, order])
    for (const i of pass) {
      if (isSeed[i] || o.noSeed?.[i]) continue;
      const r = pass === creaseV ? rad[i] * 0.7 : rad[i];
      if (free(i, r)) {
        place(i);
        if (sym && M[i] !== i) place(M[i]);
      }
    }

  // quadrics of the dense triangles (area weighted)
  const Q = new Float64Array(n * 10);
  for (let t = 0; t < nt; t++) {
    const a = T[t * 3];
    const b = T[t * 3 + 1];
    const c = T[t * 3 + 2];
    const nn = triNormal(P, a, b, c);
    const w = triArea(P, a, b, c);
    const dd = -dot(nn, at(P, a));
    const q = [
      nn[0] * nn[0],
      nn[0] * nn[1],
      nn[0] * nn[2],
      nn[0] * dd,
      nn[1] * nn[1],
      nn[1] * nn[2],
      nn[1] * dd,
      nn[2] * nn[2],
      nn[2] * dd,
      dd * dd,
    ];
    for (const v of [a, b, c])
      for (let k = 0; k < 10; k++) Q[v * 10 + k] += q[k] * w;
  }
  const qerr = (v: number, extra: number, p: V3) => {
    const q = (k: number) =>
      Q[v * 10 + k] + (extra >= 0 ? Q[extra * 10 + k] : 0);
    return (
      q(0) * p[0] * p[0] +
      2 * q(1) * p[0] * p[1] +
      2 * q(2) * p[0] * p[2] +
      2 * q(3) * p[0] +
      q(4) * p[1] * p[1] +
      2 * q(5) * p[1] * p[2] +
      2 * q(6) * p[1] +
      q(7) * p[2] * p[2] +
      2 * q(8) * p[2] +
      q(9)
    );
  };

  /** Can v collapse onto u? The smallest angle of the changed triangles, or -1. */
  const tryCollapse = (v: number, u: number): number => {
    if (!vt[v].size || !vt[u].size) return -1;
    const shared: number[] = [];
    for (const t of vt[v]) if (vt[u].has(t)) shared.push(t);
    if (shared.length !== 2) return -1;
    if (vt[v].size <= 3 || vt[u].size <= 3) return -1;
    const opp = new Set<number>();
    for (const t of shared) for (let k = 0; k < 3; k++) opp.add(T[t * 3 + k]);
    const nu = nbrs(u);
    for (const w of nbrs(v)) if (w !== u && nu.has(w) && !opp.has(w)) return -1;
    let worst = 180;
    for (const t of vt[v]) {
      if (t === shared[0] || t === shared[1]) continue;
      const tri = [T[t * 3], T[t * 3 + 1], T[t * 3 + 2]];
      const nt2 = tri.map((x) => (x === v ? u : x));
      for (const S of shapes) {
        if (triArea(S, nt2[0], nt2[1], nt2[2]) < 1e-11) return -1;
        const n0 = triNormal(S, tri[0], tri[1], tri[2]);
        const n1 = triNormal(S, nt2[0], nt2[1], nt2[2]);
        if (dot(n0, n1) < 0.2) return -1;
      }
      worst = Math.min(worst, smallestAngle(P, nt2[0], nt2[1], nt2[2]));
    }
    return worst;
  };
  const doCollapse = (v: number, u: number) => {
    const nv = [...nbrs(v)];
    for (const t of [...vt[v]]) {
      if (vt[u].has(t)) {
        alive[t] = 0;
        for (let k = 0; k < 3; k++) vt[T[t * 3 + k]].delete(t);
      } else {
        for (let k = 0; k < 3; k++) if (T[t * 3 + k] === v) T[t * 3 + k] = u;
        vt[u].add(t);
      }
    }
    vt[v].clear();
    for (const w of nv) {
      const key = ek(v, w);
      if (crease.has(key)) {
        crease.delete(key);
        if (w !== u) crease.add(ek(u, w));
      }
    }
    for (let k = 0; k < 10; k++) Q[u * 10 + k] += Q[v * 10 + k];
  };
  const allowed = (v: number, u: number) => {
    if (forced.has(v)) return false;
    const cv = creaseDeg(v);
    if (cv > 0) return crease.has(ek(v, u)) && cv <= 2;
    return true;
  };
  const bestTarget = (v: number, minA: number): number => {
    let best = -1;
    let bc = Infinity;
    for (const u of nbrs(v)) {
      if (!allowed(v, u)) continue;
      if (sym && !centre(v) && centre(u) && nbrs(M[v]).has(v)) continue;
      if (sym && centre(v) && !centre(u)) continue;
      const a = tryCollapse(v, u);
      if (a < 0 || a < minA) continue;
      // keep the result symmetric: the mirror collapse must be possible too
      if (
        sym &&
        M[v] !== v &&
        M[v] !== u &&
        (!allowed(M[v], M[u]) || tryCollapse(M[v], M[u]) < 0)
      )
        continue;
      const c = qerr(v, u, at(P, u)) - 1e-9 * a;
      if (c < bc) {
        bc = c;
        best = u;
      }
    }
    return best;
  };
  const collapsePair = (v: number, u: number) => {
    const mv = M[v];
    const mu = M[u];
    doCollapse(v, u);
    if (
      sym &&
      mv !== v &&
      vt[mv].size &&
      allowed(mv, mu) &&
      tryCollapse(mv, mu) >= 0
    )
      doCollapse(mv, mu);
  };

  for (const minA of [20, 10, 3, 0]) {
    let changed = true;
    while (changed) {
      changed = false;
      const todo: number[] = [];
      for (let v = 0; v < n; v++)
        if (!isSeed[v] && vt[v].size && left(v)) todo.push(v);
      const err = new Float64Array(n);
      for (const v of todo) err[v] = qerr(v, -1, at(P, v));
      todo.sort((a, b) => err[a] - err[b] || a - b);
      for (const v of todo) {
        if (!vt[v].size) continue;
        const u = bestTarget(v, minA);
        if (u < 0) continue;
        collapsePair(v, u);
        changed = true;
      }
    }
  }
  let leftover = 0;
  for (let v = 0; v < n; v++) if (!isSeed[v] && vt[v].size) leftover++;

  // flips that raise the smallest angle (mirrored), never across creases or strong folds
  const flipEdge = (
    a: number,
    b: number,
    check: boolean,
    fold = 20,
  ): boolean => {
    if (crease.has(ek(a, b))) return false;
    const sh: number[] = [];
    for (const t of vt[a]) if (vt[b].has(t)) sh.push(t);
    if (sh.length !== 2) return false;
    const ord = (t: number, x: number, y: number) => {
      for (let k = 0; k < 3; k++)
        if (T[t * 3 + k] === x && T[t * 3 + ((k + 1) % 3)] === y) return true;
      return false;
    };
    const other = (t: number) => {
      for (let k = 0; k < 3; k++) {
        const x = T[t * 3 + k];
        if (x !== a && x !== b) return x;
      }
      return -1;
    };
    let [t1, t2] = sh;
    if (!ord(t1, a, b)) [t1, t2] = [t2, t1];
    if (!ord(t1, a, b)) return false;
    const A = a;
    const B = b;
    const C = other(t1);
    const E = other(t2);
    if (nbrs(C).has(E)) return false;
    let worstBefore = 180;
    let worstAfter = 180;
    for (const S of shapes) {
      const n1 = triNormal(S, A, B, C);
      const n2 = triNormal(S, B, A, E);
      if (dot(n1, n2) < Math.cos((fold * Math.PI) / 180)) return false;
      const m1 = triNormal(S, C, E, B);
      const m2 = triNormal(S, E, C, A);
      const avg = norm([n1[0] + n2[0], n1[1] + n2[1], n1[2] + n2[2]]);
      if (dot(m1, avg) < 0.9 || dot(m2, avg) < 0.9) return false;
    }
    worstBefore = Math.min(
      smallestAngle(P, A, B, C),
      smallestAngle(P, B, A, E),
    );
    worstAfter = Math.min(smallestAngle(P, C, E, B), smallestAngle(P, E, C, A));
    if (check && worstAfter < worstBefore + 2) return false;
    T[t1 * 3] = C;
    T[t1 * 3 + 1] = E;
    T[t1 * 3 + 2] = B;
    T[t2 * 3] = E;
    T[t2 * 3 + 1] = C;
    T[t2 * 3 + 2] = A;
    vt[A].delete(t1);
    vt[B].delete(t2);
    vt[E].add(t1);
    vt[C].add(t2);
    return true;
  };
  const liveTris = () => {
    const out: number[] = [];
    for (let t = 0; t < nt; t++) if (alive[t]) out.push(t);
    return out;
  };
  let flips = 0;
  for (let it = 0; it < 6; it++) {
    let f = 0;
    for (const t of liveTris()) {
      if (!alive[t]) continue;
      for (let k = 0; k < 3; k++) {
        const a = T[t * 3 + k];
        const b = T[t * 3 + ((k + 1) % 3)];
        if (sym && !left(a) && !left(b)) continue;
        if (flipEdge(a, b, true)) {
          f++;
          if (sym && ek(M[a], M[b]) !== ek(a, b)) flipEdge(M[a], M[b], false);
          break;
        }
      }
    }
    flips += f;
    if (!f) break;
  }

  // sliver pass: flip the longest edge, else collapse the shortest one (crease rules hold)
  const minAngle = o.minAngle ?? 12;
  let slivers = 0;
  for (let it = 0; it < 6; it++) {
    let f = 0;
    for (const t of liveTris()) {
      if (!alive[t]) continue;
      const tri = [T[t * 3], T[t * 3 + 1], T[t * 3 + 2]];
      if (smallestAngle(P, tri[0], tri[1], tri[2]) >= minAngle) continue;
      if (sym && tri.every((x) => !left(x))) continue;
      const es: [number, number][] = [
        [tri[0], tri[1]],
        [tri[1], tri[2]],
        [tri[2], tri[0]],
      ];
      const el = (e: [number, number]) => len(sub(at(P, e[0]), at(P, e[1])));
      es.sort((x, y) => el(x) - el(y));
      let done = false;
      const [la, lb] = es[2];
      if (flipEdge(la, lb, true, 35)) {
        if (sym && ek(M[la], M[lb]) !== ek(la, lb))
          flipEdge(M[la], M[lb], false, 35);
        done = true;
      }
      for (const [a, b] of es) {
        if (done) break;
        for (const [v, u] of [
          [a, b],
          [b, a],
        ]) {
          if (!allowed(v, u)) continue;
          if (sym && centre(v) !== centre(u)) continue;
          const ma = tryCollapse(v, u);
          if (ma < minAngle * 0.5) continue;
          collapsePair(v, u);
          done = true;
          break;
        }
      }
      if (done) f++;
    }
    slivers += f;
    if (!f) break;
  }

  // compact
  const used = new Map<number, number>();
  const outT: number[] = [];
  const corners: number[] = [];
  for (const t of liveTris())
    for (let k = 0; k < 3; k++) {
      const v = T[t * 3 + k];
      let i = used.get(v);
      if (i === undefined) {
        i = corners.length;
        used.set(v, i);
        corners.push(v);
      }
      outT.push(i);
    }
  const tris = Uint32Array.from(outT);
  const valid: boolean[] = [];
  const validity: string[] = [];
  let smallest = 180;
  let under12 = 0;
  for (const S of shapes) {
    const Pp = new Float64Array(corners.length * 3);
    corners.forEach((c, i) => {
      Pp[i * 3] = S[c * 3];
      Pp[i * 3 + 1] = S[c * 3 + 1];
      Pp[i * 3 + 2] = S[c * 3 + 2];
    });
    const rep = checkMesh(makeMesh({ positions: Pp, triangles: tris }));
    valid.push(rep.ok);
    validity.push(rep.message);
    if (S === P)
      for (let t = 0; t < tris.length; t += 3) {
        const a = smallestAngle(Pp, tris[t], tris[t + 1], tris[t + 2]);
        smallest = Math.min(smallest, a);
        if (a < 12) under12++;
      }
  }
  return {
    corners: Uint32Array.from(corners),
    triangles: tris,
    stats: {
      seeds,
      corners: corners.length,
      triangles: tris.length / 3,
      leftover,
      flips,
      slivers,
      smallestAngle: +smallest.toFixed(1),
      under12,
      valid,
      validity,
      repairs: 0,
      ms: 0,
    },
  };
}

/**
 * Distance of each point to a triangle mesh (metres), with a uniform grid over the triangles.
 * Points farther than `reach` from every triangle report `reach`.
 */
export function pointsToMesh(
  points: ArrayLike<number>,
  P: ArrayLike<number>,
  T: ArrayLike<number>,
  reach = 0.05,
): Float64Array {
  const cell = reach;
  const grid = new Map<string, number[]>();
  for (let t = 0; t < T.length; t += 3) {
    let lo = [Infinity, Infinity, Infinity];
    let hi = [-Infinity, -Infinity, -Infinity];
    for (let k = 0; k < 3; k++) {
      const p = at(P, T[t + k]);
      lo = lo.map((x, i) => Math.min(x, p[i]));
      hi = hi.map((x, i) => Math.max(x, p[i]));
    }
    for (let x = Math.floor(lo[0] / cell); x <= Math.floor(hi[0] / cell); x++)
      for (let y = Math.floor(lo[1] / cell); y <= Math.floor(hi[1] / cell); y++)
        for (
          let z = Math.floor(lo[2] / cell);
          z <= Math.floor(hi[2] / cell);
          z++
        ) {
          const k = `${x},${y},${z}`;
          const l = grid.get(k);
          if (l) l.push(t);
          else grid.set(k, [t]);
        }
  }
  const out = new Float64Array(points.length / 3);
  for (let i = 0; i < out.length; i++) {
    const p = at(points, i);
    const cx = Math.floor(p[0] / cell);
    const cy = Math.floor(p[1] / cell);
    const cz = Math.floor(p[2] / cell);
    let best = reach;
    const seen = new Set<number>();
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++)
          for (const t of grid.get(`${cx + dx},${cy + dy},${cz + dz}`) ?? []) {
            if (seen.has(t)) continue;
            seen.add(t);
            best = Math.min(
              best,
              pointTri(p, at(P, T[t]), at(P, T[t + 1]), at(P, T[t + 2])),
            );
          }
    out[i] = best;
  }
  return out;
}

function pointTri(p: V3, a: V3, b: V3, c: V3): number {
  const ab = sub(b, a);
  const ac = sub(c, a);
  const ap = sub(p, a);
  const d1 = dot(ab, ap);
  const d2 = dot(ac, ap);
  const L = (q: V3) => len(sub(p, q));
  const lerp = (x: V3, y: V3, s: number): V3 => [
    x[0] + (y[0] - x[0]) * s,
    x[1] + (y[1] - x[1]) * s,
    x[2] + (y[2] - x[2]) * s,
  ];
  if (d1 <= 0 && d2 <= 0) return L(a);
  const bp = sub(p, b);
  const d3 = dot(ab, bp);
  const d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return L(b);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return L(lerp(a, b, d1 / (d1 - d3)));
  const cp = sub(p, c);
  const d5 = dot(ab, cp);
  const d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return L(c);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return L(lerp(a, c, d2 / (d2 - d6)));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0)
    return L(lerp(b, c, (d4 - d3) / (d4 - d3 + (d5 - d6))));
  const den = 1 / (va + vb + vc);
  const v = vb * den;
  const w = vc * den;
  return L([
    a[0] + ab[0] * v + ac[0] * w,
    a[1] + ab[1] * v + ac[1] * w,
    a[2] + ab[2] * v + ac[2] * w,
  ]);
}
