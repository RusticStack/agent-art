// P7.13b proof (development time): a bare chain down the back of the head through the head turn,
// six frames from behind and the side, the colliders drawn as wire.
// Usage: node proof-sim.ts <out png> [female|male] [motion]
import { render, sheet, viewAt } from "../P7.6/render.ts";
import type { Item, Tile, V3 } from "../P7.6/render.ts";
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { baseRig } from "../../../../../src/core3d/human/rig.ts";
import { forward, skinPositions } from "../../../../../src/core3d/rig/pose.ts";
import { rApply } from "../../../../../src/core3d/rig/math.ts";
import {
  scalpFrame,
  scalpGround,
  drapePiece,
  capThickness,
  HAIR_STYLES,
  type CapPart,
  type DrapePart,
} from "../../../../../src/core3d/human/hair/index.ts";
import {
  addHairChains,
  fitColliders,
  simulateHair,
  simLine,
  SIM_MOTIONS,
  CHAIN_DEFAULTS,
  type HairPhysics,
} from "../../../../../src/core3d/human/hair/sim.ts";
import { capsuleItem, rodItem } from "./shapes.ts";

const [out, sex = "female", mname = "turn 60"] = process.argv.slice(2);
const f = loadBase(sex as "female" | "male");
const rig = baseRig(f, { correctives: false });
const st = HAIR_STYLES.shoulder_loose;
const fr = scalpFrame(f, st.hairline ?? {});
const cap = st.parts.find((p) => p.part === "cap") as CapPart;
const g = scalpGround(fr, (u, v) => capThickness(cap, u, v));
const r = drapePiece(
  g,
  st.parts[2] as DrapePart,
  (a) => [a[0], a[1] as number],
  (q) => {
    const [u, v] = fr.uvOf(q);
    return capThickness(cap, u, v);
  },
  0.04,
  1,
);
const pts = r.guides[Math.floor(r.guides.length / 2)].pts;
const n = 4;
const { skeleton } = addHairChains(rig.skeleton, [
  { name: "hair_back", points: pts, bones: n },
]);
const names = Array.from({ length: n }, (_, k) => `hair_back_${k + 1}`);
const at = (b: string) => skeleton.bones[skeleton.byName.get(b)!];
const joints: V3[] = [at(names[0]).head, ...names.map((b) => at(b).tail)];
const radius = names.map(() => 0.006);
const ph: HairPhysics = {
  version: 1,
  units: "metres",
  chains: [
    {
      name: "back",
      joints: names,
      radius,
      stiffness: CHAIN_DEFAULTS.stiffness.slice(0, n),
      damping: CHAIN_DEFAULTS.damping,
      gravity: CHAIN_DEFAULTS.gravity,
      maxAngle: CHAIN_DEFAULTS.maxAngle,
    },
  ],
  colliders: fitColliders(f, rig, [{ joints, radius }]),
};
const m = SIM_MOTIONS.find((x) => x.name === mname)!;
const res = simulateHair(ph, skeleton, m);
console.log(simLine(res.facts));
const times = [0, 0.15, 0.3, 0.6, 1.9, 2.4].filter((t) => t <= m.seconds);
const rows: Tile[][] = [[], []];
const labels: string[][] = [[], []];
for (const t of times) {
  const k = Math.round(t * 60);
  const posed = forward(skeleton, res.poses[k]);
  const B = skinPositions(
    { positions: f.positions, triangles: f.triangles } as never,
    skeleton,
    rig.weights,
    posed,
  ).positions;
  const items: Item[] = [{ P: B, T: f.triangles, colour: [0.82, 0.7, 0.62] }];
  for (const c of ph.colliders) {
    const w = posed.world[skeleton.byName.get(c.bone)!];
    items.push(
      capsuleItem(
        rApply(w, c.offset),
        c.tail ? rApply(w, c.tail) : undefined,
        c.radius,
        [0.15, 0.35, 0.85],
      ),
    );
  }
  const J = res.joints[k][0];
  for (let i = 0; i + 1 < J.length; i++)
    items.push(rodItem(J[i], J[i + 1], 0.006, [0.85, 0.15, 0.1]));
  const c: V3 = [0, fr.centre[1] - 0.1, 0];
  rows[0].push(render(items, viewAt(160, 10), 360, 420, c, 1100));
  rows[1].push(render(items, viewAt(90, 5), 360, 420, c, 1100));
  labels[0].push(`${m.name} t ${t} s, behind`);
  labels[1].push(`t ${t} s, side`);
}
await sheet(
  out,
  rows,
  labels,
  `bare chain (4 bones) on the ${sex} base, colliders as blue wire: ${simLine(res.facts)}`,
);
console.log(out);
