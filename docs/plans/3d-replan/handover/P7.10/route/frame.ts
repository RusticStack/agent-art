// P7.10 face route (development time): the frame of a base (eye landmark, head height scale), S
// warped to the stated proportions, and the template cast once on the female S, read on either sex.
import { loadBase } from "../../../../../../src/core3d/human/base.ts";
import fs from "node:fs";
import path from "node:path";
import { fixedFromJSON } from "../../../../../../src/core3d/soft/fixed/json.ts";
import {
  TEMPLATE_FRAME,
  templateHead,
  templateSurface,
} from "../../../../../../src/core3d/human/head-build.ts";
import type { Frame } from "../../../../../../src/core3d/human/head-fit.ts";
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
  return TEMPLATE_FRAME[sex];
}
export function surfaceOf(sex: "female" | "male", warp = true) {
  return templateSurface(sex, warp);
}
/** The template on a base; `base` is the base whose morphs the carry reads (the published one, or `P710_OLD`'s). */
export function headOf(sex: "female" | "male", warp = true) {
  return {
    m: templateHead(sex, warp),
    fr: frameOf(sex),
    base: process.env.P710_OLD ? loadOld(sex) : loadBase(sex),
    S: surfaceOf(sex, warp),
  };
}
function loadOld(sex: "female" | "male") {
  const doc = JSON.parse(
    fs.readFileSync(
      path.join(process.env.P710_OLD!, `base-${sex}.json`),
      "utf8",
    ),
  );
  return fixedFromJSON(doc.frozen);
}
