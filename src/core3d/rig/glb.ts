// The rig in a .glb: `glbRig` turns a skeleton, weights and clips into the plain data that
// `writeGlb({ rig })` writes (joint nodes, a skin, JOINTS_0 / WEIGHTS_0, rotation channels);
// `poseGlb` poses the mesh of a file read back with `readGlb`, from the file alone, so a posed
// render of the loaded file can be laid over the toolset's own posed sheet.
//
// A file plays linear blend skinning with at most four bones per vertex. A body the toolset skins
// by dual quaternions, or with the volume correction, looks different in a player at bent joints;
// `glbRig` says so as a warning that `writeGlb` carries into its reply.

import type { GlbRig, GlbRigRead } from "../backends/gltf.ts";
import type { Quat, Rigid, V3 } from "./math.ts";
import { qNorm, qSlerp, rApply, rMul } from "./math.ts";
import type { Clip, SkinMethod } from "./pose.ts";
import { clipTimes, forward, nodeRotations, sampleClip } from "./pose.ts";
import type { Skeleton } from "./skeleton.ts";
import type { Weights } from "./weights.ts";
import { INFLUENCES } from "./weights.ts";
import type { Corrective } from "./corrective.ts";
import { correctiveWeights } from "./corrective.ts";

export interface GlbRigOptions {
  clips?: Clip[];
  /** How this body is skinned in the toolset (a file always plays linear blend). */
  method?: SkinMethod;
  keepVolume?: number;
  /**
   * The mesh's morph target names in the order written (face morphs, then correctives) and the
   * correctives among them: each clip then drives the correctives' weights by its poses, baked at
   * the clip's fps, so a player shows the toolset's correctives.
   */
  morphs?: { names: string[]; correctives: Corrective[] };
}

/** The rig as `writeGlb`'s `rig` option: bones parents first, weights re-indexed to match. */
export function glbRig(
  sk: Skeleton,
  w: Weights,
  opts: GlbRigOptions = {},
): GlbRig {
  const order = sk.order;
  const slot = new Int32Array(sk.bones.length);
  order.forEach((b, k) => (slot[b] = k));
  const bones = order.map((i) => {
    const b = sk.bones[i];
    return {
      name: b.name,
      parent: b.parent < 0 ? -1 : slot[b.parent],
      head: [...b.rest.t] as V3,
      rotation: [...b.rest.q] as [number, number, number, number],
    };
  });
  const joints = new Int32Array(w.joints.length);
  for (let i = 0; i < w.joints.length; i++)
    joints[i] = w.joints[i] < 0 ? -1 : slot[w.joints[i]];
  const clips = (opts.clips ?? []).map((c) => {
    const times = clipTimes(c);
    const poses = times.map((t) => sampleClip(sk, c, t));
    const rots = poses.map((p) => nodeRotations(sk, p));
    const moves = poses.map((p) => forward(sk, p).world);
    const moved = poses.some((p) => p.root.some((x) => Math.abs(x) > 1e-9));
    const mo = opts.morphs;
    let morphWeights: { times: number[]; values: number[][] } | undefined;
    if (mo && mo.correctives.length) {
      const slotOf = mo.correctives.map((k) => mo.names.indexOf(k.name));
      const missing = mo.correctives.filter((_, j) => slotOf[j] < 0);
      if (missing.length)
        throw new Error(
          `glb rig: corrective ${missing[0].name} is not among the morph names (${mo.names.slice(0, 6).join(", ")} ...); write the correctives as morphs too`,
        );
      const t0 = c.times[0],
        t1 = c.times[c.times.length - 1];
      const n = Math.max(1, Math.round((t1 - t0) * c.fps));
      const wt = Array.from(
        { length: n + 1 },
        (_, k) => t0 + ((t1 - t0) * k) / n,
      );
      morphWeights = {
        times: wt,
        values: wt.map((t) => {
          const row = mo.names.map(() => 0);
          const cw = correctiveWeights(
            sk,
            sampleClip(sk, c, t),
            mo.correctives,
          );
          cw.forEach((x, j) => (row[slotOf[j]] = x));
          return row;
        }),
      };
    }
    return {
      name: c.name,
      times,
      ...(morphWeights ? { morphWeights } : {}),
      rotations: order.map((i) =>
        rots.map((r) => [...r[i]] as [number, number, number, number]),
      ),
      ...(moved
        ? {
            rootMoves: order.map((i) =>
              sk.bones[i].parent < 0 ? moves.map((m) => [...m[i].t] as V3) : [],
            ),
          }
        : {}),
    };
  });
  const differs =
    (opts.method ?? "linear") !== "linear" || (opts.keepVolume ?? 0) > 0;
  return {
    bones,
    joints,
    shares: w.shares,
    clips,
    ...(differs
      ? {
          warning: `this body is skinned in the toolset by ${opts.method === "dual_quaternion" ? "dual quaternions" : "linear blend"}${(opts.keepVolume ?? 0) > 0 ? " with the volume correction" : ""}; a file plays linear blend only, so bent elbows and knees look thinner in a player than in the toolset's sheets`,
        }
      : {}),
  };
}

