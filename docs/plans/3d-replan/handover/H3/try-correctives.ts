// H3 item 2 trial (development time): one corrective per bend, crossings before and after.
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { BENDS, baseSkeleton, baseWeights } from "../../../../../src/core3d/human/rig.ts";
import { makeCorrective } from "../../../../../src/core3d/rig/corrective.ts";

const opt = JSON.parse(process.argv[2] ?? "{}");
for (const sex of ["female", "male"] as const) {
  const f = loadBase(sex);
  const { skeleton: sk } = baseSkeleton(f);
  const w = baseWeights(f, sk).weights;
  const mesh = { positions: f.positions, triangles: f.triangles };
  for (const b of BENDS) {
    const r = makeCorrective(mesh, sk, w, { pose: b.pose, joint: b.joint, ...opt });
    console.log(sex, b.name, r.reply);
  }
}
