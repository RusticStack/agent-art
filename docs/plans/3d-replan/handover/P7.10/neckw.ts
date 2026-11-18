// P7.10 (development time): the widest neck vertex in the neck-front band, base and eight seeds.
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { withHumanMorphs, generatePerson } from "../../../../../src/core3d/human/morphs.ts";
import { landmarkAt, posed, regionVertices } from "../../../../../src/core3d/soft/fixed/index.ts";
for (const sex of ["female", "male"] as const) {
  const f = withHumanMorphs(loadBase(sex)).fixed;
  const w = (P: Float64Array) => {
    const y = landmarkAt(f, "neck_front", P)[1];
    let m = 0, at = -1;
    for (const v of regionVertices(f, "neck")) if (P[v * 3 + 1] > y - 0.012 && P[v * 3 + 1] < y + 0.012 && Math.abs(P[v * 3]) > m) ((m = Math.abs(P[v * 3])), (at = v));
    return `${(2 * m * 1000).toFixed(1)} at ${[0, 1, 2].map((k) => P[at * 3 + k].toFixed(3)).join(",")} (band y ${y.toFixed(3)})`;
  };
  console.log(sex, "base", w(f.positions));
  for (let s = 1; s <= 8; s++) console.log(sex, s, w(posed(f, generatePerson(sex, s).weights) as Float64Array));
}
