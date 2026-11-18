// P7.10 (development time): the brow projection of the bases and of the eight seeds.
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { withHumanMorphs, generatePerson } from "../../../../../src/core3d/human/morphs.ts";
import { landmarkAt, posed, regionVertices } from "../../../../../src/core3d/soft/fixed/index.ts";
for (const sex of ["female", "male"] as const) {
  const f = withHumanMorphs(loadBase(sex)).fixed;
  const m = (P: Float64Array) => {
    let brow = -Infinity,
      at = -1;
    for (const v of regionVertices(f, "left_brow"))
      if (P[v * 3 + 2] > brow) {
        brow = P[v * 3 + 2];
        at = v;
      }
    const le = landmarkAt(f, "left_eye", P),
      re = landmarkAt(f, "right_eye", P);
    return `${((brow - (le[2] + re[2]) / 2) * 1000).toFixed(1)} (v${at} y ${P[at * 3 + 1].toFixed(3)} x ${P[at * 3].toFixed(3)}, eye z ${le[2].toFixed(3)})`;
  };
  console.log(sex, "base", m(f.positions));
  for (let s = 1; s <= 8; s++) {
    const p = generatePerson(sex, s);
    const w = Object.entries(p.weights)
      .filter(([k, x]) => /brow/.test(k) && x > 0)
      .map(([k, x]) => `${k} ${x.toFixed(2)}`)
      .join(" ");
    console.log(sex, s, m(posed(f, p.weights) as Float64Array), w);
  }
}
