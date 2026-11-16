// H4 development: crossings of candidate pose statements on the base rig (numbers only).
// Usage: node pose-try.ts <sex> '<json array of pose statements>'
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import type { Sex } from "../../../../../src/core3d/human/base.ts";
import { baseRig } from "../../../../../src/core3d/human/rig.ts";
import {
  crossings,
  skinWithCorrectives,
  solvePose,
} from "../../../../../src/core3d/rig/index.ts";
import type { PoseSpec } from "../../../../../src/core3d/rig/index.ts";

const [sex, json] = process.argv.slice(2) as [Sex, string];
const f = loadBase(sex);
const r = baseRig(f);
const mesh = { positions: f.positions, triangles: f.triangles };
for (const spec of JSON.parse(json) as PoseSpec[]) {
  const s = solvePose(r.skeleton, spec);
  const P = skinWithCorrectives(
    mesh,
    r.skeleton,
    r.weights,
    s.pose,
    r.correctives,
  ).positions;
  console.log(
    `${spec.name}: ${crossings(P, f.triangles).count} crossings; ${s.reply.replace(/\n/g, "; ")}`,
  );
}
