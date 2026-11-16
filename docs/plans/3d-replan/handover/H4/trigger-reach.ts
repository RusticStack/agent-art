// H4 development: where the trigger point lies in the firing hand's frame after a one-hand pistol hold.
import { after } from "../H3/common.ts";
import { solveHold } from "../../../../../src/core3d/rig/hold.ts";
import { pistolStandIn } from "./standins.ts";
import { landmarkAt } from "../../../../../src/core3d/soft/fixed/mesh.ts";
import { forward } from "../../../../../src/core3d/rig/pose.ts";
import {
  add,
  dist,
  qConj,
  qRot,
  sub,
} from "../../../../../src/core3d/rig/math.ts";
import type { V3 } from "../../../../../src/core3d/rig/math.ts";

const a = after("female");
const h = {
  mesh: { positions: a.f.positions, triangles: a.f.triangles },
  sk: a.skeleton,
  w: a.weights,
  correctives: a.correctives,
};
const o = pistolStandIn();
const r = solveHold(h, {
  name: "p",
  object: o,
  stance: "pistol_one",
  eye: landmarkAt(a.f, "right_eye") as V3,
  trigger: "on",
});
const P = forward(a.skeleton, r.pose);
const sk = a.skeleton;
const tw = add(qRot(r.report.place.q, o.frames.trigger!), r.report.place.t);
const H = P.world[sk.byName.get("hand.R")!];
const loc = (p: V3) =>
  qRot(qConj(H.q), sub(p, H.t))
    .map((x) => (x * 1000).toFixed(0))
    .join(",");
for (const n of ["index_1.R", "index_2.R", "index_3.R"]) {
  const b = sk.byName.get(n)!;
  console.log(
    n,
    "head",
    loc(P.world[b].t as V3),
    "len",
    (sk.bones[b].length * 1000).toFixed(0),
    JSON.stringify(r.pose.angles[b]),
  );
}
console.log(
  "trigger (hand frame mm)",
  loc(tw),
  "from index_1 head",
  (dist(P.world[sk.byName.get("index_1.R")!].t as V3, tw) * 1000).toFixed(0),
  "mm",
);
console.log(
  "grip centre (hand frame mm)",
  loc(add(qRot(r.report.place.q, o.frames.grip.at), r.report.place.t)),
);
