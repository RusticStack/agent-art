// Cloth that hangs: the shell's own smooth form, its own even faceting, and a settle step.
//
// `smoothShell` takes the body's facets out of an offset shell (a Taubin pass keeps the volume and
// the stated folds, the body is never entered). `evenFacets` moves vertices along the surface so the
// piece's triangles have even sizes (its own faceting, not the body's). `settle` lets the built
// cloth fall: gravity on every vertex not held, edge lengths kept (cloth does not stretch; it may
// gather up to a stated share), collision with the body and the layers under it with friction, a
// little bending stiffness. Deterministic: fixed iteration count, fixed order, no random numbers.
import type { V3 } from "../../rig/math.ts";
import type { WearBody } from "./body.ts";
import { dot3, len3, scale3, sub3 } from "./body.ts";
import { corner } from "./anchor.ts";
import { bodyDistance, surfaceNormals, vertexNeighbours } from "./soft.ts";

/** Unique edges of a face list. */
export function edgeList(F: ArrayLike<number>): [number, number][] {
  const seen = new Set<string>();
  const out: [number, number][] = [];
  for (let f = 0; f < F.length / 3; f++)
    for (let k = 0; k < 3; k++) {
      const a = F[3 * f + k],
        b = F[3 * f + ((k + 1) % 3)];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push([a, b]);
    }
  return out;
}

/**
 * Taubin smoothing (shrink then inflate) of the vertices not `fixed`; `keep` runs after each
 * pass (the body-collision floor). Takes the body's facets out without losing volume.
 */
export function smoothShell(
  P: Float64Array,
  F: ArrayLike<number>,
  nv: number,
  passes: number,
  fixed: Uint8Array,
  keep: () => void,
  nb: number[][] = vertexNeighbours(F, nv),
): void {
  const step = (lam: number) => {
    const Q = Float64Array.from(P);
    for (let v = 0; v < nv; v++) {
      if (fixed[v] || !nb[v].length) continue;
      for (let k = 0; k < 3; k++) {
        let m = 0;
        for (const u of nb[v]) m += P[3 * u + k];
        m /= nb[v].length;
        Q[3 * v + k] = P[3 * v + k] + lam * (m - P[3 * v + k]);
      }
    }
    P.set(Q);
  };
  for (let i = 0; i < passes; i++) {
    step(0.55);
    step(-0.58);
    keep();
  }
}

/**
 * Even facets: each free vertex moves along its tangent plane toward the mean of its neighbours
 * (no move along the normal, so the form stays); triangles even out to the piece's own size.
 */
export function evenFacets(
  P: Float64Array,
  F: ArrayLike<number>,
  nv: number,
  passes: number,
  fixed: Uint8Array,
  nb: number[][] = vertexNeighbours(F, nv),
): void {
  for (let i = 0; i < passes; i++) {
    const N = surfaceNormals(P, F, nv);
    const Q = Float64Array.from(P);
    for (let v = 0; v < nv; v++) {
      if (fixed[v] || nb[v].length < 3) continue;
      const m: V3 = [0, 0, 0];
      for (const u of nb[v])
        for (let k = 0; k < 3; k++) m[k] += P[3 * u + k] / nb[v].length;
      const d = sub3(m, corner(P, v));
      const n = corner(N, v);
      const t = sub3(d, scale3(n, dot3(d, n)));
      for (let k = 0; k < 3; k++) Q[3 * v + k] = P[3 * v + k] + 0.5 * t[k];
    }
    P.set(Q);
  }
}

/**
 * Hollows filled: the vertices in `on` are pulled toward the mean of their neighbours like a
 * membrane under tension, and `floor` (run after each pass) holds them off the body; the surface
 * spans the dips (between toes, under the arch, at the ankle) and becomes a calm form with its own
 * large planes instead of the body's small ones (a boot's last, a mitten). `passes` rounds.
 */
export function fillHollows(
  P: Float64Array,
  F: ArrayLike<number>,
  nv: number,
  passes: number,
  on: Uint8Array,
  floor: () => void,
  nb: number[][] = vertexNeighbours(F, nv),
): void {
  for (let i = 0; i < passes; i++) {
    const Q = Float64Array.from(P);
    for (let v = 0; v < nv; v++) {
      if (!on[v] || nb[v].length < 3) continue;
      for (let k = 0; k < 3; k++) {
        let m = 0;
        for (const u of nb[v]) m += P[3 * u + k];
        m /= nb[v].length;
        Q[3 * v + k] = P[3 * v + k] + 0.6 * (m - P[3 * v + k]);
      }
    }
    P.set(Q);
    floor();
  }
}

export interface SettleSpec {
  /** Iterations (default 40). */
  iterations?: number;
  /** Fall per iteration, metres (default 0.002). */
  gravity?: number;
  /** Share of the sideways slide kept while touching (default 0.3: friction 0.7). */
  slide?: number;
  /** Share an edge may shorten before it resists: gathering room (default 0.04). */
  gather?: number;
  /** Bending: share of the neighbour mean taken per iteration (default 0.12). */
  bend?: number;
  /** Cut names whose bands are held where they are (a waistband, a collar, a cloak's neck). */
  hold?: string[];
  /** Farthest a point may move from where it was built, metres (default 0.05). */
  reach?: number;
}

export interface SettleResult {
  /** Largest move of a vertex from where it started, metres. */
  moved: number;
  /** Mean move, metres. */
  mean: number;
  /** Vertices touching the body (or the layers under it) at the end. */
  touching: number;
  ms: number;
}

