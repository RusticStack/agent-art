// P7.2c check (development time): triangles of a base whose mirrored triangle is missing, by leaf.
// Usage: node asym.ts <folder with base-female.json>
import { loadFrom } from "./geo.ts";

const f = loadFrom(process.argv[2], "female");
const T = f.triangles;
const leaf = new Array<string>(f.positions.length / 3).fill("");
for (const r of f.regions) if ((r.how as { leaf?: boolean })?.leaf) for (const v of r.vertices) leaf[v] = r.name;
const key = (a: number, b: number, c: number) => [a, b, c].sort((x, y) => x - y).join(",");
const have = new Set<string>();
for (let t = 0; t < T.length; t += 3) have.add(key(T[t], T[t + 1], T[t + 2]));
const h = new Map<string, number>();
for (let t = 0; t < T.length; t += 3) {
  const m = [T[t], T[t + 1], T[t + 2]].map((v) => f.mirror[v]);
  if (m.some((x) => x < 0) || !have.has(key(m[0], m[1], m[2]))) {
    const l = leaf[T[t]];
    h.set(l, (h.get(l) ?? 0) + 1);
  }
}
console.log(`asymmetric triangles: ${[...h.values()].reduce((a, b) => a + b, 0)} (${[...h].map(([l, n]) => `${l} ${n}`).join(", ")})`);
