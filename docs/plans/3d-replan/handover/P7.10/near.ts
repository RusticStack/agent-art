import fs from "node:fs";
import { fixedFromJSON } from "../../../../../src/core3d/soft/fixed/json.ts";
const ld = (d: string) => fixedFromJSON(JSON.parse(fs.readFileSync(`${d}/base-female.json`,"utf8")).frozen);
const a = ld(process.argv[2]), b = ld(process.argv[3]);
const q = [0.001, 0.741, 0.063];
const leaf: string[] = [];
for (const r of a.regions) if ((r.how as any)?.leaf) for (const v of r.vertices) leaf[v] = r.name;
for (let v = 0; v < a.positions.length/3; v++) {
  const d = Math.hypot(a.positions[v*3]-q[0], a.positions[v*3+1]-q[1], a.positions[v*3+2]-q[2]);
  if (d < 0.06) { const m = Math.hypot(...[0,1,2].map(k=>b.positions[v*3+k]-a.positions[v*3+k])); console.log(v, leaf[v], d.toFixed(3), (m*1000).toFixed(2)); }
}
