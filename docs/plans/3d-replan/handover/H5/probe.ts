// H5 development: which way each local axis turns the girdle, spine and leg bones.
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { baseSkeleton } from "../../../../../src/core3d/human/rig.ts";
import { forward, solvePose } from "../../../../../src/core3d/rig/index.ts";
import { qRot } from "../../../../../src/core3d/rig/math.ts";

const f = loadBase("female");
const sk = baseSkeleton(f).skeleton;
const fmt = (v: number[]) => v.map((x) => (x * 1000).toFixed(0)).join(",");
const p0 = forward(sk, solvePose(sk, { name: "r" }).pose);
for (const b of [
  "hips",
  "spine",
  "chest",
  "upper_chest",
  "neck",
  "head",
  "shoulder.R",
  "upper_arm.R",
  "upper_leg.R",
  "lower_leg.R",
  "foot.R",
  "toes.R",
]) {
  const i = sk.byName.get(b)!;
  const B = sk.bones[i];
  console.log(
    b,
    "head",
    fmt(B.head),
    "tail",
    fmt(B.tail),
    "X",
    fmt(qRot(p0.world[i].q, [1, 0, 0])),
    "Z",
    fmt(qRot(p0.world[i].q, [0, 0, 1])),
    "lim",
    JSON.stringify(B.limits),
    B.follow ? JSON.stringify(B.follow) : "",
  );
}
for (const [b, probe] of [
  ["shoulder.R", "upper_arm.R"],
  ["upper_arm.R", "forearm.R"],
  ["spine", "neck"],
  ["upper_leg.R", "lower_leg.R"],
  ["lower_leg.R", "foot.R"],
  ["foot.R", "toes.R"],
]) {
  const pi = sk.byName.get(probe)!;
  for (const ax of ["x", "y", "z"]) {
    const p = forward(
      sk,
      solvePose(sk, { name: "t", bones: { [b]: { [ax]: 20 } } }).pose,
    );
    const d = p.world[pi].t.map((x, k) => x - p0.world[pi].t[k]);
    console.log(`${b} ${ax}+20: ${probe} head moves ${fmt(d)} mm`);
  }
}
console.log(sk.bones.map((b) => b.name).join(" "));
