// Automatic skin weights by heat spread over the surface from each bone (after Baran and Popovic
// 2007, the P0.8 proof), with the proof's weaknesses fixed:
// - gap rule: a bone's weight is kept only on vertices whose own bone is that bone or a skeleton
//   neighbour of it (parent, child, through bones that take no skin), so heat no longer crosses
//   the crotch from thigh to thigh or the armpit from upper arm to chest;
// - reach rule: a bone's weight fades to 0 over one limb radius (its own vertices' median
//   distance to it, times `reach`) of surface distance beyond the vertices it owns, so the thigh no
//   longer weighs on the torso up to the waist and a blend zone is about as wide as the limb;
// - a vertex that sees no bone (inside a fold) takes its nearest bone instead of no heat;
// - the humanoid set gives the spine three bones and the shoulder a clavicle (`humanoid.ts`).
// At most four bones per vertex, shares under `floor` dropped, the rest normalised.

import type { V3 } from "./math.ts";
import { add, norm, scl, sub } from "./math.ts";
import type { TriMesh } from "./geom.ts";
import {
  TriTree,
  cg,
  cotan,
  edgeDistance,
  neighbours,
  vcount,
  vtx,
} from "./geom.ts";
import type { Skeleton } from "./skeleton.ts";
import { segmentPoint } from "./skeleton.ts";

export const INFLUENCES = 4;

/** Four (bone, share) pairs per vertex; bone -1 is empty. Bones index the skeleton. */
export interface Weights {
  joints: Int16Array;
  shares: Float64Array;
}

export interface AutoWeightsOptions {
  /** "heat" (default) or "nearest" (each vertex wholly to its nearest bone, for comparison). */
  method?: "heat" | "nearest";
  /** Gap rule on (default) or off. */
  gap?: boolean;
  /** Blend reach in limb radii (default 1; 0 turns the reach rule off). */
  reach?: number;
  /** Shares under this are dropped (default 0.01). */
  floor?: number;
  /** A vertex is unclear when its largest share is under this (default 0.45). */
  unclear?: number;
}

export interface UnclearPlace {
  bones: string;
  vertices: number;
  centre: V3;
}

export interface AutoWeightsResult {
  weights: Weights;
  reply: string;
  /** Vertices that see no bone (took their nearest). */
  blind: number;
  unclear: UnclearPlace[];
  /** Mean bones per vertex. */
  influences: number;
  ms: number;
}

const r3 = (v: V3): V3 => v.map((x) => Math.round(x * 1000) / 1000) as V3;

/** Top four, floor dropped, normalised. A vertex with nothing takes `fallback`. */
export function packWeights(
  dense: Float64Array[],
  nv: number,
  floor = 0.01,
  fallback?: Int32Array,
): Weights {
  const joints = new Int16Array(nv * INFLUENCES).fill(-1);
  const shares = new Float64Array(nv * INFLUENCES);
  const B = dense.length;
  const top: [number, number][] = [];
  for (let v = 0; v < nv; v++) {
    top.length = 0;
    for (let b = 0; b < B; b++) {
      const x = dense[b][v];
      if (x > 0) top.push([b, x]);
    }
    top.sort((a, c) => c[1] - a[1] || a[0] - c[0]);
    let list = top.slice(0, INFLUENCES);
    const s0 = list.reduce((a, x) => a + x[1], 0);
    list = list.filter((x) => x[1] / (s0 || 1) >= floor);
    if (!list.length) {
      const f = fallback ? fallback[v] : -1;
      if (f >= 0) list = [[f, 1]];
      else continue;
    }
    const s = list.reduce((a, x) => a + x[1], 0);
    list.forEach(([b, x], k) => {
      joints[v * INFLUENCES + k] = b;
      shares[v * INFLUENCES + k] = x / s;
    });
  }
  return { joints, shares };
}

/** One column per bone. */
export function denseOf(w: Weights, nv: number, bones: number): Float64Array[] {
  const d = Array.from({ length: bones }, () => new Float64Array(nv));
  for (let v = 0; v < nv; v++)
    for (let k = 0; k < INFLUENCES; k++) {
      const b = w.joints[v * INFLUENCES + k];
      if (b >= 0) d[b][v] += w.shares[v * INFLUENCES + k];
    }
  return d;
}

/** Each bone's skeleton neighbours that take skin (through bones that take none). */
export function deformNeighbours(sk: Skeleton): Set<number>[] {
  const B = sk.bones.length;
  const up = (i: number): number => {
    let p = sk.bones[i].parent;
    while (p >= 0 && !sk.bones[p].deform) p = sk.bones[p].parent;
    return p;
  };
  const out = Array.from({ length: B }, (_, i) => new Set<number>([i]));
  for (let i = 0; i < B; i++) {
    if (!sk.bones[i].deform) continue;
    const p = up(i);
    if (p >= 0) {
      out[i].add(p);
      out[p].add(i);
    }
  }
  return out;
}

