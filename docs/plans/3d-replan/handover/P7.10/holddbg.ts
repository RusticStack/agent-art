// A held object as a statement: grip frames on a stand-in, the stance places the object, the arms
// reach their targets with the wrists inside their comfortable range, the hands close to contact.


import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { baseRig } from "../../../../../src/core3d/human/rig.ts";
import { landmarkAt } from "../../../../../src/core3d/soft/fixed/mesh.ts";
import {
  boxMesh,
  cylinderMesh,
  joinMeshes,
  pistolGripMesh,
} from "../../../../../src/core3d/rig/index.ts";
import { solveHold } from "../../../../../src/core3d/rig/hold.ts";
import type { HoldSpec } from "../../../../../src/core3d/rig/hold.ts";
import { norm } from "../../../../../src/core3d/rig/math.ts";
import type { V3 } from "../../../../../src/core3d/rig/math.ts";

function carbine(): HoldSpec["object"] {
  const gAxis = norm([0, 1, 0.35]);
  const grip: V3 = [0, -0.125, 0.1];
  return {
    ...joinMeshes([
      boxMesh([0, -0.035, 0.24], [0.05, 0.07, 0.5]),
      boxMesh([0, -0.055, -0.14], [0.04, 0.11, 0.27]),
      pistolGripMesh(grip, gAxis, [0, 0, 1], {
        width: 0.03,
        depth: 0.045,
        height: 0.11,
      }),
      cylinderMesh([0, -0.048, 0.33], [0, 0, 1], 0.027, 0.22, 16),
    ]),
    name: "carbine",
    frames: {
      grip: { at: grip, axis: gAxis, front: [0, 0, 1] },
      fore: { at: [0, -0.048, 0.32], axis: [0, 0, 1] },
      butt: [0, -0.055, -0.275],
      sight: { rear: [0, 0.012, 0.02], front: [0, 0.012, 0.46] },
    },
  };
}

const f = loadBase("male");
const r = baseRig(f);
const h = {
  mesh: { positions: f.positions, triangles: f.triangles },
  sk: r.skeleton,
  w: r.weights,
  correctives: r.correctives,
};
const eye = landmarkAt(f, "right_eye") as V3;

import { crossings } from "../../../../../src/core3d/rig/measure.ts";
const s = solveHold(h, { name: "aim", object: carbine(), stance: "shouldered", eye });
const { skinWithCorrectives } = await import("../../../../../src/core3d/rig/index.ts");
const P = skinWithCorrectives(h.mesh, h.sk, h.w, s.pose, h.correctives ?? []).positions;
console.log(s.reply.split("\n").slice(0,4).join("\n")); console.log("eye", eye.map(x=>x.toFixed(4)).join(","));
if (P) { const c = crossings(P, f.triangles); console.log(c.count, JSON.stringify(c.at.map(a=>a.map((x:number)=>+x.toFixed(3))))); const L = f.regions; for (const [a,b] of c.pairs.slice(0,8)) { const reg = (t:number)=>L.filter(r=>r.vertices.includes(f.triangles[t*3])).map(r=>r.name).join("/"); console.log(reg(a), "x", reg(b)); } }
