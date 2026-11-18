// P7.10 face route (development time): build both template heads, print their checks and the
// proportions of the (warped) S in units of eye-to-chin height.
import { headOf, distanceTo, surfaceOf, frameOf } from "./frame.ts";
import {
  headTemplateFacts,
  eyeLines,
} from "../../../../../../src/core3d/human/head-template-facts.ts";
const warp = process.argv[2] !== "nowarp";
for (const sex of ["female", "male"] as const) {
  const { m, fr } = headOf(sex, warp);
  const f = headTemplateFacts(m, fr, distanceTo(sex, warp));
  const S = surfaceOf(sex, warp),
    P = S.positions,
    zone = (S as any).zone as string[];
  let top = -9,
    chin = 9;
  for (let i = 0; i < P.length / 3; i++) {
    top = Math.max(top, P[i * 3 + 1]);
    if (P[i * 3 + 2] > fr.eye[2] - 0.03 && Math.abs(P[i * 3]) < 0.01)
      chin = Math.min(chin, P[i * 3 + 1]);
  }
  const ec = fr.eye[1] - chin;
  const width = (rel: number, ear: boolean) => {
    let w = 0;
    const y = fr.eye[1] + rel * ec;
    for (let i = 0; i < P.length / 3; i++)
      if (Math.abs(P[i * 3 + 1] - y) < 0.003 && (ear || zone[i] !== "ear"))
        w = Math.max(w, Math.abs(P[i * 3]));
    return ((2 * w) / ec).toFixed(2);
  };
  console.log(sex, m.lines.join("\n  "));
  console.log("  " + f.lines.join("\n  "));
  console.log("  " + eyeLines(m, fr).line);
  console.log(
    `  proportions (eye-to-chin ${(ec * 1000).toFixed(0)} mm): crown ${((top - fr.eye[1]) / ec).toFixed(2)}, temples ${width(0.3, false)}, cheeks ${width(-0.26, false)}, jaw ${width(-0.64, false)}, ear to ear ${width(-0.1, true)} (target 0.96 / 1.21 / 1.30 / 1.04 / 1.51)`,
  );
}
