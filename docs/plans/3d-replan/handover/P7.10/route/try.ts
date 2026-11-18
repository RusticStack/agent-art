// P7.10 face route (development time): build both template heads and print their checks.
import { headOf } from "./frame.ts";
import { headTemplateFacts } from "../../../../../../src/core3d/human/head-template-facts.ts";
import { loadHeadSurface } from "../../../../../../src/core3d/human/head-surface.ts";
for (const sex of ["female", "male"] as const) {
  const { m, fr } = headOf(sex);
  const S = loadHeadSurface(sex);
  const f = headTemplateFacts(m, fr, (p) => S.closest(p).d);
  console.log(sex, m.lines.join("\n  "));
  console.log("  " + f.lines.join("\n  "));
}
