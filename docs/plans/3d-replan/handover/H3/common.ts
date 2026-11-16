// H3 proof helpers (development time): the H2 defaults ("before") and the base rig ("after") of
// one base body, and close-up renders of a joint from two sides with crossing triangles in red.
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import type { Sex } from "../../../../../src/core3d/human/base.ts";
import { baseRig } from "../../../../../src/core3d/human/rig.ts";
import { landmarkAt } from "../../../../../src/core3d/soft/fixed/mesh.ts";
import {
  autoWeights,
  buildSkeleton,
  humanoidSkeleton,
  skinPositions,
  solvePose,
} from "../../../../../src/core3d/rig/index.ts";
import type { PoseSpec, Skeleton, Weights } from "../../../../../src/core3d/rig/index.ts";
import { crossings } from "../../../../../src/core3d/rig/measure.ts";
import { render } from "../P7.1/render.ts";
import type { Tile, V3 } from "../P7.1/render.ts";

export function h2Defaults(sex: Sex) {
  const f = loadBase(sex);
  const L = (n: string) => landmarkAt(f, n, f.positions) as V3;
  const nf = L("neck_front");
  const crown = L("crown");
  const neck: V3 = [0, nf[1], (nf[2] + crown[2]) / 2 - 0.02];
  const lh = L("left_hip"),
    rh = L("right_hip");
  const hips: V3 = [(lh[0] + rh[0]) / 2, (lh[1] + rh[1]) / 2, (lh[2] + rh[2]) / 2];
  const lm: Record<string, V3> = {
    crown,
    chin: L("chin"),
    neck,
    pelvis: [0, hips[1] + 0.06, hips[2]],
    "shoulder.L": L("left_shoulder"),
    "elbow.L": L("left_elbow"),
    "wrist.L": L("left_wrist"),
    "hand_tip.L": L("left_tip_middle"),
    "thumb_base.L": L("left_knuckle_thumb"),
    "thumb_tip.L": L("left_tip_thumb"),
    "index_base.L": L("left_knuckle_index"),
    "little_base.L": L("left_knuckle_little"),
    "hip.L": L("left_hip"),
    "knee.L": L("left_knee"),
    "ankle.L": L("left_ankle"),
    "toe.L": L("left_toe_2_tip"),
  };
  const sk = buildSkeleton(humanoidSkeleton(lm, { fingers: "five" })).skeleton;
  const mesh = { positions: f.positions, triangles: f.triangles };
  const w = autoWeights(mesh, sk).weights;
  return { f, sk, w, mesh };
}

/** The H2 default way of posing: dual quaternions with the volume correction. */
export function poseBefore(d: { sk: Skeleton; w: Weights; mesh: { positions: Float64Array; triangles: Uint32Array } }, p: PoseSpec) {
  const r = solvePose(d.sk, p);
  const s = skinPositions(d.mesh, d.sk, d.w, r.posed, { method: "dual_quaternion", keepVolume: 1 });
  return { positions: s.positions, posed: r.posed, pose: r.pose, reply: r.reply };
}

export function after(sex: Sex) {
  const f = loadBase(sex);
  return { f, ...baseRig(f) };
}

const RED: V3 = [0.95, 0.15, 0.1];
export function tile(
  P: ArrayLike<number>,
  T: ArrayLike<number>,
  dir: V3,
  up: V3,
  centre: V3,
  pxPerM: number,
  size = 300,
  marks?: Set<number>,
  colour?: (face: number) => V3,
): Tile {
  return render(P, T, { dir, up }, size, size, centre, pxPerM, {
    edges: true,
    ...(marks || colour
      ? {
          colour: (t: number) =>
            marks?.has(t) ? RED : colour ? colour(t) : ([0.84, 0.68, 0.58] as V3),
        }
      : {}),
  });
}

export function crossMarks(P: ArrayLike<number>, T: ArrayLike<number>) {
  const c = crossings(P, T);
  return { count: c.count, marks: c.triangles };
}
