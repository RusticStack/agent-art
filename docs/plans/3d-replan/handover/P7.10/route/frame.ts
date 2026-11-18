// P7.10 face route (development time): the frame of a base (eye landmark, head height scale) and
// the template cast once on the female S, read on either sex.
import { loadBase } from "../../../../../../src/core3d/human/base.ts";
import { loadHeadSurface } from "../../../../../../src/core3d/human/head-surface.ts";
import { landmarkAt } from "../../../../../../src/core3d/soft/fixed/index.ts";
import { castTemplate, buildTemplate, type Frame } from "../../../../../../src/core3d/human/head-fit.ts";
type V3 = [number, number, number];
export function frameOf(sex: "female" | "male"): Frame {
  const f = loadBase(sex);
  const eye = landmarkAt(f, "left_eye", f.positions) as V3;
  const hh = (landmarkAt(f, "crown", f.positions) as V3)[1] - (landmarkAt(f, "chin", f.positions) as V3)[1] + 0.012;
  return { eye: [0, eye[1], eye[2]], scale: hh / 0.2072 };
}
export function headOf(sex: "female" | "male") {
  const SF = loadHeadSurface("female");
  const an = castTemplate(SF, frameOf("female"));
  const S = loadHeadSurface(sex);
  return { m: buildTemplate(S, an, frameOf(sex)), fr: frameOf(sex), base: loadBase(sex) };
}
