// Adaptive isotropic remeshing (Botsch and Kobbelt, "A remeshing approach to multiresolution
// modeling", 2004): rounds of split long edges, collapse short ones, flip toward valence 6, move
// each corner toward the centre of its ring in the tangent plane, project onto the reference.
// Target edge length is a field (size at a point). Vertices can be fixed (never moved or removed),
// edges locked (never split, flipped or collapsed), and boundary vertices slide along their
// boundary (kept on it by the caller's projection). Every operation that would fold a face (turn
// its normal by more than `maxTurn`) or give a needle is refused.

export type V3 = [number, number, number];

export interface RemeshInput {
  positions: ArrayLike<number>;
  triangles: ArrayLike<number>;
  /** Target edge length at a point (metres). */
  size: (p: V3) => number;
  /** The point on the reference for a vertex (boundary vertices: on their boundary). */
  project: (p: V3, v: number, boundary: boolean) => V3;
  fixed?: Set<number>;
  /** Locked edges as "a,b" with a < b. */
  locked?: Set<string>;
  rounds?: number;
  /** Largest normal turn of a changed face, degrees (default 30). */
  maxTurn?: number;
  /** Whether an interior vertex may sit at a point (e.g. not on a border it does not belong to). */
  accept?: (p: V3, v: number) => boolean;
  /** Smallest angle a split, flip or collapse may leave (degrees, default 12). */
  minAngle?: number;
}

export interface RemeshResult {
  positions: Float64Array;
  triangles: Uint32Array;
  /** Old vertex id for each new vertex that was an input vertex (-1 for new ones). */
  from: Int32Array;
  lines: string[];
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);

export const edgeKey = (a: number, b: number) =>
  a < b ? `${a},${b}` : `${b},${a}`;

