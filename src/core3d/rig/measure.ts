// Measures of a bend: how many triangle pairs cross (the kernel's self-intersection count) and
// how much the closed body's volume changed, with where the crossings are. Used to choose between
// weight routes and to show what a corrective shape fixed.

import type { V3 } from "./math.ts";
import type { TriMesh } from "./geom.ts";
import { makeMesh } from "../kernel/mesh/types.ts";
import { checkMesh } from "../kernel/mesh/validity.ts";
import { rApply } from "./math.ts";
import type { Skeleton } from "./skeleton.ts";
import { boneIndex, segmentPoint } from "./skeleton.ts";
import type { Weights } from "./weights.ts";
import { shareOf } from "./weights.ts";
import type { Posed } from "./pose.ts";

/** Signed volume of a closed triangle mesh, cubic metres. */
export function meshVolume(m: TriMesh): number {
  const P = m.positions,
    T = m.triangles;
  let v = 0;
  for (let t = 0; t < T.length; t += 3) {
    const a = 3 * T[t],
      b = 3 * T[t + 1],
      c = 3 * T[t + 2];
    v +=
      P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) -
      P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) +
      P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c]);
  }
  return v / 6;
}

export interface Crossings {
  /** Triangle pairs that cross. */
  count: number;
  /** Triangles in a crossing (ids). */
  triangles: Set<number>;
  /** Where the first few are, metres. */
  at: V3[];
  /** The crossing pairs (triangle ids). */
  pairs: [number, number][];
}

/** The self-crossings of a posed mesh (the kernel's check). */
export function crossings(
  positions: ArrayLike<number>,
  triangles: ArrayLike<number>,
): Crossings {
  const r = checkMesh(
    makeMesh({
      positions: Float64Array.from(positions),
      triangles: Uint32Array.from(triangles),
    }),
    { listLimit: 100000 },
  );
  const tris = new Set<number>();
  const at: V3[] = [];
  const pairs: [number, number][] = [];
  for (const f of r.faults)
    if (f.kind === "self-intersection") {
      for (const t of f.triangles) tris.add(t);
      if (f.triangles.length === 2)
        pairs.push([f.triangles[0], f.triangles[1]]);
      if (at.length < 4) at.push(f.at as V3);
    }
  return { count: r.counts["self-intersection"], triangles: tris, at, pairs };
}

/**
 * Pushes crossing flesh apart in a posed shape: for each crossing pair, the corners of one
 * triangle that lie behind the other's plane (inside the body there) move out along its normal,
 * half the depth each side plus `gap`; the moves spread to the next ring of neighbours; repeat.
 * Only vertices `movable` allows move. Returns the new positions and the crossings left.
 */
