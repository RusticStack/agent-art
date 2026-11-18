// P7.10: measures of S against the source (development time). Usage: node smoothfacts.ts <work>
import fs from "node:fs";
import { vertexRings } from "../../../../../src/core3d/soft/remesh/smooth.ts";
const d = JSON.parse(fs.readFileSync(`${process.argv[2]}/head-smooth.json`, "utf8"));
const zone = (l: string) => l.replace(/^(left|right)_/, "").replace(/_\d$/, "");
for (const sex of ["female", "male"]) {
  const D = d[`dense_${sex}`], S = d[`S_${sex}`], T = d.subT, L = d.subLabel as string[];
  const n = D.length / 3, ns = S.length / 3;
  const dev: Record<string, number[]> = {};
  for (let v = 0; v < n; v++) { const z = zone(L[v]); (dev[z] ??= []).push(Math.hypot(D[v*3]-S[v*3], D[v*3+1]-S[v*3+1], D[v*3+2]-S[v*3+2]) * 1000); }
  const q = (a: number[], p: number) => [...a].sort((x, y) => x - y)[Math.floor((a.length - 1) * p)];
  console.log(sex, "S - source mm (median / p95 / max):", Object.entries(dev).map(([z, a]) => `${z} ${q(a, .5).toFixed(2)}/${q(a, .95).toFixed(2)}/${Math.max(...a).toFixed(2)}`).join(", "));
  // concavity on the cranium above the ear tops
  const N = new Float64Array(ns * 3);
  for (let t = 0; t < T.length; t += 3) { const [a, b, c] = [T[t], T[t+1], T[t+2]]; const u = [0,1,2].map(k => S[b*3+k]-S[a*3+k]), w = [0,1,2].map(k => S[c*3+k]-S[a*3+k]); const nn = [u[1]*w[2]-u[2]*w[1], u[2]*w[0]-u[0]*w[2], u[0]*w[1]-u[1]*w[0]]; for (const v of [a,b,c]) for (let k=0;k<3;k++) N[v*3+k]+=nn[k]; }
  const R = vertexRings(T, ns);
  let earTop = -Infinity; for (let v = 0; v < ns; v++) if (zone(L[v]) === "ear") earTop = Math.max(earTop, S[v*3+1]);
  let cnt = 0, conc = 0, worst = 0, wat = [0,0,0];
  for (let v = 0; v < ns; v++) {
    if (!/^(scalp|forehead)$/.test(zone(L[v])) || S[v*3+1] < earTop || !R[v].length) continue;
    const l = Math.hypot(N[v*3], N[v*3+1], N[v*3+2]) || 1;
    const c = [0,1,2].map(k => R[v].reduce((s, u) => s + S[u*3+k], 0) / R[v].length);
    const h = ((c[0]-S[v*3])*N[v*3] + (c[1]-S[v*3+1])*N[v*3+1] + (c[2]-S[v*3+2])*N[v*3+2]) / l;
    cnt++; if (h > 1e-6) { conc++; if (h > worst) { worst = h; wat = [S[v*3], S[v*3+1], S[v*3+2]]; } }
  }
  console.log(sex, `cranium above the ear tops: ${cnt} points, ${conc} concave (umbrella outward), deepest ${(worst*1000).toFixed(3)} mm at ${wat.map(x=>x.toFixed(3))}`);
}
