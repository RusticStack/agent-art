// Seeded faceting, part 3: sliver removal after the contraction and the flips.
//
// A triangle with an angle under the limit is mended by the local step that raises the smallest
// angle round it the most:
// - flip one of its edges (never a kept edge, never a zone triangle). Across a fold this changes
//   the shape, so a flip is taken only where the old and the new edge pass close to each other
//   (the four corners nearly in one plane, relative to the edge length);
// - merge one of its corners into a neighbour: a corner off the kept lines into any neighbour,
//   a corner inside a kept line only into the next sample of that same line (it slides along
//   its line and the line stays). Line ends and junctions, zone corners, corners on an open
//   border (the symmetry cut) never move. A merge must keep the mesh a manifold (link
//   condition), turn no triangle more than 40 degrees, and leave the merged corner within a
//   quarter of the local edge length of the new surface.
// Nothing moves off a kept line, off a flat face (a merge inside a flat part stays in its plane)
// or across a region border (a corner off the lines has all its triangles in one region).

import type { Vec3 } from "./types.ts";
import {
  dist,
  dot,
  ekey,
  len,
  minAngleOf,
  norm,
  pt,
  sub,
  triN,
} from "./seeded-util.ts";

export interface SliverResult {
  flips: number;
  merges: number;
  moves: number;
  splits: number;
  /** Triangles still under the limit. */
  left: number;
}

const TURN = Math.cos((40 * Math.PI) / 180);

/** Where a corner may move to. */
export interface SliverMoves {
  /** A corner inside a kept line, between its line neighbours a and b: points of that line. */
  along: (v: number, a: number, b: number) => Vec3[];
  /** A corner off the lines: the skin point for a wanted position (null: it does not move). */
  onSkin: (v: number, p: Vec3) => Vec3 | null;
  /** A kept edge a-b: the id of a dense vertex of its line between them (-1: none). */
  split: (a: number, b: number) => number;
}

/**
 * Mends triangles under `minAngle` in place. `T` (and `R`, `zoneTri`) lose the triangles a merge
 * removes; `kept` is updated when a line corner slides. `fixed[v]` = 1 for corners that never move.
 */