/**
 * Lets a built shell fall onto the body: `want[v]` is how far vertex v must stay off the body
 * (layers under it, clearance floor and thickness); `held[v]` 1 holds it where it is. Vertices
 * for which `ignore(v, leaf)` (the leaf region of its nearest body face) is true do not collide
 * there (a cloak's hang past the arms). Edits P in place.
 */
export function settle(
  body: WearBody,
  P: Float64Array,
  F: ArrayLike<number>,
  nv: number,
  want: Float64Array,
  held: Uint8Array,
  spec: SettleSpec = {},
  ignore: ((v: number, leaf: number) => boolean) | null = null,
): SettleResult {
  const t0 = performance.now();
  const its = spec.iterations ?? 40;
  const g = spec.gravity ?? 0.002;
  const slide = spec.slide ?? 0.3;
  const gather = spec.gather ?? 0.04;
  const bend = spec.bend ?? 0.12;
  const E = edgeList(F);
  const L = E.map(([a, b]) => len3(sub3(corner(P, a), corner(P, b))));
  const nb = vertexNeighbours(F, nv);
  const start = Float64Array.from(P);
  const touch = new Uint8Array(nv);
  const reach = spec.reach ?? 0.05;
  // tethers: a point never gets farther from the nearest held point than it was built (the cloth
  // cannot slide off its support however few the length passes), nor farther than `reach` from
  // where it was built
  const heldList: number[] = [];
  for (let v = 0; v < nv; v++) if (held[v]) heldList.push(v);
  const tether = new Int32Array(nv).fill(-1);
  const tetherLen = new Float64Array(nv);
  if (heldList.length)
    for (let v = 0; v < nv; v++) {
      if (held[v]) continue;
      let best = -1,
        bd = Infinity;
      for (const h of heldList) {
        const d = len3(sub3(corner(P, v), corner(P, h)));
        if (d < bd) ((bd = d), (best = h));
      }
      tether[v] = best;
      tetherLen[v] = bd;
    }
  const clampTethers = () => {
    for (let v = 0; v < nv; v++) {
      if (held[v]) continue;
      const h = tether[v];
      for (const [o, L0] of h >= 0
        ? ([
            [corner(P, h), tetherLen[v]],
            [corner(start, v), reach],
          ] as [V3, number][])
        : ([[corner(start, v), reach]] as [V3, number][])) {
        const d = sub3(corner(P, v), o);
        const l = len3(d);
        if (l > L0)
          for (let k = 0; k < 3; k++) P[3 * v + k] = o[k] + (d[k] * L0) / l;
      }
    }
  };
  for (let it = 0; it < its; it++) {
    const prev = Float64Array.from(P);
    for (let v = 0; v < nv; v++) if (!held[v]) P[3 * v + 1] -= g;
    clampTethers();
    // lengths: stretch resisted fully, shortening past the gather room resisted
    for (let pass = 0; pass < 4; pass++)
      for (let e = 0; e < E.length; e++) {
        const [a, b] = E[e];
        const ha = held[a],
          hb = held[b];
        if (ha && hb) continue;
        const d = sub3(corner(P, b), corner(P, a));
        const l = len3(d) || 1e-9;
        let target = l;
        if (l > L[e]) target = L[e];
        else if (l < L[e] * (1 - gather)) target = L[e] * (1 - gather);
        else continue;
        const c = (l - target) / l;
        const wa = ha ? 0 : hb ? 1 : 0.5,
          wb = hb ? 0 : ha ? 1 : 0.5;
        for (let k = 0; k < 3; k++) {
          P[3 * a + k] += d[k] * c * wa;
          P[3 * b + k] -= d[k] * c * wb;
        }
      }
    // bending: a little of the neighbour mean
    if (bend > 0) {
      const Q = Float64Array.from(P);
      for (let v = 0; v < nv; v++) {
        if (held[v] || nb[v].length < 3) continue;
        for (let k = 0; k < 3; k++) {
          let m = 0;
          for (const u of nb[v]) m += P[3 * u + k];
          Q[3 * v + k] += bend * (m / nb[v].length - P[3 * v + k]);
        }
      }
      P.set(Q);
    }
    // collision with friction
    touch.fill(0);
    for (let v = 0; v < nv; v++) {
      if (held[v]) continue;
      const q = corner(P, v);
      const r = bodyDistance(body, q);
      if (r.tri < 0 || r.d >= want[v] + 0.002) continue;
      if (ignore && ignore(v, body.leafOfFace[r.tri])) continue;
      touch[v] = 1;
      if (r.d < want[v])
        for (let k = 0; k < 3; k++) P[3 * v + k] += r.n[k] * (want[v] - r.d);
      // friction: the move along the body this iteration is cut down
      const m = sub3(corner(P, v), corner(prev, v));
      const t = sub3(m, scale3(r.n, dot3(m, r.n)));
      for (let k = 0; k < 3; k++) P[3 * v + k] -= t[k] * (1 - slide);
    }
  }
  let moved = 0,
    sum = 0,
    touching = 0;
  for (let v = 0; v < nv; v++) {
    const d = len3(sub3(corner(P, v), corner(start, v)));
    moved = Math.max(moved, d);
    sum += d;
    touching += touch[v];
  }
  return {
    moved,
    mean: sum / (nv || 1),
    touching,
    ms: Math.round(performance.now() - t0),
  };
}
