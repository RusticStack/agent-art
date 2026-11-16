import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { withHumanMorphs } from "../../../../../src/core3d/human/morphs.ts";
for (const sex of ["female", "male"] as const) {
  const r = withHumanMorphs(loadBase(sex));
  console.log(sex, r.ms, "ms");
  console.log(r.lines.join("\n"));
}
