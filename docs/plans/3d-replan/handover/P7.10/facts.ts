import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { landmarkAt } from "../../../../../src/core3d/soft/fixed/index.ts";
for (const sex of ["female","male"] as const) {
  const f = loadBase(sex);
  const out: string[] = [];
  for (const n of ["crown","left_eye","nose_tip","mouth","chin","left_ear_top","neck_front"]) out.push(n+" "+landmarkAt(f,n).map(x=>x.toFixed(4)).join(","));
  console.log(sex, out.join(" | "));
  const leaf: string[] = new Array(f.positions.length/3).fill("");
  for (const r of f.regions) if ((r.how as any)?.leaf) for (const v of r.vertices) leaf[v]=r.name;
  const cnt: Record<string,number> = {};
  for (let t=0;t<f.triangles.length;t+=3){ const l=leaf[f.triangles[t]]; cnt[l]=(cnt[l]??0)+1; }
  console.log(JSON.stringify(cnt));
  console.log(f.regions.filter(r=>!(r.how as any)?.leaf).map(r=>r.name).join(","));
}
