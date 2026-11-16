import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { bodyUVs } from "../../../../../src/core3d/human/uv.ts";
const female = loadBase("female");
for (const [size, it] of [[512, 20]]) {
const layout = bodyUVs(female, { size, iterations: it });
const T = female.triangles;
const key = (t: number) => [T[t * 3], T[t * 3 + 1], T[t * 3 + 2]].sort((a, b) => a - b).join(",");
const byKey = new Map<string, number>();
for (let t = 0; t < T.length / 3; t++) byKey.set(key(t), t);
const bad = new Map<string, number>();
for (let t = 0; t < T.length / 3; t++) {
  const ch = layout.charts[layout.chartOf[t]].name;
  if (!ch.startsWith("left_")) continue;
  const m = [0, 1, 2].map((k) => female.mirror[T[t * 3 + k]]);
  const mt = byKey.get([...m].sort((a, b) => a - b).join(","))!;
  let worst = 0;
  for (let k = 0; k < 3; k++) {
    const j = [0, 1, 2].find((q) => T[mt * 3 + q] === m[k])!;
    worst = Math.max(worst, Math.abs(layout.uv[mt * 6 + j * 2] - (1 - layout.uv[t * 6 + k * 2])), Math.abs(layout.uv[mt * 6 + j * 2 + 1] - layout.uv[t * 6 + k * 2 + 1]));
  }
  if (worst > 1e-6) { bad.set(ch, (bad.get(ch) ?? 0) + 1); console.log(t, ch, "twin", mt, layout.charts[layout.chartOf[mt]].name, [0,1,2].map((k) => female.positions.slice(T[t*3+k]*3, T[t*3+k]*3+3).join(" ")).join(" | "), worst); }
}
console.log(size, [...bad]);
}
