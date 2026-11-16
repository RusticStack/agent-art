// Weight transfer from a body to a shell near it (a sleeve, a glove, hair, a strap): each shell
// vertex takes the blended weights at the closest body point within a stated reach whose surface
// faces the same way as the shell there (the normal test: a sleeve's inner side facing the chest
// does not take chest weights, it finds the arm). Vertices with no such point within reach are
// filled from their neighbours on the shell and counted in the reply. A rigid piece takes one bone.

import type { V3 } from "./math.ts";
import { DEG, dot } from "./math.ts";
import type { TriMesh } from "./geom.ts";
import {
  TriTree,
  faceNormals,
  neighbours,
  vcount,
  vertexNormals,
  vtx,
} from "./geom.ts";
import type { Skeleton } from "./skeleton.ts";
import { boneIndex } from "./skeleton.ts";
import type { Weights } from "./weights.ts";
import { INFLUENCES, denseOf, packWeights } from "./weights.ts";

export interface TransferOptions {
  /** Largest distance to the body, metres (default 0.05). */
  reach?: number;
  /** Largest angle between the shell's and the body's surface directions, degrees (default 60; 180 turns the test off). */
  normalAngle?: number;
  /** Neighbour-averaging passes over the shell afterwards (default 2). */
  smooth?: number;
  /** A rigid piece: every vertex wholly to this bone. */
  rigid?: string;
  floor?: number;
}

export interface TransferResult {
  weights: Weights;
  /** Shell vertices with no body point within reach that passes the normal test. */
  beyond: number;
  /** Closest points the normal test turned away (the nearest body point faced the other way). */
  refused: number;
  reply: string;
}

export function transferWeights(
  body: TriMesh,
  bodyWeights: Weights,
  shell: TriMesh,
  sk: Skeleton,
  opts: TransferOptions = {},
): TransferResult {
  const ns = vcount(shell);
  const B = sk.bones.length;
  if (opts.rigid) {
    const b = boneIndex(sk, opts.rigid, "transfer rigid");
    const joints = new Int16Array(ns * INFLUENCES).fill(-1);
    const shares = new Float64Array(ns * INFLUENCES);
    for (let v = 0; v < ns; v++) {
      joints[v * INFLUENCES] = b;
      shares[v * INFLUENCES] = 1;
    }
    return {
      weights: { joints, shares },
      beyond: 0,
      refused: 0,
      reply: `transfer: rigid piece, ${ns} vertices wholly to ${opts.rigid}`,
    };
  }
  const reach = opts.reach ?? 0.05;
  if (!(reach > 0))
    throw new Error("transfer: reach must be above 0 m, e.g. 0.05");
  const angle = opts.normalAngle ?? 60;
  const cosA = Math.cos(Math.min(180, Math.max(0, angle)) * DEG);
  const tree = new TriTree(body);
  const fn = faceNormals(body);
  const sn = vertexNormals(shell);
  const src = denseOf(bodyWeights, vcount(body), B);
  let dense = Array.from({ length: B }, () => new Float64Array(ns));
  const got = new Uint8Array(ns);
  let refused = 0,
    far = 0;
  for (let v = 0; v < ns; v++) {
    const p = vtx(shell, v);
    const n: V3 = [sn[3 * v], sn[3 * v + 1], sn[3 * v + 2]];
    const ok = (t: number) =>
      angle >= 180 || dot([fn[3 * t], fn[3 * t + 1], fn[3 * t + 2]], n) >= cosA;
    const c = tree.closest(p, reach, (t) => ok(t));
    if (c.tri < 0) continue;
    const plain = tree.closest(p, reach);
    if (plain.tri >= 0 && plain.tri !== c.tri && !ok(plain.tri)) refused++;
    got[v] = 1;
    far = Math.max(far, c.dist);
    for (let k = 0; k < 3; k++) {
      const u = body.triangles[3 * c.tri + k];
      for (let b = 0; b < B; b++)
        if (src[b][u] > 0) dense[b][v] += c.bary[k] * src[b][u];
    }
  }
  const nb = neighbours(shell);
  // fill vertices beyond reach from their neighbours, ring by ring
  const beyond = ns - got.reduce((a, x) => a + x, 0);
  let left = beyond;
  for (let round = 0; left > 0 && round < 10000; round++) {
    const add: number[] = [];
    for (let v = 0; v < ns; v++) {
      if (got[v]) continue;
      const have = [...nb[v]].filter((u) => got[u]);
      if (!have.length) continue;
      for (let b = 0; b < B; b++) {
        let s = 0;
        for (const u of have) s += dense[b][u];
        dense[b][v] = s / have.length;
      }
      add.push(v);
    }
    if (!add.length) break;
    for (const v of add) got[v] = 1;
    left -= add.length;
  }
  // pieces with no vertex within reach: nearest body point, no reach, no test
  let orphan = 0;
  for (let v = 0; v < ns; v++) {
    if (got[v]) continue;
    orphan++;
    const c = tree.closest(vtx(shell, v));
    for (let k = 0; k < 3; k++) {
      const u = body.triangles[3 * c.tri + k];
      for (let b = 0; b < B; b++)
        if (src[b][u] > 0) dense[b][v] += c.bary[k] * src[b][u];
    }
  }
  const passes = opts.smooth ?? 2;
  for (let it = 0; it < passes; it++) {
    dense = dense.map((col) => {
      const out = new Float64Array(ns);
      for (let v = 0; v < ns; v++) {
        if (!nb[v].length) {
          out[v] = col[v];
          continue;
        }
        let s = 0;
        for (const u of nb[v]) s += col[u];
        out[v] = 0.5 * col[v] + (0.5 * s) / nb[v].length;
      }
      return out;
    });
  }
  const weights = packWeights(dense, ns, opts.floor ?? 0.01);
  const reply = [
    `transfer: ${ns} shell vertices from the body within ${reach} m, normal test ${angle >= 180 ? "off" : `${angle} degrees`}; farthest used ${(far * 1000).toFixed(1)} mm`,
    beyond
      ? `${beyond} vertices beyond reach (or facing away from every body point within it): filled from their neighbours on the shell${orphan ? `; ${orphan} in pieces with no vertex within reach took the nearest body point` : ""}`
      : "every vertex found the body within reach",
    `${refused} nearest body points were turned away by the normal test (a surface facing the other way, as a chest under a sleeve)`,
  ].join("\n");
  return { weights, beyond, refused, reply };
}
