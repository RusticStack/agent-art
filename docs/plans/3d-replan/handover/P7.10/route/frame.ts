// P7.10 face route (development time): the frame of a base (eye landmark, head height scale), S
// warped to the stated proportions, and the template cast once on the female S, read on either sex.
import { loadBase } from "../../../../../../src/core3d/human/base.ts";
import { loadHeadSurface } from "../../../../../../src/core3d/human/head-surface.ts";
import { landmarkAt } from "../../../../../../src/core3d/soft/fixed/index.ts";
import {
  castTemplate,
  buildTemplate,
  warpSurface,
  type Frame,
} from "../../../../../../src/core3d/human/head-fit.ts";
import { HEAD_SHAPE } from "../../../../../../src/core3d/human/head-template.ts";
import { SurfaceGrid } from "../../../../../../src/core3d/soft/remesh/closest.ts";
type V3 = [number, number, number];
/** Distance (m) from a point to the (warped) S of a base. */
export function distanceTo(sex: "female" | "male", warp = true) {
  const S = surfaceOf(sex, warp);
  const g = new SurfaceGrid(
    S.positions as Float64Array,
    S.triangles as Uint32Array,
    undefined,
    0.01,
  );
  return (p: ArrayLike<number>) => g.closest(p).d;
}
export function frameOf(sex: "female" | "male"): Frame {
  const f = loadBase(sex);
  const eye = landmarkAt(f, "left_eye", f.positions) as V3;
  const hh =
    (landmarkAt(f, "crown", f.positions) as V3)[1] -
    (landmarkAt(f, "chin", f.positions) as V3)[1] +
    0.012;
  return { eye: [0, eye[1], eye[2]], scale: hh / 0.2072 };
}
const cache = new Map<string, ReturnType<typeof loadHeadSurface>>();
export function surfaceOf(sex: "female" | "male", warp = true) {
  const key = sex + warp;
  if (!cache.has(key)) {
    const S = loadHeadSurface(sex);
    cache.set(key, warp ? warpSurface(S, frameOf(sex), HEAD_SHAPE[sex]) : S);
  }
  return cache.get(key)!;
}
export function headOf(sex: "female" | "male", warp = true) {
  const an = castTemplate(surfaceOf("female", warp), frameOf("female"));
  return {
    m: buildTemplate(surfaceOf(sex, warp), an, frameOf(sex), { sex }),
    fr: frameOf(sex),
    base: loadBase(sex),
    S: surfaceOf(sex, warp),
  };
}
