// P7.10 (development time): the scalp edges that turn most (base or a base document folder).
import fs from "node:fs";
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { fixedFromJSON } from "../../../../../src/core3d/soft/fixed/json.ts";
const dir = process.argv[3];
const sex = (process.argv[2] ?? "male") as "male" | "female";
const f = dir ? fixedFromJSON(JSON.parse(fs.readFileSync(`${dir}/base-${sex}.json`, "utf8")).frozen) : loadBase(sex);
const P = f.positions, T = f.triangles;
const leaf = new Array(P.length / 3).fill("?");
for (const r of f.regions) if ((r.how as { leaf?: boolean })?.leaf) for (const v of r.vertices) leaf[v] = r.name;
const nt = T.length / 3;
const N: number[][] = [];
for (let t = 0; t < nt; t++) {
  const a = [0, 1, 2].map((k) => [P[T[t * 3] * 3 + k], P[T[t * 3 + 1] * 3 + k], P[T[t * 3 + 2] * 3 + k]]);
  const u = [a[0][1] - a[0][0], a[1][1] - a[1][0], a[2][1] - a[2][0]], w = [a[0][2] - a[0][0], a[1][2] - a[1][0], a[2][2] - a[2][0]];
  const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
  const l = Math.hypot(...n) || 1;
  N.push(n.map((x) => x / l));
}
const em = new Map<string, number[]>();
for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) {
  const a = T[t * 3 + k], b = T[t * 3 + (k + 1) % 3];
  const key = a < b ? `${a},${b}` : `${b},${a}`;
  (em.get(key) ?? em.set(key, []).get(key)!).push(t);
}
const out: [number, string][] = [];
for (const [key, ts] of em) {
  if (ts.length !== 2) continue;
  const [a, b] = key.split(",").map(Number);
  if (leaf[a] !== "scalp" && leaf[b] !== "scalp") continue;
  const d = (Math.acos(Math.max(-1, Math.min(1, N[ts[0]].reduce((s, x, i) => s + x * N[ts[1]][i], 0)))) * 180) / Math.PI;
  const lab = new Set(ts.flatMap((t) => [0, 1, 2].map((k) => leaf[T[t * 3 + k]])));
  out.push([d, `${[0, 1, 2].map((k) => ((P[a * 3 + k] + P[b * 3 + k]) / 2).toFixed(3))} ${[...lab].join("/")}`]);
}
out.sort((x, y) => y[0] - x[0]);
console.log(out.slice(0, 16).map(([d, s]) => `${d.toFixed(1)} ${s}`).join("\n"));
