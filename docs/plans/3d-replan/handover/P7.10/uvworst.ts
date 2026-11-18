import { loadBase } from "../../../../../src/core3d/human/base.ts";
const f = loadBase("female");
const P = f.positions, T = f.triangles, U = f.carried.uv!;
const leaf = new Array(P.length / 3).fill("?");
for (const r of f.regions) if ((r.how as any)?.leaf) for (const v of r.vertices) leaf[v] = r.name;
const out: [number, string][] = [];
for (let t = 0; t < T.length / 3; t++) {
  const a = [0,1,2].map(k => [P[T[t*3]*3+k], P[T[t*3+1]*3+k], P[T[t*3+2]*3+k]]);
  const e1 = [a[0][1]-a[0][0], a[1][1]-a[1][0], a[2][1]-a[2][0]], e2 = [a[0][2]-a[0][0], a[1][2]-a[1][0], a[2][2]-a[2][0]];
  const l1 = Math.hypot(...e1); const x = e1.map(v => v / l1); const d = e2[0]*x[0]+e2[1]*x[1]+e2[2]*x[2]; const y = e2.map((v,i) => v - d*x[i]); const ly = Math.hypot(...y);
  const q = [[0,0],[l1,0],[d,ly]];
  const u = [0,1,2].map(k => [U[t*6+k*2], U[t*6+k*2+1]]);
  // jacobian from q to u
  const du1 = [u[1][0]-u[0][0], u[1][1]-u[0][1]], du2 = [u[2][0]-u[0][0], u[2][1]-u[0][1]];
  const det = l1 * ly; if (!det) continue;
  const J = [[(du1[0]*ly - du2[0]*0 - du1[0]*0)/det, 0],[0,0]];
  // solve J * [l1,0] = du1, J * [d,ly] = du2
  const a11 = du1[0]/l1, a21 = du1[1]/l1, a12 = (du2[0] - a11*d)/ly, a22 = (du2[1] - a21*d)/ly;
  const E = a11*a11+a21*a21, F = a11*a12+a21*a22, G = a12*a12+a22*a22;
  const tr = (E+G)/2, df = Math.sqrt(((E-G)/2)**2 + F*F);
  const s1 = Math.sqrt(tr+df), s2 = Math.sqrt(Math.max(tr-df, 1e-30));
  void J;
  out.push([s1/s2, `${t} ${T[t*3]} ${[0,1,2].map(k=>leaf[T[t*3+k]]).join("/")} at ${[0,1,2].map(k => ((a[k][0]+a[k][1]+a[k][2])/3).toFixed(3))}`]);
}
out.sort((x, y) => y[0] - x[0]);
console.log(out.slice(0, 10).map(([s, w]) => s.toFixed(1) + " " + w).join("\n"));
