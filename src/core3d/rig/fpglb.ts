// The first-person arms rig in a .glb: `fpGlbRig` turns the arms rig (two upper-arm roots, the
// weapon, magazine and bolt roots) and its baked clips into the plain data `writeGlb({ rig })`
// writes. Every root gets a translation channel per frame (the weapon kicks, the magazine leaves),
// every bone a rotation channel, and the correctives' weights are baked per frame as morph weights.
// `fpReadBack` poses the file read back at stated times from the file alone and gives the largest
// distance to the toolset's own skin, in mm.

import type { GlbRig, GlbRigRead } from "../backends/gltf.ts";
import type { V3 } from "./math.ts";
import { qConj, qMul, qNorm } from "./math.ts";
import { correctiveWeights } from "./corrective.ts";
import type { FpPose, FpRig } from "./fparms.ts";
import { fpForward, fpSkin } from "./fparms.ts";
import type { FpClip } from "./fpclips.ts";
import { glbRig, poseGlb } from "./glb.ts";

/** The arms rig and clips as `writeGlb`'s `rig` option; `morphs` are the correctives in the order to write. */
export function fpGlbRig(
  rig: FpRig,
  clips: FpClip[],
): { rig: GlbRig; morphs: { name: string; offsets: ArrayLike<number> }[] } {
  const sk = rig.sk;
  const base = glbRig(sk, rig.w);
  const order = sk.order;
  const morphs = rig.correctives.map((c) => ({
    name: c.name,
    offsets: c.offsets,
  }));
  const local = (p: FpPose) => {
    const P = fpForward(rig, p);
    return {
      q: sk.bones.map((b) =>
        b.parent < 0
          ? P.world[b.index].q
          : qNorm(qMul(qConj(P.world[b.parent].q), P.world[b.index].q)),
      ),
      t: P.world.map((w) => w.t),
    };
  };
  const out = clips.map((c) => {
    const L = c.poses.map(local);
    return {
      name: c.name,
      times: [...c.times],
      rotations: order.map((i) =>
        L.map((l) => [...l.q[i]] as [number, number, number, number]),
      ),
      rootMoves: order.map((i) =>
        sk.bones[i].parent < 0 ? L.map((l) => [...l.t[i]] as V3) : [],
      ),
      ...(rig.correctives.length
        ? {
            morphWeights: {
              times: [...c.times],
              values: c.poses.map((p) =>
                correctiveWeights(
                  sk,
                  { name: p.name, angles: p.angles, root: [0, 0, 0] },
                  rig.correctives,
                ),
              ),
            },
          }
        : {}),
    };
  });
  return { rig: { ...base, clips: out }, morphs };
}

/**
 * The file read back against the toolset: per clip, the file posed from itself at `at` shares of
 * the clip (on its frames) against `fpSkin`, matched by rest place (a file splits vertices at UV
 * seams). Gives the worst distance per clip, mm, and the share of file vertices matched.
 */
export function fpReadBack(
  rig: FpRig,
  clips: FpClip[],
  read: { rig?: GlbRigRead },
  at: number[] = [0, 0.25, 0.5, 0.75, 1],
): { clip: string; times: number[]; mm: number[]; matched: number }[] {
  const r = read.rig;
  if (!r)
    throw new Error(
      "fp read back: the file has no skin (write it with writeGlb({ rig: fpGlbRig(...).rig }))",
    );
  const key = (A: ArrayLike<number>, v: number) =>
    `${Math.round(A[3 * v] * 1e5)},${Math.round(A[3 * v + 1] * 1e5)},${Math.round(A[3 * v + 2] * 1e5)}`;
  const mine = new Map<string, number>();
  const P0 = rig.mesh.positions;
  for (let v = 0; v < P0.length / 3; v++) mine.set(key(P0, v), v);
  const match = Array.from({ length: r.positions.length / 3 }, (_, v) =>
    mine.get(key(r.positions, v)),
  );
  return clips.map((c) => {
    const ks = at.map((s) => Math.round(s * (c.poses.length - 1)));
    const mm = ks.map((k) => {
      const ours = fpSkin(rig, c.poses[k]);
      const theirs = poseGlb(read, c.name, c.times[k]).positions;
      let worst = 0;
      match.forEach((u, v) => {
        if (u === undefined) return;
        for (let j = 0; j < 3; j++)
          worst = Math.max(
            worst,
            Math.abs(theirs[3 * v + j] - ours[3 * u + j]) * 1000,
          );
      });
      return worst;
    });
    return {
      clip: c.name,
      times: ks.map((k) => c.times[k]),
      mm,
      matched: match.filter((u) => u !== undefined).length / match.length,
    };
  });
}
