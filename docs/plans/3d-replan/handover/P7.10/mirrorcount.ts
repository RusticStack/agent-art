import fs from "node:fs";
import { fixedFromJSON } from "../../../../../src/core3d/soft/fixed/json.ts";
for (const file of process.argv.slice(2)) {
  const f = fixedFromJSON(JSON.parse(fs.readFileSync(file, "utf8")).frozen);
  const P = f.positions, n = P.length / 3;
  const key = (x: number, y: number, z: number) => `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`;
  const g = new Map<string, number[]>();
  for (let i = 0; i < n; i++) (g.get(key(P[i*3], P[i*3+1], P[i*3+2])) ?? g.set(key(P[i*3], P[i*3+1], P[i*3+2]), []).get(key(P[i*3], P[i*3+1], P[i*3+2]))!).push(i);
  const lost: string[] = [];
  for (let i = 0; i < n; i++) {
    let ok = false;
    const q = [-P[i*3], P[i*3+1], P[i*3+2]];
    const b = q.map((x) => Math.round(x * 1e4));
    for (let dx = -1; dx <= 1 && !ok; dx++) for (let dy = -1; dy <= 1 && !ok; dy++) for (let dz = -1; dz <= 1 && !ok; dz++)
      for (const j of g.get(`${b[0]+dx},${b[1]+dy},${b[2]+dz}`) ?? []) if (Math.hypot(P[j*3]-q[0], P[j*3+1]-q[1], P[j*3+2]-q[2]) < 1e-4) ok = true;
    if (!ok) lost.push(`(${[P[i*3],P[i*3+1],P[i*3+2]].map(x=>x.toFixed(4))})`);
  }
  console.log(file, n, "without partner", lost.length, lost.slice(0, 8).join(" "));
}