export function remeshIsotropic(input: RemeshInput): RemeshResult {
  const P: V3[] = [];
  for (let i = 0; i < input.positions.length; i += 3)
    P.push([
      input.positions[i],
      input.positions[i + 1],
      input.positions[i + 2],
    ]);
  const from: number[] = P.map((_, i) => i);
  const T: number[][] = [];
  for (let t = 0; t < input.triangles.length; t += 3)
    T.push([
      input.triangles[t],
      input.triangles[t + 1],
      input.triangles[t + 2],
    ]);
  const alive: boolean[] = T.map(() => true);
  const vAlive: boolean[] = P.map(() => true);
  const fixed = new Set(input.fixed ?? []);
  const locked = new Set(input.locked ?? []);
  const maxTurn = Math.cos(((input.maxTurn ?? 30) * Math.PI) / 180);
  const minAngle = input.minAngle ?? 12;
  const vf: Set<number>[] = P.map(() => new Set());
  T.forEach((t, i) => t.forEach((v) => vf[v].add(i)));
  const addFace = (t: number[]) => {
    T.push(t);
    alive.push(true);
    const i = T.length - 1;
    for (const v of t) vf[v].add(i);
    return i;
  };
  const killFace = (i: number) => {
    alive[i] = false;
    for (const v of T[i]) vf[v].delete(i);
  };
  const facesOfEdge = (a: number, b: number) =>
    [...vf[a]].filter((f) => T[f].includes(b));
  const isBoundaryEdge = (a: number, b: number) =>
    facesOfEdge(a, b).length === 1;
  const boundaryV = (v: number) => {
    for (const f of vf[v]) {
      const t = T[f];
      for (const u of t) if (u !== v && isBoundaryEdge(v, u)) return true;
    }
    return false;
  };
  const normal = (t: number[], Q: V3[] = P): V3 => {
    const n = cross(sub(Q[t[1]], Q[t[0]]), sub(Q[t[2]], Q[t[0]]));
    const l = len(n) || 1;
    return [n[0] / l, n[1] / l, n[2] / l];
  };
  const area = (t: number[]) =>
    len(cross(sub(P[t[1]], P[t[0]]), sub(P[t[2]], P[t[0]]))) / 2;
  const angleMin = (a: V3, b: V3, c: V3) => {
    const ang = (o: V3, p: V3, q: V3) => {
      const u = sub(p, o),
        w = sub(q, o);
      return (
        (Math.acos(
          Math.max(-1, Math.min(1, dot(u, w) / (len(u) * len(w) || 1))),
        ) *
          180) /
        Math.PI
      );
    };
    return Math.min(ang(a, b, c), ang(b, c, a), ang(c, a, b));
  };
  const neighbours = (v: number) => {
    const s = new Set<number>();
    for (const f of vf[v]) for (const u of T[f]) if (u !== v) s.add(u);
    return s;
  };
  const L = (p: V3) => input.size(p);
  const mid = (a: V3, b: V3): V3 => [
    (a[0] + b[0]) / 2,
    (a[1] + b[1]) / 2,
    (a[2] + b[2]) / 2,
  ];
  let splits = 0,
    collapses = 0,
    flips = 0,
    refused = 0;

  const split = (a: number, b: number) => {
    const fs = facesOfEdge(a, b);
    const bnd = fs.length === 1;
    const m = P.length;
    const p = input.project(mid(P[a], P[b]), m, bnd);
    // check: the new faces keep their normals
    for (const f of fs) {
      const t = T[f];
      const c = t.find((x) => x !== a && x !== b)!;
      const n0 = normal(t);
      const Q = [...P, p];
      const t1 = t.map((x) => (x === b ? m : x));
      const t2 = t.map((x) => (x === a ? m : x));
      // a split refines: it only must not turn a face over (the face before can be far off the
      // reference, so its normal is no guide for small turns)
      if (dot(normal(t1, Q), n0) < 0 || dot(normal(t2, Q), n0) < 0)
        return false;
      if (
        angleMin(Q[t1[0]], Q[t1[1]], Q[t1[2]]) < minAngle * 0.25 ||
        angleMin(Q[t2[0]], Q[t2[1]], Q[t2[2]]) < minAngle * 0.25
      )
        return false;
      void c;
    }
    P.push(p);
    from.push(-1);
    vAlive.push(true);
    vf.push(new Set());
    for (const f of fs) {
      const t = T[f];
      killFace(f);
      addFace(t.map((x) => (x === b ? m : x)));
      addFace(t.map((x) => (x === a ? m : x)));
    }
    splits++;
    return true;
  };

  // collapse v onto w (v disappears)
  const collapse = (v: number, w: number, Lt: number, relaxed = false) => {
    if (fixed.has(v)) return false;
    const fs = facesOfEdge(v, w);
    const bv = boundaryV(v),
      bw = boundaryV(w);
    if (bv && fs.length !== 1) return false; // a boundary corner only slides along its boundary
    if (fs.length === 1 && !(bv && bw)) return false;
    if (fs.length !== 1 && bv && bw) return false; // would close the mesh across itself
    // link condition
    const nv = neighbours(v),
      nw = neighbours(w);
    const common = [...nv].filter((x) => nw.has(x));
    if (common.length !== fs.length) return false;
    const q = P[w];
    for (const u of nv)
      if (u !== w && len(sub(P[u], q)) > (4 / 3) * Lt) return false;
    for (const f of vf[v]) {
      if (fs.includes(f)) continue;
      const t = T[f];
      const t2 = t.map((x) => (x === v ? w : x));
      const Q = P;
      const n0 = normal(t);
      const n1 = normal(t2, Q);
      if (dot(n0, n1) < (relaxed ? 0 : maxTurn)) return false;
      if (angleMin(Q[t2[0]], Q[t2[1]], Q[t2[2]]) < (relaxed ? 1 : minAngle))
        return false;
      // a locked edge through v would be moved
      for (const u of t) if (u !== v && locked.has(edgeKey(u, v))) return false;
    }
    for (const f of [...vf[v]]) {
      const t = T[f];
      killFace(f);
      if (!fs.includes(f)) addFace(t.map((x) => (x === v ? w : x)));
    }
    vAlive[v] = false;
    collapses++;
    return true;
  };

  const flip = (a: number, b: number) => {
    if (locked.has(edgeKey(a, b))) return false;
    const fs = facesOfEdge(a, b);
    if (fs.length !== 2) return false;
    const [f1, f2] = fs;
    const c = T[f1].find((x) => x !== a && x !== b)!;
    const d = T[f2].find((x) => x !== a && x !== b)!;
    if (c === d || neighbours(c).has(d)) return false;
    if (boundaryV(c) && boundaryV(d)) return false;
    // keep orientation: in f1, a -> b -> c order
    const t1 = T[f1];
    const i = t1.indexOf(a);
    const ab = t1[(i + 1) % 3] === b;
    const [x, y] = ab ? [a, b] : [b, a];
    const n1: number[] = [x, d, c];
    const n2: number[] = [d, y, c];
    const nOld = normal(t1);
    const nOld2 = normal(T[f2]);
    if (dot(normal(n1), nOld) < maxTurn || dot(normal(n2), nOld) < maxTurn)
      return false;
    if (dot(normal(n1), nOld2) < maxTurn || dot(normal(n2), nOld2) < maxTurn)
      return false;
    if (
      angleMin(P[n1[0]], P[n1[1]], P[n1[2]]) < minAngle ||
      angleMin(P[n2[0]], P[n2[1]], P[n2[2]]) < minAngle
    )
      return false;
    killFace(f1);
    killFace(f2);
    addFace(n1);
    addFace(n2);
    flips++;
    return true;
  };

  const edges = () => {
    const s = new Map<string, [number, number]>();
    T.forEach((t, i) => {
      if (!alive[i]) return;
      for (let k = 0; k < 3; k++) {
        const a = t[k],
          b = t[(k + 1) % 3];
        s.set(edgeKey(a, b), a < b ? [a, b] : [b, a]);
      }
    });
    return [...s.values()];
  };
  const target = (a: number, b: number) =>
    Math.min(L(P[a]), L(P[b]), L(mid(P[a], P[b])));

  const rounds = input.rounds ?? 10;
  for (let r = 0; r < rounds; r++) {
    // 1. split
    for (const [a, b] of edges()) {
      if (!vAlive[a] || !vAlive[b] || locked.has(edgeKey(a, b))) continue;
      if (!facesOfEdge(a, b).length) continue;
      if (len(sub(P[a], P[b])) > (4 / 3) * target(a, b))
        if (!split(a, b)) refused++;
    }
    // 2. collapse
    for (const [a, b] of edges()) {
      if (!vAlive[a] || !vAlive[b] || locked.has(edgeKey(a, b))) continue;
      if (!facesOfEdge(a, b).length) continue;
      const Lt = target(a, b);
      if (len(sub(P[a], P[b])) < (4 / 5) * Lt) {
        if (!collapse(a, b, Lt) && !collapse(b, a, Lt)) refused++;
      }
    }
    // 3. flip toward valence 6 (4 on the boundary)
    const val = (v: number) => neighbours(v).size;
    const want = (v: number) => (boundaryV(v) ? 4 : 6);
    for (const [a, b] of edges()) {
      if (!vAlive[a] || !vAlive[b]) continue;
      const fs = facesOfEdge(a, b);
      if (fs.length !== 2) continue;
      const c = T[fs[0]].find((x) => x !== a && x !== b)!;
      const d = T[fs[1]].find((x) => x !== a && x !== b)!;
      const dev = (v: number, dv: number) => (val(v) + dv - want(v)) ** 2;
      const before = dev(a, 0) + dev(b, 0) + dev(c, 0) + dev(d, 0);
      const after = dev(a, -1) + dev(b, -1) + dev(c, 1) + dev(d, 1);
      if (after < before) flip(a, b);
    }
    // 4. relax in the tangent plane, 5. project
    for (let v = 0; v < P.length; v++) {
      if (!vAlive[v] || fixed.has(v) || !vf[v].size) continue;
      const bnd = boundaryV(v);
      let c: V3 = [0, 0, 0];
      let wsum = 0;
      if (bnd) {
        // along the boundary: the middle of its two boundary neighbours
        const bn = [...neighbours(v)].filter((u) => isBoundaryEdge(v, u));
        if (bn.length !== 2) continue;
        c = mid(P[bn[0]], P[bn[1]]);
        wsum = 1;
      } else
        for (const f of vf[v]) {
          const t = T[f];
          const A = area(t);
          const g = mid(mid(P[t[0]], P[t[1]]), P[t[2]]);
          // centroid of the face (mid of mid is not it; use the true centroid)
          const gc: V3 = [
            (P[t[0]][0] + P[t[1]][0] + P[t[2]][0]) / 3,
            (P[t[0]][1] + P[t[1]][1] + P[t[2]][1]) / 3,
            (P[t[0]][2] + P[t[1]][2] + P[t[2]][2]) / 3,
          ];
          void g;
          c = [c[0] + A * gc[0], c[1] + A * gc[1], c[2] + A * gc[2]];
          wsum += A;
        }
      if (!wsum) continue;
      c = [c[0] / wsum, c[1] / wsum, c[2] / wsum];
      let n: V3 = [0, 0, 0];
      for (const f of vf[v]) {
        const nn = normal(T[f]);
        n = [n[0] + nn[0], n[1] + nn[1], n[2] + nn[2]];
      }
      const ln = len(n) || 1;
      n = [n[0] / ln, n[1] / ln, n[2] / ln];
      const d = sub(c, P[v]);
      const tang = bnd
        ? d
        : sub(d, [n[0] * dot(d, n), n[1] * dot(d, n), n[2] * dot(d, n)]);
      const old = P[v];
      const before = [...vf[v]].map((f) => normal(T[f]));
      P[v] = input.project(
        [
          old[0] + 0.5 * tang[0],
          old[1] + 0.5 * tang[1],
          old[2] + 0.5 * tang[2],
        ],
        v,
        bnd,
      );
      let ok = true;
      [...vf[v]].forEach((f, i) => {
        if (dot(normal(T[f]), before[i]) < maxTurn) ok = false;
        const t = T[f];
        if (angleMin(P[t[0]], P[t[1]], P[t[2]]) < minAngle * 0.5) ok = false;
      });
      if (!bnd && input.accept && !input.accept(P[v], v)) ok = false;
      if (!ok) P[v] = old;
    }
  }
  // last: edges far under the target (left by refused operations) collapse with only the
  // no-fold check, so no sliver stays
  for (let pass = 0; pass < 5; pass++) {
    let n = 0;
    for (const [a, b] of edges()) {
      if (!vAlive[a] || !vAlive[b] || locked.has(edgeKey(a, b))) continue;
      if (!facesOfEdge(a, b).length) continue;
      const Lt = target(a, b);
      if (
        len(sub(P[a], P[b])) < 0.35 * Lt &&
        (collapse(a, b, 2 * Lt, true) || collapse(b, a, 2 * Lt, true))
      )
        n++;
    }
    if (!n) break;
  }
  // compact
  const map = new Int32Array(P.length).fill(-1);
  const outP: number[] = [];
  const outFrom: number[] = [];
  const outT: number[] = [];
  T.forEach((t, i) => {
    if (!alive[i]) return;
    for (const v of t) {
      if (map[v] < 0) {
        map[v] = outP.length / 3;
        outP.push(...P[v]);
        outFrom.push(from[v]);
      }
      outT.push(map[v]);
    }
  });
  return {
    positions: Float64Array.from(outP),
    triangles: Uint32Array.from(outT),
    from: Int32Array.from(outFrom),
    lines: [
      `remesh: ${rounds} rounds; ${splits} splits, ${collapses} collapses, ${flips} flips, ${refused} refused; ${outP.length / 3} vertices, ${outT.length / 3} triangles`,
    ],
  };
}

