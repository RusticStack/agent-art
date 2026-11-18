import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { baseRig } from "../../../../../src/core3d/human/rig.ts";
import { landmarkAt } from "../../../../../src/core3d/soft/fixed/mesh.ts";
const t0 = performance.now();
const f = loadBase("male");
const r = baseRig(f);
console.log("rig ms", Math.round(performance.now() - t0), Object.keys(r));
const sk = r.skeleton;
for (const b of sk.bones) if (/(upper_arm|forearm|hand|shoulder|index_1|thumb_1)\.R$/.test(b.name) || b.name==="head")
  console.log(b.name, "parent", b.parent>=0?sk.bones[b.parent].name:"-", "len", b.length.toFixed(3), "head", b.head.map(x=>x.toFixed(3)).join(","), JSON.stringify(b.limits), b.follow? JSON.stringify(b.follow):"");
console.log("sockets", sk.sockets.map(s=>s.name+":"+sk.bones[s.bone].name+" "+s.local.map(x=>x.toFixed(3))+" "+(s.axis?.map(x=>x.toFixed(2))??"")).join(" | "));
console.log("eye", landmarkAt(f, "right_eye"));
console.log("correctives", r.correctives.map((c:any)=>c.name+"<"+c.driver.bone).join(", "));
console.log("uv", f.carried.uv?.length, f.triangles.length/3*6);