const lerp3 = (a: number[], b: number[], s: number): V3 => [
  a[0] + (b[0] - a[0]) * s,
  a[1] + (b[1] - a[1]) * s,
  a[2] + (b[2] - a[2]) * s,
];

/** One channel's value at time t (linear; rotations along the shorter arc). */
function sample(
  ch: GlbRigRead["clips"][number]["channels"][number],
  t: number,
): number[] {
  const T = ch.times,
    n = ch.path === "rotation" ? 4 : 3;
  const at = (k: number) => ch.values.slice(k * n, k * n + n);
  if (t <= T[0]) return at(0);
  if (t >= T[T.length - 1]) return at(T.length - 1);
  let k = 0;
  while (T[k + 1] < t) k++;
  const s = (t - T[k]) / (T[k + 1] - T[k]);
  return n === 4
    ? qSlerp(at(k) as Quat, at(k + 1) as Quat, s)
    : lerp3(at(k), at(k + 1), s);
}

/** Column-major 4x4 times a point. */
const m4 = (m: number[], o: number, p: number[]): V3 => [
  m[o] * p[0] + m[o + 4] * p[1] + m[o + 8] * p[2] + m[o + 12],
  m[o + 1] * p[0] + m[o + 5] * p[1] + m[o + 9] * p[2] + m[o + 13],
  m[o + 2] * p[0] + m[o + 6] * p[1] + m[o + 10] * p[2] + m[o + 14],
];

/**
 * Poses the skinned mesh of a file read back with `readGlb`: joint transforms from the file's
 * nodes (and the named clip at time t), times its inverse bind matrices, linear blend. Without a
 * clip it gives the rest pose. Throws when the file has no skin or no such clip.
 */
export function poseGlb(
  read: { rig?: GlbRigRead },
  clip?: string,
  t = 0,
): { positions: Float64Array; triangles: Uint32Array } {
  const r = read.rig;
  if (!r)
    throw new Error(
      "pose glb: the file has no skin (write it with writeGlb({ rig }))",
    );
  const local = r.bones.map((b) => ({
    q: [...b.rotation] as Quat,
    t: [...b.translation] as V3,
  }));
  if (clip !== undefined) {
    const c = r.clips.find((x) => x.name === clip);
    if (!c)
      throw new Error(
        `pose glb: no clip "${clip}"; the file has: ${r.clips.map((x) => x.name).join(", ") || "none"}`,
      );
    for (const ch of c.channels) {
      const v = sample(ch, t);
      if (ch.path === "rotation") local[ch.bone].q = qNorm(v as Quat);
      else local[ch.bone].t = v as V3;
    }
  }
  const world: Rigid[] = new Array(r.bones.length);
  const done = new Uint8Array(r.bones.length);
  const resolve = (i: number): Rigid => {
    if (done[i]) return world[i];
    const p = r.bones[i].parent;
    world[i] = p < 0 ? local[i] : rMul(resolve(p), local[i]);
    done[i] = 1;
    return world[i];
  };
  r.bones.forEach((_, i) => resolve(i));
  const nv = r.positions.length / 3;
  const out = new Float64Array(nv * 3);
  // the clip's morph weights at t, applied before the skin (as a player does)
  const base = Float64Array.from(r.positions);
  const mw =
    clip !== undefined
      ? r.clips.find((x) => x.name === clip)?.morphWeights
      : undefined;
  if (mw && r.targets?.length) {
    const T = mw.times,
      n = r.targets.length;
    let k = 0;
    while (k < T.length - 2 && T[k + 1] < t) k++;
    const s =
      T.length < 2
        ? 0
        : Math.max(0, Math.min(1, (t - T[k]) / (T[k + 1] - T[k])));
    r.targets.forEach((tg, j) => {
      const a = mw.values[k * n + j],
        b = T.length < 2 ? a : mw.values[(k + 1) * n + j];
      const x = a + (b - a) * s;
      if (x) for (let i = 0; i < base.length; i++) base[i] += tg.offsets[i] * x;
    });
  }
  for (let v = 0; v < nv; v++) {
    const p = [base[3 * v], base[3 * v + 1], base[3 * v + 2]];
    let x = 0,
      y = 0,
      z = 0;
    for (let k = 0; k < INFLUENCES; k++) {
      const s = r.weights[v * 4 + k];
      if (!(s > 0)) continue;
      const j = r.joints[v * 4 + k];
      const q = rApply(world[j], m4(r.inverseBind, j * 16, p));
      x += s * q[0];
      y += s * q[1];
      z += s * q[2];
    }
    out[3 * v] = x;
    out[3 * v + 1] = y;
    out[3 * v + 2] = z;
  }
  return { positions: out, triangles: Uint32Array.from(r.indices) };
}
