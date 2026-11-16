// H5 development: the girdle coupling, the shared spine and the body turn on the base skeleton.
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { baseSkeleton } from "../../../../../src/core3d/human/rig.ts";
import { forward, solvePose } from "../../../../../src/core3d/rig/index.ts";
import {
  armDirection,
  bodyTurn,
  coupleGirdle,
  spreadSpine,
} from "../../../../../src/core3d/rig/girdle.ts";
import { qRot } from "../../../../../src/core3d/rig/math.ts";

const f = loadBase("female");
const sk = baseSkeleton(f).skeleton;
const r = (v: number[]) => v.map((x) => Math.round(x)).join(",");
for (const [n, b] of [
  ["rest", {}],
  ["L up", { "upper_arm.L": { z: 100 } }],
  ["L forward", { "upper_arm.L": { x: 90 } }],
  ["L across", { "upper_arm.L": { x: 80, z: -45 } }],
  ["R forward", { "upper_arm.R": { x: 90 } }],
  ["R across", { "upper_arm.R": { x: 80, z: 45 } }],
] as const) {
  const p = solvePose(sk, { name: n, bones: b }).pose;
  const ui = sk.byName.get("upper_arm.L")!;
  const before = qRot(forward(sk, p).world[ui].q, [0, 1, 0]);
  const dL = armDirection(sk, p, "L"),
    dR = armDirection(sk, p, "R");
  const c = coupleGirdle(sk, p);
  const after = qRot(forward(sk, p).world[ui].q, [0, 1, 0]);
  const E = forward(sk, p).world[sk.byName.get("forearm.L")!].t;
  console.log(
    n,
    `L raise ${dL.raise.toFixed(0)} swing ${dL.swing.toFixed(0)} out ${dL.out.toFixed(2)}; R raise ${dR.raise.toFixed(0)} swing ${dR.swing.toFixed(0)}`,
    JSON.stringify(c),
    "dir kept",
    (Math.acos(Math.min(1, before[0] * after[0] + before[1] * after[1] + before[2] * after[2])) * 57.3).toFixed(2),
    "L elbow",
    r(E.map((x) => x * 1000)),
  );
}
const p = solvePose(sk, { name: "s" }).pose;
console.log("spread", JSON.stringify(spreadSpine(sk, p, { x: 90, y: -50 })));
console.log(
  ["spine", "chest", "upper_chest"].map((n) => JSON.stringify(p.angles[sk.byName.get(n)!])).join(" "),
);
for (const t of [{ yaw: 30 }, { pitch: 30 }, { roll: 20 }]) {
  const q = solvePose(sk, { name: "t" }).pose;
  bodyTurn(sk, q, t);
  const P = forward(sk, q);
  console.log(
    JSON.stringify(t),
    "neck",
    r(P.world[sk.byName.get("neck")!].t.map((x) => x * 1000)),
    "L toe",
    r(P.world[sk.byName.get("toes.L")!].t.map((x) => x * 1000)),
  );
}