export function resolveContacts(
  positions: ArrayLike<number>,
  triangles: ArrayLike<number>,
  opts: {
    gap?: number;
    iterations?: number;
    movable?: (v: number) => boolean;
    neighbours?: Int32Array[];
  } = {},
): { positions: Float64Array; before: number; after: number; moved: number } {
  const P = Float64Array.from(positions);
  const T = triangles;
  const gap = opts.gap ?? 0.001;
  const nb = opts.neighbours;
  const ok = opts.movable ?? (() => true);
  let c = crossings(P, T);
  const before = c.count;
  const touched = new Set<number>();
  let step = 1;
  const reachOf = (t: number) => {
    let l = 0;
    for (let k = 0; k < 3; k++) {
      const a = T[3 * t + k],
        b = T[3 * t + ((k + 1) % 3)];
      l = Math.max(
        l,
        Math.hypot(
          P[3 * a] - P[3 * b],
          P[3 * a + 1] - P[3 * b + 1],
          P[3 * a + 2] - P[3 * b + 2],
        ),
      );
    }
    return 0.6 * l;
  };
  for (
    let it = 0;
    it < (opts.iterations ?? 30) && c.count && step > 0.1;
    it++
  ) {
    const acc = new Float64Array(P.length);
    const n = new Float64Array(P.length / 3);
    const corner = (t: number, k: number): V3 => {
      const v = T[3 * t + k];
      return [P[3 * v], P[3 * v + 1], P[3 * v + 2]];
    };
    const normal = (t: number): V3 => {
      const a = corner(t, 0),
        b = corner(t, 1),
        cc = corner(t, 2);
      const u: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const w: V3 = [cc[0] - a[0], cc[1] - a[1], cc[2] - a[2]];
      const x: V3 = [
        u[1] * w[2] - u[2] * w[1],
        u[2] * w[0] - u[0] * w[2],
        u[0] * w[1] - u[1] * w[0],
      ];
      const l = Math.hypot(x[0], x[1], x[2]) || 1;
      return [x[0] / l, x[1] / l, x[2] / l];
    };
    const push = (t: number, by: number) => {
      const nn = normal(by);
      const a = corner(by, 0);
      const shared = new Set([T[3 * by], T[3 * by + 1], T[3 * by + 2]]);
      for (let k = 0; k < 3; k++) {
        const v = T[3 * t + k];
        if (shared.has(v) || !ok(v)) continue;
        const d =
          (P[3 * v] - a[0]) * nn[0] +
          (P[3 * v + 1] - a[1]) * nn[1] +
          (P[3 * v + 2] - a[2]) * nn[2];
        // only a corner just behind the plane is inside the other flesh; a corner far behind it is
        // somewhere else on the body
        if (d >= gap || d < -reachOf(by)) continue;
        const m = Math.min(0.004, (gap - d) * 0.6) * step;
        for (let q = 0; q < 3; q++) acc[3 * v + q] += nn[q] * m;
        n[v]++;
      }
    };
    for (const [a, b] of c.pairs) {
      push(a, b);
      push(b, a);
    }
    const D = new Float64Array(P.length);
    for (let v = 0; v < n.length; v++)
      if (n[v])
        for (let q = 0; q < 3; q++) D[3 * v + q] = acc[3 * v + q] / n[v];
    // spread half of each move to the neighbours that did not move
    if (nb)
      for (let v = 0; v < n.length; v++) {
        if (n[v] || !ok(v)) continue;
        let s0 = 0;
        const s: V3 = [0, 0, 0];
        for (const u of nb[v])
          if (n[u]) {
            s0++;
            for (let q = 0; q < 3; q++) s[q] += D[3 * u + q];
          }
        if (s0) for (let q = 0; q < 3; q++) D[3 * v + q] = (0.5 * s[q]) / s0;
      }
    const keep = Float64Array.from(P);
    for (let v = 0; v < n.length; v++)
      if (D[3 * v] || D[3 * v + 1] || D[3 * v + 2])
        for (let q = 0; q < 3; q++) P[3 * v + q] += D[3 * v + q];
    const next = crossings(P, T);
    if (next.count > c.count) {
      // worse: undo and take smaller steps
      P.set(keep);
      step /= 2;
      continue;
    }
    for (let v = 0; v < n.length; v++)
      if (D[3 * v] || D[3 * v + 1] || D[3 * v + 2]) touched.add(v);
    c = next;
  }
  return { positions: P, before, after: c.count, moved: touched.size };
}

/**
 * Unfolds a crease that pushing cannot reach (deep corners of large triangles folded through each
 * other in a groin or an elbow pit): the corners of the crossing triangles, and `ring` rings of
 * neighbours round them, move part way toward their neighbours' mean, a pass at a time, kept only
 * while the crossings go down. Only vertices `movable` allows move.
 */
