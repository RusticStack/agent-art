// H3 diagnostic (development time): which leaf regions the crossing triangles of each bend lie in.
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { BENDS, baseRegionMesh, baseSkeleton, baseWeights } from "../../../../../src/core3d/human/rig.ts";
import { skinPositions, solvePose } from "../../../../../src/core3d/rig/index.ts";
import { crossings } from "../../../../../src/core3d/rig/measure.ts";

const f = loadBase((process.argv[2] as "female") ?? "female");
const { skeleton: sk } = baseSkeleton(f);
const w = baseWeights(f, sk).weights;
const rm = baseRegionMesh(f);
const mesh = { positions: f.positions, triangles: f.triangles };
const extra = process.argv[3] ? [{ name: "try", joint: "", pose: JSON.parse(process.argv[3]) }] : BENDS;
for (const b of extra) {
  const r = solvePose(sk, b.pose);
  const s = skinPositions(mesh, sk, w, r.posed, { method: "linear" });
  const c = crossings(s.positions, f.triangles);
  const count = new Map<string, number>();
  for (const t of c.triangles) {
    const n = rm.regions![rm.region![t]].name;
    count.set(n, (count.get(n) ?? 0) + 1);
  }
  console.log(b.name, c.count, [...count].map(([k, v]) => `${k}:${v}`).join(" "));
}