/** Each vertex's nearest bone it can see (a ray to the bone stays inside), or its nearest at all. */
export function nearestBones(
  m: TriMesh,
  sk: Skeleton,
  tree?: TriTree,
): { bone: Int32Array; d: Float64Array; blind: Uint8Array; ties: Int32Array } {
  const nv = vcount(m);
  const deform = sk.bones.filter((b) => b.deform);
  const bone = new Int32Array(nv).fill(-1),
    ties = new Int32Array(nv).fill(-1);
  const d = new Float64Array(nv);
  const blind = new Uint8Array(nv);
  const t = tree ?? new TriTree(m);
  for (let v = 0; v < nv; v++) {
    const p = vtx(m, v);
    const cand = deform
      .map((b) => ({ i: b.index, ...segmentPoint(p, b.head, b.tail) }))
      .sort((a, b) => a.d - b.d || a.i - b.i);
    let found = -1;
    for (let c = 0; c < cand.length && c < 8; c++) {
      const x = cand[c];
      // a visible bone much farther than the nearest is no owner: the nearest is hidden by a fold
      if (x.d > 1.5 * cand[0].d) break;
      const dir = norm(sub(x.q, p));
      // hits in the first 3 mm (or 5 % of the way) are the surface's own ripples, not a wall
      const skip = Math.min(0.003, 0.05 * x.d);
      const o = add(p, scl(dir, skip));
      if (!t.anyHit(o, dir, x.d * 0.99 - skip)) {
        found = c;
        break;
      }
    }
    if (found < 0) {
      blind[v] = 1;
      found = 0;
    }
    bone[v] = cand[found].i;
    d[v] = cand[found].d;
    const tie = cand.find((x, k) => k !== found && x.d <= cand[found].d * 1.01);
    if (tie) ties[v] = tie.i;
  }
  return { bone, d, blind, ties };
}

