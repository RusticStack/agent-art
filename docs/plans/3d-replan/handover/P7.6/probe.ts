// P7.6 probe (development time): head landmarks and region extents of both bases.
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import {
  landmarkAt,
  regionVertices,
} from "../../../../../src/core3d/soft/fixed/index.ts";
for (const sex of ["female", "male"] as const) {
  const f = loadBase(sex);
  console.log(sex, f.hash, f.positions.length / 3);
  for (const n of [
    "crown",
    "chin",
    "nose_tip",
    "mouth",
    "neck_front",
    "left_eye",
    "left_ear_top",
    "left_shoulder",
  ])
    console.log(" ", n, landmarkAt(f, n).map((x) => x.toFixed(3)).join(" "));
  for (const r of [
    "scalp",
    "forehead",
    "left_ear",
    "left_brow",
    "jaw",
    "neck",
    "chin",
    "left_cheek",
  ]) {
    const vs = regionVertices(f, r);
    const lo = [9, 9, 9],
      hi = [-9, -9, -9];
    for (const v of vs)
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], f.positions[v * 3 + k]);
        hi[k] = Math.max(hi[k], f.positions[v * 3 + k]);
      }
    console.log(
      " ",
      r,
      vs.length,
      lo.map((x) => x.toFixed(3)).join(" "),
      "|",
      hi.map((x) => x.toFixed(3)).join(" "),
    );
  }
  console.log(" regions", f.regions.map((r) => r.name).join(","));
  console.log(" morphs", f.morphs.map((m) => m.name).join(","));
}
