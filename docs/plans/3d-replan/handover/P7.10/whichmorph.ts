// P7.10 (development time): which morphs move the vertex nearest a point, and by how much.
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { withHumanMorphs } from "../../../../../src/core3d/human/morphs.ts";
import { posed } from "../../../../../src/core3d/soft/fixed/index.ts";
const [sex, x, y, z] = [process.argv[2] as "male", ...process.argv.slice(3).map(Number)];
const f = withHumanMorphs(loadBase(sex)).fixed;
const P = f.positions;
let at = 0, bd = 9;
for (let v = 0; v < P.length / 3; v++) { const d = Math.hypot(P[v * 3] - x, P[v * 3 + 1] - y, P[v * 3 + 2] - z); if (d < bd) ((bd = d), (at = v)); }
console.log("vertex", at, [0, 1, 2].map((k) => P[at * 3 + k].toFixed(3)).join(","), "gap", (bd * 1000).toFixed(1), "mm");
for (const m of f.morphs) {
  const Q = posed(f, { [m.name]: 1 }) as Float64Array;
  const d = Math.hypot(Q[at * 3] - P[at * 3], Q[at * 3 + 1] - P[at * 3 + 1], Q[at * 3 + 2] - P[at * 3 + 2]);
  if (d > 0.001) console.log(m.name, (d * 1000).toFixed(1), "mm to", [0, 1, 2].map((k) => Q[at * 3 + k].toFixed(3)).join(","));
}
