import fs from "node:fs";
import { checkMesh } from "../../../../../src/core3d/kernel/mesh/validity.ts";
import { makeMesh } from "../../../../../src/core3d/kernel/mesh/types.ts";
const d = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const rep = checkMesh(makeMesh({ positions: Float64Array.from(d.positions), triangles: Uint32Array.from(d.triangles) }), { listLimit: 20 });
console.log(rep.message);
for (const f of rep.faults ?? []) console.log(f.kind, JSON.stringify(f).slice(0, 300));
// open edges
const m = new Map<string, number>();
const T = d.triangles;
for (let t = 0; t < T.length; t += 3) for (let k = 0; k < 3; k++) { const a = T[t + k], b = T[t + (k + 1) % 3]; const key = `${a},${b}`; m.set(key, (m.get(key) ?? 0) + 1); }
let open = 0, dup = 0; for (const [k, c] of m) { const [a, b] = k.split(","); if (!m.has(`${b},${a}`)) { open++; if (open < 6) console.log("open", k, d.label[+a], d.label[+b], [0,1,2].map(i => d.positions[+a*3+i].toFixed(3))); } if (c > 1) dup++; }
console.log("open half-edges", open, "duplicate directed", dup);