export function mendSlivers(
  P: number[],
  T: number[],
  R: number[],
  zoneTri: number[],
  kept: Set<number>,
  fixed: Uint8Array,
  minAngle: number,
  where: SliverMoves,
): SliverResult {
  const nV = P.length / 3;
  const alive: number[] = new Array(T.length / 3).fill(1);
  const vt: number[][] = Array.from({ length: nV }, () => []);
  const edgeTris = new Map<number, number[]>();
  const addTri = (t: number) => {
    for (let k = 0; k < 3; k++) {
      vt[T[t * 3 + k]].push(t);
      const key = ekey(T[t * 3 + k], T[t * 3 + ((k + 1) % 3)]);
      const l = edgeTris.get(key);
      if (l) l.push(t);
      else edgeTris.set(key, [t]);
    }
  };
  const dropTri = (t: number) => {
    for (let k = 0; k < 3; k++) {
      const v = T[t * 3 + k];
      const i = vt[v].indexOf(t);
      if (i >= 0) vt[v].splice(i, 1);
      const key = ekey(v, T[t * 3 + ((k + 1) % 3)]);
      const l = edgeTris.get(key);
      if (!l) continue;
      const j = l.indexOf(t);
      if (j >= 0) l.splice(j, 1);
      if (l.length === 0) edgeTris.delete(key);
    }
  };
  for (let t = 0; t < T.length / 3; t++) addTri(t);
  const tri = (t: number): [number, number, number] => [
    T[t * 3],
    T[t * 3 + 1],
    T[t * 3 + 2],
  ];
  const minA = (a: number, b: number, c: number) =>
    minAngleOf(pt(P, a), pt(P, b), pt(P, c));
  const triMin = (t: number) => minA(...tri(t));
  // a vertex on an open border or in a zone triangle never moves
  const locked = Uint8Array.from(fixed);
  for (const [key, ts] of edgeTris)
    if (ts.length !== 2) {
      locked[Math.floor(key / 4194304)] = 1;
      locked[key % 4194304] = 1;
    }
  for (let t = 0; t < T.length / 3; t++)
    if (zoneTri[t]) for (const v of tri(t)) locked[v] = 1;
  const keptAt = (v: number) => {
    const out: number[] = [];
    const seen = new Set<number>();
    for (const t of vt[v])
      for (const x of tri(t))
        if (x !== v && !seen.has(x)) {
          seen.add(x);
          if (kept.has(ekey(v, x))) out.push(x);
        }
    return out;
  };
  const nbrs = (v: number) => {
    const s = new Set<number>();
    for (const t of vt[v]) for (const x of tri(t)) if (x !== v) s.add(x);
    return s;
  };

  /** Smallest angle after merging v into u, or -1 when the merge is not allowed. */
  const mergeScore = (v: number, u: number): number => {
    if (locked[v]) return -1;
    const kv = keptAt(v);
    if (kv.length !== 0 && !(kv.length === 2 && kv.includes(u))) return -1;
    const both = edgeTris.get(ekey(v, u)) ?? [];
    if (both.length !== 2) return -1;
    const opp = both.map(
      (t) => tri(t).find((x) => x !== v && x !== u) as number,
    );
    if (opp[0] === opp[1]) return -1;
    const nv = nbrs(v);
    const nu = nbrs(u);
    let common = 0;
    for (const x of nv) if (nu.has(x)) common++;
    if (common !== 2) return -1;
    let worst = 180;
    let edge = 0;
    let m = 0;
    for (const t of vt[v]) {
      if (both.includes(t)) continue;
      const y = tri(t).map((x) => (x === v ? u : x)) as [
        number,
        number,
        number,
      ];
      const n0 = triN(P, ...tri(t));
      const n1 = triN(P, ...y);
      const l0 = len(n0);
      const l1 = len(n1);
      if (l1 < 1e-14 || l0 < 1e-20) return -1;
      if (dot(n0, n1) / (l0 * l1) < TURN) return -1;
      worst = Math.min(worst, minA(...y));
      for (let k = 0; k < 3; k++) {
        edge += dist(pt(P, y[k]), pt(P, y[(k + 1) % 3]));
        m++;
      }
    }
    // the merged corner stays near the new surface
    const p = pt(P, v);
    let near = Infinity;
    for (const t of vt[v]) {
      if (both.includes(t)) continue;
      const y = tri(t).map((x) => (x === v ? u : x)) as [
        number,
        number,
        number,
      ];
      const n = norm(triN(P, ...y));
      near = Math.min(near, Math.abs(dot(sub(p, pt(P, y[0])), n)));
    }
    if (m && near > 0.25 * (edge / m)) return -1;
    return worst;
  };
  const doMerge = (v: number, u: number) => {
    const kv = keptAt(v);
    for (const t of [...(edgeTris.get(ekey(v, u)) ?? [])]) {
      dropTri(t);
      alive[t] = 0;
    }
    for (const t of [...vt[v]]) {
      dropTri(t);
      for (let k = 0; k < 3; k++) if (T[t * 3 + k] === v) T[t * 3 + k] = u;
      addTri(t);
    }
    if (kv.length === 2) {
      const w = kv[0] === u ? kv[1] : kv[0];
      kept.delete(ekey(v, u));
      kept.delete(ekey(v, w));
      kept.add(ekey(u, w));
    }
  };

  /** Smallest angle round v after moving it to q, or -1. */
  const moveScore = (v: number, q: Vec3): number => {
    const old = pt(P, v);
    const before = vt[v].map((t) => triN(P, ...tri(t)));
    P[v * 3] = q[0];
    P[v * 3 + 1] = q[1];
    P[v * 3 + 2] = q[2];
    let worst = 180;
    vt[v].forEach((t, i) => {
      if (worst < 0) return;
      const n1 = triN(P, ...tri(t));
      const l0 = len(before[i]);
      const l1 = len(n1);
      if (l1 < 1e-14 || l0 < 1e-20 || dot(before[i], n1) / (l0 * l1) < TURN)
        worst = -1;
      else worst = Math.min(worst, triMin(t));
    });
    P[v * 3] = old[0];
    P[v * 3 + 1] = old[1];
    P[v * 3 + 2] = old[2];
    return worst;
  };
  /** Places v may move to: along its own line, or towards the middle of its ring on the skin. */
  const moveTargets = (v: number): Vec3[] => {
    if (locked[v]) return [];
    const kv = keptAt(v);
    if (kv.length === 2) return where.along(v, kv[0], kv[1]);
    if (kv.length !== 0) return [];
    const ring = [...nbrs(v)];
    if (ring.length < 3) return [];
    const p = pt(P, v);
    let c: Vec3 = [0, 0, 0];
    for (const x of ring) {
      const q = pt(P, x);
      c = [
        c[0] + q[0] / ring.length,
        c[1] + q[1] / ring.length,
        c[2] + q[2] / ring.length,
      ];
    }
    const out: Vec3[] = [];
    for (const f of [1, 0.6, 0.3]) {
      const q = where.onSkin(v, [
        p[0] + (c[0] - p[0]) * f,
        p[1] + (c[1] - p[1]) * f,
        p[2] + (c[2] - p[2]) * f,
      ]);
      if (q) out.push(q);
    }
    return out;
  };
  const doMove = (v: number, q: Vec3) => {
    P[v * 3] = q[0];
    P[v * 3 + 1] = q[1];
    P[v * 3 + 2] = q[2];
  };

  /** Smallest angle after flipping edge a-b, or -1. */
  const flipScore = (a: number, b: number): number => {
    const key = ekey(a, b);
    if (kept.has(key)) return -1;
    const ts = edgeTris.get(key);
    if (!ts || ts.length !== 2 || zoneTri[ts[0]] || zoneTri[ts[1]]) return -1;
    const [t1, t2] = ts;
    const c = tri(t1).find((x) => x !== a && x !== b) as number;
    const d = tri(t2).find((x) => x !== a && x !== b) as number;
    if (c === d || edgeTris.has(ekey(c, d))) return -1;
    // the old and the new edge pass close: the flip hardly changes the shape
    const gap = segGap(pt(P, a), pt(P, b), pt(P, c), pt(P, d));
    if (
      gap >
      0.12 * Math.min(dist(pt(P, a), pt(P, b)), dist(pt(P, c), pt(P, d)))
    )
      return -1;
    const o1 = orient(t1, a, b);
    // t1 runs a -> b: new triangles (a, d, c) and (d, b, c) when it does, else swapped
    const [x, y] = o1 ? [a, b] : [b, a];
    const n1 = norm(triN(P, ...tri(t1)));
    const n2 = norm(triN(P, ...tri(t2)));
    const avg = norm([n1[0] + n2[0], n1[1] + n2[1], n1[2] + n2[2]]);
    const m1 = triN(P, x, d, c);
    const m2 = triN(P, d, y, c);
    if (len(m1) < 1e-14 || len(m2) < 1e-14) return -1;
    if (dot(norm(m1), avg) < 0.3 || dot(norm(m2), avg) < 0.3) return -1;
    return Math.min(minA(x, d, c), minA(d, y, c));
  };
  const orient = (t: number, a: number, b: number) => {
    for (let k = 0; k < 3; k++)
      if (T[t * 3 + k] === a && T[t * 3 + ((k + 1) % 3)] === b) return true;
    return false;
  };
  const doFlip = (a: number, b: number) => {
    const [t1, t2] = edgeTris.get(ekey(a, b)) as number[];
    const c = tri(t1).find((x) => x !== a && x !== b) as number;
    const d = tri(t2).find((x) => x !== a && x !== b) as number;
    const [x, y] = orient(t1, a, b) ? [a, b] : [b, a];
    dropTri(t1);
    dropTri(t2);
    T[t1 * 3] = x;
    T[t1 * 3 + 1] = d;
    T[t1 * 3 + 2] = c;
    T[t2 * 3] = d;
    T[t2 * 3 + 1] = y;
    T[t2 * 3 + 2] = c;
    addTri(t1);
    addTri(t2);
  };

  let flips = 0;
  let merges = 0;
  let moves = 0;
  let splits = 0;
  /** The triangles round kept edge a-b after a split at m: [t, new corners][]. */
  const splitTris = (a: number, b: number, m: number) => {
    const out: [number, [number, number, number]][] = [];
    for (const t of edgeTris.get(ekey(a, b)) ?? []) {
      const y = tri(t);
      const i = y.indexOf(a);
      const j = y.indexOf(b);
      const o = y.find((x) => x !== a && x !== b) as number;
      // keep the winding: the edge runs y[i] -> y[j] when j follows i
      const fwd = (i + 1) % 3 === j;
      const [p, q] = fwd ? [a, b] : [b, a];
      out.push([t, [p, m, o]], [-1, [m, q, o]]);
    }
    return out;
  };
  const splitScore = (a: number, b: number, m: number): number => {
    const ts = edgeTris.get(ekey(a, b)) ?? [];
    if (ts.length !== 2 || ts.some((t) => zoneTri[t])) return -1;
    let worst = 180;
    const parts = splitTris(a, b, m);
    for (let i = 0; i < parts.length; i++) {
      const y = parts[i][1];
      const src = ts[Math.floor(i / 2)];
      const n0 = triN(P, ...tri(src));
      const n1 = triN(P, ...y);
      const l1 = len(n1);
      if (l1 < 1e-14 || dot(n0, n1) / (len(n0) * l1) < TURN) return -1;
      worst = Math.min(worst, minA(...y));
    }
    return worst;
  };
  const doSplit = (a: number, b: number, m: number) => {
    const parts = splitTris(a, b, m);
    for (let i = 0; i < parts.length; i += 2) {
      const t = parts[i][0];
      dropTri(t);
      const [x, y, z] = parts[i][1];
      T[t * 3] = x;
      T[t * 3 + 1] = y;
      T[t * 3 + 2] = z;
      addTri(t);
      const u = T.length / 3;
      T.push(...parts[i + 1][1]);
      R.push(R[t]);
      zoneTri.push(0);
      alive.push(1);
      addTri(u);
    }
    kept.delete(ekey(a, b));
    kept.add(ekey(a, m));
    kept.add(ekey(m, b));
  };
  for (let round = 0; round < 8; round++) {
    const bad: number[] = [];
    for (let t = 0; t < T.length / 3; t++)
      if (alive[t] && triMin(t) < minAngle) bad.push(t);
    if (!bad.length) break;
    bad.sort((p, q) => triMin(p) - triMin(q));
    let moved = 0;
    for (const t of bad) {
      if (!alive[t]) continue;
      const before = triMin(t);
      if (before >= minAngle) continue;
      // the smallest angle of the neighbourhood now, for the comparison
      const v3 = tri(t);
      let localNow = 180;
      for (const v of v3)
        for (const s of vt[v]) localNow = Math.min(localNow, triMin(s));
      let best = localNow + 0.5;
      let act: (() => void) | null = null;
      let kind: "flip" | "merge" | "move" | "split" = "flip";
      for (let k = 0; k < 3; k++) {
        const a = v3[k];
        const b = v3[(k + 1) % 3];
        const f = flipScore(a, b);
        if (f > best) {
          best = f;
          act = () => doFlip(a, b);
          kind = "flip";
        }
      }
      for (const v of v3)
        for (const u of nbrs(v)) {
          const sc = mergeScore(v, u);
          if (sc > best) {
            best = sc;
            act = () => doMerge(v, u);
            kind = "merge";
          }
        }
      // moves: the corners of the sliver and their free neighbours
      const movers = new Set<number>(v3);
      for (const v of v3) for (const u of nbrs(v)) movers.add(u);
      for (const v of movers)
        for (const q of moveTargets(v)) {
          const sc = moveScore(v, q);
          if (sc < 0) continue;
          // the whole neighbourhood of the sliver must not get worse than the sliver was
          let ok = sc > best;
          if (ok) {
            const old = pt(P, v);
            doMove(v, q);
            for (const x of v3)
              for (const s of vt[x]) if (triMin(s) <= localNow) ok = false;
            doMove(v, old);
          }
          if (ok) {
            best = sc;
            act = () => doMove(v, q);
            kind = "move";
          }
        }
      // split: a kept edge opposite the wide angle gets a sample of its own line in the middle
      for (let k = 0; k < 3; k++) {
        const a = v3[k];
        const b = v3[(k + 1) % 3];
        if (!kept.has(ekey(a, b))) continue;
        const m = where.split(a, b);
        if (m < 0 || vt[m].length) continue;
        const sc = splitScore(a, b, m);
        if (sc > best) {
          best = sc;
          act = () => doSplit(a, b, m);
          kind = "split";
        }
      }
      if (act) {
        act();
        if (kind === "flip") flips++;
        else if (kind === "merge") merges++;
        else if (kind === "split") splits++;
        else moves++;
        moved++;
      }
    }
    if (!moved) break;
  }
  // compact: drop merged triangles
  let left = 0;
  const keepT: number[] = [];
  const keepR: number[] = [];
  const keepZ: number[] = [];
  for (let t = 0; t < alive.length; t++) {
    if (!alive[t]) continue;
    keepT.push(T[t * 3], T[t * 3 + 1], T[t * 3 + 2]);
    keepR.push(R[t]);
    keepZ.push(zoneTri[t]);
    if (triMin(t) < minAngle) left++;
  }
  // copied by loop: a spread of one argument per triangle overflows the stack on a large mesh
  T.length = 0;
  for (const v of keepT) T.push(v);
  R.length = 0;
  for (const v of keepR) R.push(v);
  zoneTri.length = 0;
  for (const v of keepZ) zoneTri.push(v);
  return { flips, merges, moves, splits, left };
}

/** Distance between segments pq and rs. */
function segGap(p: Vec3, q: Vec3, r: Vec3, s: Vec3): number {
  const d1 = sub(q, p);
  const d2 = sub(s, r);
  const w = sub(p, r);
  const a = dot(d1, d1);
  const e = dot(d2, d2);
  const f = dot(d2, w);
  let sN: number;
  let tN: number;
  if (a < 1e-30 || e < 1e-30) return dist(p, r);
  const b = dot(d1, d2);
  const c = dot(d1, w);
  const den = a * e - b * b;
  sN = den > 1e-30 ? (b * f - c * e) / den : 0;
  sN = Math.max(0, Math.min(1, sN));
  tN = (b * sN + f) / e;
  if (tN < 0) {
    tN = 0;
    sN = Math.max(0, Math.min(1, -c / a));
  } else if (tN > 1) {
    tN = 1;
    sN = Math.max(0, Math.min(1, (b - c) / a));
  }
  const cp: Vec3 = [p[0] + d1[0] * sN, p[1] + d1[1] * sN, p[2] + d1[2] * sN];
  const cq: Vec3 = [r[0] + d2[0] * tN, r[1] + d2[1] * tN, r[2] + d2[2] * tN];
  return dist(cp, cq);
}
