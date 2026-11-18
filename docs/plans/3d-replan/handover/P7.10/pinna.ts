import fs from "node:fs";
import { vertexRings } from "../../../../../src/core3d/soft/remesh/smooth.ts";
const d = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const P = Float64Array.from(d.dense_female), T = d.T as number[], L = d.label as string[];
const n = P.length / 3;
const R = vertexRings(T, n);
const Q = P.slice();
for (let it = 0; it < 800; it++) for (let v = 0; v < n; v++) if (L[v] === "left_ear") for (let k = 0; k < 3; k++) { let s = 0; for (const u of R[v]) s += Q[u*3+k]; Q[v*3+k] = s / R[v].length; }
const h: Record<number, number> = {};
let pin = 0;
for (let v = 0; v < n; v++) if (L[v] === "left_ear") { const dd = Math.hypot(P[v*3]-Q[v*3], P[v*3+1]-Q[v*3+1], P[v*3+2]-Q[v*3+2]) * 1000; const b = Math.min(20, Math.floor(dd / 2) * 2); h[b] = (h[b] ?? 0) + 1; }
console.log(JSON.stringify(h));