/**
 * Convex flips: on a form that should be convex, an edge whose two faces meet concave by more than
 * `degrees` is flipped when the flipped pair is convex and keeps every angle at `minAngle` or more
 * (Lawson-style; repeated until nothing changes). `use(a, b)` limits the edges considered.
 */
export function convexFlips(
  positions: ArrayLike<number>,
  triangles: Uint32Array,
  use: (a: number, b: number) => boolean,
  degrees = 1,
  minAngle = 25,
): { triangles: Uint32Array; flips: number } {
  const P = (v: number): V3 => [
    positions[v * 3],
    positions[v * 3 + 1],
    positions[v * 3 + 2],
  ];
  const T: number[][] = [];
  for (let t = 0; t < triangles.length; t += 3)
    T.push([triangles[t], triangles[t + 1], triangles[t + 2]]);
  const nrm = (t: number[]): V3 => {
    const n = cross(sub(P(t[1]), P(t[0])), sub(P(t[2]), P(t[0])));
    const l = len(n) || 1;
    return [n[0] / l, n[1] / l, n[2] / l];
  };
  const amin = (t: number[]) => {
    const ang = (o: V3, p: V3, q: V3) => {
      const u = sub(p, o),
        w = sub(q, o);
      return (
        (Math.acos(
          Math.max(-1, Math.min(1, dot(u, w) / (len(u) * len(w) || 1))),
        ) *
          180) /
        Math.PI
      );
    };
    const [a, b, c] = t.map(P);
    return Math.min(ang(a, b, c), ang(b, c, a), ang(c, a, b));
  };
  // concave when the opposite corner of the other face lies in front of this face's plane
  const turn = (t1: number[], t2: number[], d: number) => {
    const n1 = nrm(t1),
      n2 = nrm(t2);
    const deg =
      (Math.acos(Math.max(-1, Math.min(1, dot(n1, n2)))) * 180) / Math.PI;
    const concave = dot(n1, sub(P(d), P(t1[0]))) > 1e-9;
    return concave ? deg : -deg;
  };
  let flips = 0;
  for (let pass = 0; pass < 50; pass++) {
    let changed = 0;
    const ef = new Map<string, number[]>();
    T.forEach((t, i) => {
      for (let k = 0; k < 3; k++) {
        const key = edgeKey(t[k], t[(k + 1) % 3]);
        (ef.get(key) ?? ef.set(key, []).get(key)!).push(i);
      }
    });
    const used = new Set<number>();
    for (const [key, fs] of ef) {
      if (fs.length !== 2 || used.has(fs[0]) || used.has(fs[1])) continue;
      const [a, b] = key.split(",").map(Number);
      if (!use(a, b)) continue;
      const [f1, f2] = fs;
      const c = T[f1].find((x) => x !== a && x !== b)!;
      const d = T[f2].find((x) => x !== a && x !== b)!;
      if (ef.has(edgeKey(c, d))) continue;
      if (turn(T[f1], T[f2], d) <= degrees) continue;
      const i = T[f1].indexOf(a);
      const [x, y] = T[f1][(i + 1) % 3] === b ? [a, b] : [b, a];
      const n1 = [x, d, c],
        n2 = [d, y, c];
      if (amin(n1) < minAngle || amin(n2) < minAngle) continue;
      // the flipped pair must face the same way as before and be convex
      if (dot(nrm(n1), nrm(T[f1])) < 0.5 || dot(nrm(n2), nrm(T[f1])) < 0.5)
        continue;
      if (turn(n1, n2, y) > 0) continue;
      T[f1] = n1;
      T[f2] = n2;
      used.add(f1);
      used.add(f2);
      changed++;
    }
    flips += changed;
    if (!changed) break;
  }
  return { triangles: Uint32Array.from(T.flat()), flips };
}
