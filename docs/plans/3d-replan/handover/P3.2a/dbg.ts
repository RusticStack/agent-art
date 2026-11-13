import * as B from "../../../../../test/3d/kernel/mesh-seeded-bodies.ts";
import { attempt } from "../../../../../src/core3d/kernel/mesh/seeded.ts";
const body = process.argv[2];
const size = Number(process.argv[3]);
const m = body === "hull" ? B.hullBody() : body === "hand" ? B.handBody() : B.blob();
const r = attempt(m, { size, seed: 1, ...(body === "hull" ? { symmetry: true } : body === "hand" ? { axes: B.handAxes() } : {}) });
console.log(JSON.stringify(r.report.thin));
const P = r.mesh.positions, T = r.mesh.triangles;
const hard = new Set<string>();
for (let i = 0; i < r.mesh.hardEdges.length; i += 2) hard.add(`${r.mesh.hardEdges[i]},${r.mesh.hardEdges[i+1]}`);
const isHard = (a: number, b: number) => hard.has(`${Math.min(a,b)},${Math.max(a,b)}`);
const p = (i: number) => [P[i*3], P[i*3+1], P[i*3+2]];
let n = 0;
for (let t = 0; t < T.length / 3 && n < 8; t++) {
  const v = [T[t*3], T[t*3+1], T[t*3+2]];
  for (let k = 0; k < 3; k++) {
    const a = p(v[k]), b = p(v[(k+1)%3]), c = p(v[(k+2)%3]);
    const u = b.map((x, i) => x - a[i]), w = c.map((x, i) => x - a[i]);
    const ang = Math.acos(Math.max(-1, Math.min(1, (u[0]*w[0]+u[1]*w[1]+u[2]*w[2]) / Math.hypot(...u) / Math.hypot(...w)))) * 180 / Math.PI;
    if (ang < 12) { n++; console.log(`tri ${t} angle ${ang.toFixed(1)} at ${a.map((x) => x.toFixed(3))} edges hard: ${isHard(v[k], v[(k+1)%3])} ${isHard(v[k], v[(k+2)%3])} ${isHard(v[(k+1)%3], v[(k+2)%3])} lens ${Math.hypot(...u).toFixed(3)} ${Math.hypot(...w).toFixed(3)} region ${r.mesh.regions[r.mesh.region[t]].name}`); }
  }
}
