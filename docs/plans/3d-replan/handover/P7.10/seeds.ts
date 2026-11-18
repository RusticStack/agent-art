// P7.10 (development time): the face measures of faces.test.ts for the eight seeds of one sex.
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { withHumanMorphs, generatePerson } from "../../../../../src/core3d/human/morphs.ts";
import { landmarkAt, posed, regionVertices } from "../../../../../src/core3d/soft/fixed/index.ts";
const sex = (process.argv[2] ?? "female") as "female" | "male";
const f = withHumanMorphs(loadBase(sex)).fixed;
const measures = (P: Float64Array) => {
  const L = (n: string) => landmarkAt(f, n, P);
  const le = L("left_eye"), re = L("right_eye"), nose = L("nose_tip"), chin = L("chin");
  const maxX = (region: string, y0 = -Infinity, y1 = Infinity) => {
    let m = 0;
    for (const v of regionVertices(f, region)) if (P[v * 3 + 1] > y0 && P[v * 3 + 1] < y1) m = Math.max(m, Math.abs(P[v * 3]));
    return m;
  };
  let brow = -Infinity;
  for (const v of regionVertices(f, "left_brow")) brow = Math.max(brow, P[v * 3 + 2]);
  return {
    eyeGap: Math.abs(le[0] - re[0]),
    eyeToChin: (le[1] + re[1]) / 2 - chin[1],
    noseOut: nose[2] - (le[2] + re[2]) / 2,
    noseToChin: nose[1] - chin[1],
    jawWidth: 2 * maxX("jaw", chin[1], nose[1]),
    browOut: brow - (le[2] + re[2]) / 2,
    neckWidth: 2 * maxX("neck", L("neck_front")[1] - 0.012, L("neck_front")[1] + 0.012),
  };
};
for (let s = 1; s <= 8; s++) {
  const p = generatePerson(sex, s);
  const m = measures(posed(f, p.weights) as Float64Array);
  console.log(s, Object.entries(m).map(([k, v]) => `${k} ${(v * 1000).toFixed(1)}`).join(" "), "|", Object.entries(p.weights).map(([k, v]) => `${k} ${v}`).join(" "));
}
