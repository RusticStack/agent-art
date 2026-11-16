// H5 development: prints solveBody's reply per pose. node run-poses.ts <sex> [name,...]
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import type { Sex } from "../../../../../src/core3d/human/base.ts";
import { baseRig } from "../../../../../src/core3d/human/rig.ts";
import { solveBody } from "../../../../../src/core3d/rig/stance.ts";
import { BODY_POSES } from "./poses.ts";

const [sex, names] = process.argv.slice(2) as [Sex, string?];
const f = loadBase(sex);
const r = baseRig(f);
const h = {
  mesh: { positions: f.positions, triangles: f.triangles },
  sk: r.skeleton,
  w: r.weights,
  correctives: r.correctives,
};
for (const s of BODY_POSES) {
  if (names && !names.split(",").includes(s.name)) continue;
  const t = Date.now();
  const b = solveBody(h, s);
  console.log(`${b.reply}\n  (${Date.now() - t} ms)`);
}
