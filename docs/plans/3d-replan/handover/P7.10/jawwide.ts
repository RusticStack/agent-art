// P7.10 (development time): the widest jaw vertex between chin and nose height, and the jaw corner point of the morphs.
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { landmarkAt, regionVertices } from "../../../../../src/core3d/soft/fixed/index.ts";
for (const sex of ["female", "male"] as const) {
  const f = loadBase(sex);
  const P = f.positions;
  const chin = landmarkAt(f, "chin"), nose = landmarkAt(f, "nose_tip");
  let m = 0, at = -1;
  for (const v of regionVertices(f, "jaw")) if (P[v * 3 + 1] > chin[1] && P[v * 3 + 1] < nose[1] && Math.abs(P[v * 3]) > m) ((m = Math.abs(P[v * 3])), (at = v));
  const jc = [chin[0] + 0.05, chin[1] + 0.035, chin[2] - 0.07];
  const p = [0, 1, 2].map((k) => P[at * 3 + k]);
  console.log(sex, "widest", p.map((x) => x.toFixed(3)).join(","), "jaw corner", jc.map((x) => x.toFixed(3)).join(","), "gap", (Math.hypot(Math.abs(p[0]) - jc[0], p[1] - jc[1], p[2] - jc[2]) * 1000).toFixed(1), "mm");
}
