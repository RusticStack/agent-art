import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { headFacts } from "../../../../../src/core3d/human/head-facts.ts";
import { loadHeadSurface } from "../../../../../src/core3d/human/head-surface.ts";
for (const sex of ["female", "male"] as const) {
  const f = loadBase(sex);
  const S = loadHeadSurface(sex);
  const r = headFacts(f, f.positions, (p) => S.closest(p).d);
  console.log(sex + "\n" + r.lines.join("\n"));
}