/** Automatic weights for a closed (or nearly closed) triangle mesh. */
export function autoWeights(
  m: TriMesh,
  sk: Skeleton,
  opts: AutoWeightsOptions = {},
): AutoWeightsResult {
  const t0 = performance.now();
  const nv = vcount(m);
  const B = sk.bones.length;
  if (!sk.bones.some((b) => b.deform))
    throw new Error(
      "weights: no bone takes skin (every bone is deform: false)",
    );
  const floor = opts.floor ?? 0.01;
  const tree = new TriTree(m);
  const near = nearestBones(m, sk, tree);
  const method = opts.method ?? "heat";
  let dense: Float64Array[];
  let iterations = 0;
  if (method === "nearest") {
    dense = Array.from({ length: B }, () => new Float64Array(nv));
    for (let v = 0; v < nv; v++) dense[near.bone[v]][v] = 1;
  } else if (method === "heat") {
    const { L, area } = cotan(m);
    const H = new Float64Array(nv);
    const P = Array.from({ length: B }, () => new Float64Array(nv));
    for (let v = 0; v < nv; v++) {
      const dd = Math.max(near.d[v], 1e-4);
      H[v] = 1 / (dd * dd);
      if (near.ties[v] >= 0) {
        P[near.bone[v]][v] = 0.5;
        P[near.ties[v]][v] = 0.5;
      } else P[near.bone[v]][v] = 1;
    }
    for (let v = 0; v < nv; v++) L.add(v, v, area[v] * H[v]);
    const A = L.compile();
    dense = P.map((p, b) => {
      if (!sk.bones[b].deform || !p.some((x) => x > 0))
        return new Float64Array(nv);
      const rhs = new Float64Array(nv);
      for (let v = 0; v < nv; v++) rhs[v] = area[v] * H[v] * p[v];
      const r = cg(A, rhs, p, 1e-8, 3000);
      iterations += r.iterations;
      for (let v = 0; v < nv; v++) r.x[v] = Math.max(0, Math.min(1, r.x[v]));
      return r.x;
    });
  } else
    throw new Error(
      `weights: method "${String(method)}" is unknown; use "heat" or "nearest"`,
    );

  const nb = neighbours(m);
  if (method === "heat" && opts.gap !== false) {
    const adj = deformNeighbours(sk);
    for (let v = 0; v < nv; v++) {
      const own = adj[near.bone[v]];
      const tie = near.ties[v] >= 0 ? adj[near.ties[v]] : null;
      for (let b = 0; b < B; b++)
        if (dense[b][v] > 0 && !own.has(b) && !tie?.has(b)) dense[b][v] = 0;
    }
  }
  const reach = opts.reach ?? 1;
  if (method === "heat" && reach > 0) {
    for (let b = 0; b < B; b++) {
      const seeds = new Map<number, number>();
      const ds: number[] = [];
      for (let v = 0; v < nv; v++)
        if (near.bone[v] === b) {
          seeds.set(v, 0);
          ds.push(near.d[v]);
        }
      if (!seeds.size) continue;
      ds.sort((a, c) => a - c);
      const radius = ds[ds.length >> 1];
      const span = Math.max(1e-4, reach * radius);
      const g = edgeDistance(m, nb, seeds, span * 1.01);
      const col = dense[b];
      for (let v = 0; v < nv; v++) {
        if (!(col[v] > 0) || g[v] === 0) continue;
        const s = Math.max(0, 1 - g[v] / span);
        col[v] *= s * s * (3 - 2 * s);
      }
    }
  }
  const fallback = Int32Array.from(near.bone);
  const weights = packWeights(dense, nv, floor, fallback);
  // the reply: influences, unclear places
  let infl = 0;
  const lim = opts.unclear ?? 0.45;
  const groups = new Map<string, { n: number; c: V3 }>();
  for (let v = 0; v < nv; v++) {
    let k = 0,
      top = 0;
    for (; k < INFLUENCES && weights.joints[v * INFLUENCES + k] >= 0; k++)
      top = Math.max(top, weights.shares[v * INFLUENCES + k]);
    infl += k;
    if (top < lim || near.blind[v]) {
      const names = [...Array(k).keys()]
        .map(
          (j) =>
            [
              weights.joints[v * INFLUENCES + j],
              weights.shares[v * INFLUENCES + j],
            ] as const,
        )
        .filter((x) => x[1] > 0.15)
        .map((x) => sk.bones[x[0]].name)
        .sort()
        .join("/");
      const key = near.blind[v]
        ? `${sk.bones[near.bone[v]].name} (sees no bone)`
        : names;
      const gr = groups.get(key) ?? { n: 0, c: [0, 0, 0] as V3 };
      gr.n++;
      gr.c = add(gr.c, vtx(m, v));
      groups.set(key, gr);
    }
  }
  const unclear: UnclearPlace[] = [...groups]
    .map(([bones, g]) => ({
      bones,
      vertices: g.n,
      centre: r3(scl(g.c, 1 / g.n)),
    }))
    .sort(
      (a, b) => b.vertices - a.vertices || a.bones.localeCompare(b.bones, "en"),
    );
  const blind = near.blind.reduce((a, x) => a + x, 0);
  const nUnclear = unclear.reduce((a, u) => a + u.vertices, 0);
  const ms = Math.round(performance.now() - t0);
  const reply = [
    `weights (${method}${method === "heat" ? `, gap rule ${opts.gap === false ? "off" : "on"}, reach ${reach} limb radii` : ""}): ${nv} vertices, ${(infl / nv).toFixed(2)} bones per vertex (at most ${INFLUENCES}), shares under ${floor} dropped, normalised; ${ms} ms${iterations ? `, ${iterations} solver steps` : ""}`,
    nUnclear
      ? `no clear owner (largest share under ${lim}, or sees no bone): ${nUnclear} vertices: ${unclear
          .slice(0, 6)
          .map(
            (u) =>
              `${u.vertices} at ${u.bones} near [${u.centre.join(", ")}] m`,
          )
          .join(
            "; ",
          )}${unclear.length > 6 ? `; ${unclear.length - 6} more places` : ""}`
      : "every vertex has a clear owner",
    blind
      ? `${blind} vertices see no bone (a ray to every bone leaves the surface): they took their nearest bone`
      : "every vertex sees a bone",
    `next: look at the weight picture (weightPicture), then correct by region with editWeights`,
  ].join("\n");
  return { weights, reply, blind, unclear, influences: infl / nv, ms };
}

/** The largest share and its bone per vertex. */
export function ownerOf(
  w: Weights,
  v: number,
): { bone: number; share: number } {
  let bone = -1,
    share = 0;
  for (let k = 0; k < INFLUENCES; k++) {
    const b = w.joints[v * INFLUENCES + k];
    if (b >= 0 && w.shares[v * INFLUENCES + k] > share) {
      bone = b;
      share = w.shares[v * INFLUENCES + k];
    }
  }
  return { bone, share };
}

/** Share of bone b at vertex v. */
export function shareOf(w: Weights, v: number, b: number): number {
  for (let k = 0; k < INFLUENCES; k++)
    if (w.joints[v * INFLUENCES + k] === b) return w.shares[v * INFLUENCES + k];
  return 0;
}

/** Checks: every vertex's shares are finite, non-negative, sum to 1 and name real bones. */
export function checkWeights(w: Weights, nv: number, bones: number): string[] {
  const out: string[] = [];
  let bad = 0,
    empty = 0;
  for (let v = 0; v < nv; v++) {
    let s = 0,
      k0 = 0;
    for (let k = 0; k < INFLUENCES; k++) {
      const b = w.joints[v * INFLUENCES + k];
      const x = w.shares[v * INFLUENCES + k];
      if (b < 0) continue;
      k0++;
      if (b >= bones || !(x >= 0) || !Number.isFinite(x)) bad++;
      s += x;
    }
    if (!k0) empty++;
    else if (Math.abs(s - 1) > 1e-6) bad++;
  }
  if (bad)
    out.push(
      `${bad} vertices have shares that are not normalised or name a missing bone`,
    );
  if (empty) out.push(`${empty} vertices have no bone`);
  return out;
}