export function relaxCrossings(
  positions: ArrayLike<number>,
  triangles: ArrayLike<number>,
  opts: {
    neighbours: Int32Array[];
    movable?: (v: number) => boolean;
    passes?: number;
    ring?: number;
    rate?: number;
  },
): { positions: Float64Array; before: number; after: number; moved: number } {
  const P = Float64Array.from(positions);
  const T = triangles;
  const nb = opts.neighbours;
  const ok = opts.movable ?? (() => true);
  const rate = opts.rate ?? 0.5;
  let c = crossings(P, T);
  const before = c.count;
  const touched = new Set<number>();
  let best = Float64Array.from(P),
    bestCount = c.count,
    still = 0;
  for (let it = 0; it < (opts.passes ?? 12) && c.count; it++) {
    let set = new Set<number>();
    for (const t of c.triangles)
      for (let k = 0; k < 3; k++) set.add(T[3 * t + k]);
    for (let r = 0; r < (opts.ring ?? 1); r++) {
      const grow = new Set(set);
      for (const v of set) for (const u of nb[v]) grow.add(u);
      set = grow;
    }
    const next = Float64Array.from(P);
    for (const v of set) {
      if (!ok(v) || !nb[v].length) continue;
      const m = [0, 0, 0];
      for (const u of nb[v]) for (let q = 0; q < 3; q++) m[q] += P[3 * u + q];
      for (let q = 0; q < 3; q++)
        next[3 * v + q] += rate * (m[q] / nb[v].length - P[3 * v + q]);
    }
    const cn = crossings(next, T);
    // a pass that adds crossings ends it; one that holds the count may open the next (three)
    if (cn.count > c.count) break;
    for (const v of set) if (ok(v)) touched.add(v);
    P.set(next);
    c = cn;
    if (c.count < bestCount) {
      best = Float64Array.from(P);
      bestCount = c.count;
      still = 0;
    } else if (++still >= 3) break;
  }
  return { positions: best, before, after: bestCount, moved: touched.size };
}

/**
 * Thickness kept at a joint: over the vertices with at least 0.1 share on both the joint's bone
 * and its parent, the mean (and the least) of the posed distance to the two posed bones over the
 * rest distance to the two rest bones. 1 is kept, under 1 thinner.
 */
export function thicknessKept(
  rest: TriMesh,
  sk: Skeleton,
  w: Weights,
  posed: Posed,
  positions: ArrayLike<number>,
  joint: string,
): { mean: number; least: number; vertices: number } {
  const ib = boneIndex(sk, joint, "thickness");
  const ia = sk.bones[ib].parent;
  if (ia < 0)
    throw new Error(
      `thickness: ${joint} has no parent; name the lower bone of a joint, e.g. "forearm.L"`,
    );
  const end = (i: number) => ({
    h: posed.world[i].t,
    t: rApply(posed.world[i], [0, sk.bones[i].length, 0]),
  });
  const ea = end(ia),
    eb = end(ib);
  const R = rest.positions;
  let s = 0,
    n = 0,
    lo = Infinity;
  for (let v = 0; v < R.length / 3; v++) {
    if (shareOf(w, v, ia) < 0.1 || shareOf(w, v, ib) < 0.1) continue;
    const p0: V3 = [R[3 * v], R[3 * v + 1], R[3 * v + 2]];
    const p: V3 = [
      positions[3 * v],
      positions[3 * v + 1],
      positions[3 * v + 2],
    ];
    const d0 = Math.min(
      segmentPoint(p0, sk.bones[ia].head, sk.bones[ia].tail).d,
      segmentPoint(p0, sk.bones[ib].head, sk.bones[ib].tail).d,
    );
    if (d0 < 1e-4) continue;
    const d1 = Math.min(
      segmentPoint(p, ea.h, ea.t).d,
      segmentPoint(p, eb.h, eb.t).d,
    );
    s += d1 / d0;
    lo = Math.min(lo, d1 / d0);
    n++;
  }
  return { mean: n ? s / n : 1, least: n ? lo : 1, vertices: n };
}

/** Crossings and volume change of a posed shape against the rest shape. */
export function bendMeasure(
  rest: TriMesh,
  posedPositions: ArrayLike<number>,
): { crossings: Crossings; volume: number; volumeChange: number } {
  const v0 = meshVolume(rest);
  const v1 = meshVolume({
    positions: posedPositions,
    triangles: rest.triangles,
  });
  return {
    crossings: crossings(posedPositions, rest.triangles),
    volume: v1,
    volumeChange: (v1 - v0) / v0,
  };
}

/** One line: crossings and volume change, e.g. "3 crossings, volume -0.21 % (-92 cm³)". */
export function measureLine(
  rest: TriMesh,
  m: { crossings: Crossings; volume: number; volumeChange: number },
): string {
  const v0 = meshVolume(rest);
  const cm3 = (m.volume - v0) * 1e6;
  return `${m.crossings.count} crossings, volume ${m.volumeChange >= 0 ? "+" : ""}${(m.volumeChange * 100).toFixed(2)} % (${cm3 >= 0 ? "+" : ""}${cm3.toFixed(0)} cm³)`;
}
