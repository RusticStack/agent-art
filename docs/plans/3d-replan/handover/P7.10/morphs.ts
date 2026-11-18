import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { withHumanMorphs, generatePerson, FACE_MORPHS } from "../../../../../src/core3d/human/morphs.ts";
for (const sex of ["female","male"] as const) {
  const r = withHumanMorphs(loadBase(sex));
  console.log(sex, r.ms, "ms");
  for (const l of r.lines) if (FACE_MORPHS.some(n => l.startsWith(n+":"))) console.log("  "+l);
  for (const s of [1,2,3]) console.log(generatePerson(sex, s).lines[0]);
}
