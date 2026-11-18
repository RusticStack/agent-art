// P7.10 (development time): is the neck region mirror-symmetric (each neck vertex's mirror also neck)?
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { regionVertices } from "../../../../../src/core3d/soft/fixed/index.ts";
for (const sex of ["female", "male"] as const) {
  const f = loadBase(sex);
  const P = f.positions;
  const neck = new Set(regionVertices(f, "neck"));
  const odd: string[] = [];
  for (const v of neck) {
    let m = -1,
      bd = 0.0005;
    for (let u = 0; u < P.length / 3; u++) {
      const d = Math.hypot(P[u * 3] + P[v * 3], P[u * 3 + 1] - P[v * 3 + 1], P[u * 3 + 2] - P[v * 3 + 2]);
      if (d < bd) ((bd = d), (m = u));
    }
    if (m < 0 || !neck.has(m)) odd.push(`${v}->${m} at ${[0, 1, 2].map((k) => P[v * 3 + k].toFixed(3))}`);
  }
  console.log(sex, neck.size, "neck vertices;", odd.length, "without a neck mirror:", odd.slice(0, 6).join(" "));
}
