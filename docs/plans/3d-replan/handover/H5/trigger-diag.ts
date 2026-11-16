// H5 development: why the trigger pad misses. Pure reach of the index pad from the solved hand
// (no object), and the depth of each index segment at the best reach. Usage: node trigger-diag.ts <sex> <stance>
import { after } from "../H3/common.ts";
import { solveHold } from "../../../../../src/core3d/rig/hold.ts";
import { forward } from "../../../../../src/core3d/rig/index.ts";
import { objectDepth } from "../../../../../src/core3d/rig/grip.ts";
import { handShape, padPoint } from "../../../../../src/core3d/rig/thumb.ts";
import { landmarkAt } from "../../../../../src/core3d/soft/fixed/mesh.ts";
import { add, dist, qRot, rApply } from "../../../../../src/core3d/rig/math.ts";
import type { V3 } from "../../../../../src/core3d/rig/math.ts";
import type { Sex } from "../../../../../src/core3d/human/base.ts";
import { pistolStandIn, rifleStandIn } from "../H4/standins.ts";

const [sex, st] = process.argv.slice(2) as [Sex, "pistol_one"];
const a = after(sex);
const mesh = { positions: a.f.positions, triangles: a.f.triangles };
const h = { mesh, sk: a.skeleton, w: a.weights, correctives: a.correctives };
const object = st.startsWith("pistol") ? pistolStandIn() : rifleStandIn();
const r = solveHold(h, {
  name: st,
  object,
  stance: st,
  eye: landmarkAt(a.f, "right_eye") as V3,
  trigger: "on",
});
const tr = add(qRot(r.report.place.q, object.frames.trigger!), r.report.place.t);
const depth = objectDepth({
  kind: "mesh",
  positions: r.report.mesh.positions,
  triangles: r.report.mesh.triangles,
});
const S = handShape(h, "R");
const idx = S.fingers[0];
const rad = idx.map((b) => S.radius.get(b)!);
const p = { ...r.pose, angles: r.pose.angles.map((x) => ({ ...x })) };
let best = { d: Infinity, a: [0, 0, 0, 0], over: [] as number[] };
const zl = a.skeleton.bones[idx[0]].limits.z ?? [-20, 20];
for (let a0 = -20; a0 <= 90; a0 += 5)
  for (let a1 = 0; a1 <= 100; a1 += 5)
    for (let a2 = 0; a2 <= 75; a2 += 5)
      for (const z of [zl[0], 0, zl[1]]) {
        p.angles[idx[0]] = { x: a0, y: 0, z };
        p.angles[idx[1]] = { x: a1, y: 0, z: 0 };
        p.angles[idx[2]] = { x: a2, y: 0, z: 0 };
        const P = forward(a.skeleton, p);
        const d = dist(padPoint(a.skeleton, P, idx[2], rad[2]), tr);
        if (d < best.d) {
          const over = idx.map((b, k) =>
            Math.max(
              ...[0.4, 0.8].map(
                (f) =>
                  depth(rApply(P.world[b], [0, f * a.skeleton.bones[b].length, 0])) +
                  rad[k],
              ),
            ),
          );
          best = { d, a: [a0, a1, a2, z], over };
        }
      }
console.log(r.reply.split("\n").slice(0, 4).join(" | "));
console.log(
  `pure reach: ${(best.d * 1000).toFixed(1)} mm at joints ${best.a.join(", ")}; segment skin into the object ${best.over.map((x) => (x * 1000).toFixed(1)).join(", ")} mm; index radii ${rad.map((x) => (x * 1000).toFixed(1)).join(", ")} mm`,
);
const P = forward(a.skeleton, r.pose);
console.log(
  `trigger from the index base: ${(dist(P.world[idx[0]].t, tr) * 1000).toFixed(0)} mm; index length ${idx.map((b) => (a.skeleton.bones[b].length * 1000).toFixed(0)).join("+")} mm`,
);
