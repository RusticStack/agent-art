// P7.13b proof (development time): a chained style through one simulated motion, six frames from
// the back three-quarter and the side, hair coloured per facet.
// Usage: node proof-swing.ts <out png> [style] [female|male] [motion]
import { render, sheet, viewAt } from "../P7.6/render.ts";
import type { Item, Tile, V3 } from "../P7.6/render.ts";
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { baseRig } from "../../../../../src/core3d/human/rig.ts";
import { loadMesh } from "../../../../../src/core3d/backends/mesh.ts";
import { forward, skinPositions } from "../../../../../src/core3d/rig/pose.ts";
import {
  buildHair,
  hairRig,
  hairPhysics,
  simulateHair,
  simLine,
  SIM_MOTIONS,
  HAIR_STYLES,
} from "../../../../../src/core3d/human/hair/index.ts";

const [out, name = "shoulder_loose", sex = "female", mname = "turn 60"] =
  process.argv.slice(2);
const lib = await loadMesh();
const f = loadBase(sex as "female" | "male");
const rig = baseRig(f, { correctives: false });
const h = await buildHair(HAIR_STYLES[name], f, { lib });
const hr = hairRig([h], rig.skeleton, {
  triangles: f.triangles,
  weights: rig.weights,
});
const ph = hairPhysics([h], hr, f, rig);
const m = SIM_MOTIONS.find((x) => x.name === mname)!;
const res = simulateHair(ph, hr.skeleton, m);
const times = [0, 0.15, 0.3, 0.6, 1.0, m.seconds].map((t) =>
  Math.min(t, m.seconds),
);
const rows: Tile[][] = [[], []];
const labels: string[][] = [[], []];
for (const t of times) {
  const k = Math.min(res.poses.length - 1, Math.round(t * 60));
  const posed = forward(hr.skeleton, res.poses[k]);
  const B = skinPositions(
    { positions: f.positions, triangles: f.triangles } as never,
    hr.skeleton,
    rig.weights,
    posed,
  ).positions;
  const H = skinPositions(
    { positions: h.positions, triangles: h.triangles } as never,
    hr.skeleton,
    hr.weights,
    posed,
  ).positions;
  const items: Item[] = [
    { P: B, T: f.triangles, colour: [0.82, 0.66, 0.56] },
    { P: H, T: h.triangles, faceColour: h.colour },
  ];
  const c: V3 = [0, h.frame.centre[1] - 0.09, 0];
  rows[0].push(render(items, viewAt(150, 10), 340, 420, c, 1050));
  rows[1].push(render(items, viewAt(30, 5), 340, 420, c, 1050));
  labels[0].push(`${m.name} t ${t} s, back 3/4`);
  labels[1].push(`t ${t} s, front 3/4`);
}
await sheet(
  out,
  rows,
  labels,
  `${name} on chains, ${sex}: ${simLine(res.facts)}`,
);
console.log(out, simLine(res.facts));
