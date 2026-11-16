// H3 item 1 (development time): the weight routes measured on both bases. For each route and
// bend: crossings and volume change with linear blend skinning (what a file plays).
// Usage: node routes.ts [out.txt]
import fs from "node:fs";
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { BENDS, baseWeights, weightRoutes } from "../../../../../src/core3d/human/rig.ts";
import { baseSkeleton } from "../../../../../src/core3d/human/rig.ts";
import { skinPositions, solvePose } from "../../../../../src/core3d/rig/index.ts";
import { bendMeasure } from "../../../../../src/core3d/rig/measure.ts";

const out: string[] = [];
const say = (s: string) => (console.log(s), out.push(s));
for (const sex of ["female", "male"] as const) {
  const f = loadBase(sex);
  const { skeleton: sk } = baseSkeleton(f);
  const mesh = { positions: f.positions, triangles: f.triangles };
  const routes = weightRoutes(f, sk);
  void baseWeights;
  say(`${sex}: bends x routes (linear blend): crossings / volume change %`);
  say(["bend", ...Object.keys(routes)].join(" | "));
  const tot: Record<string, number> = {};
  for (const b of BENDS) {
    const r = solvePose(sk, b.pose);
    const cells = [b.name];
    for (const [name, w] of Object.entries(routes)) {
      const s = skinPositions(mesh, sk, w.weights, r.posed, { method: "linear" });
      const m = bendMeasure(mesh, s.positions);
      tot[name] = (tot[name] ?? 0) + m.crossings.count;
      cells.push(`${m.crossings.count} / ${(m.volumeChange * 100).toFixed(2)}`);
    }
    say(cells.join(" | "));
  }
  say(`total crossings: ${Object.entries(tot).map(([k, v]) => `${k} ${v}`).join(", ")}`);
}
if (process.argv[2]) fs.writeFileSync(process.argv[2], out.join("\n") + "\n");
