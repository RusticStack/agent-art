// P7.13b probe: a bare chain down the back of the head through every simulated motion.
// Usage: node probe-sim.ts [female|male] [bones]
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { baseRig } from "../../../../../src/core3d/human/rig.ts";
import {
  scalpFrame,
  scalpGround,
  drapePiece,
  HAIR_STYLES,
  capThickness,
  type DrapePart,
  type CapPart,
} from "../../../../../src/core3d/human/hair/index.ts";
import {
  addHairChains,
  fitColliders,
  simulateHair,
  simLine,
  SIM_MOTIONS,
  CHAIN_DEFAULTS,
} from "../../../../../src/core3d/human/hair/sim.ts";

const [sex = "female", nb = "4"] = process.argv.slice(2);
const f = loadBase(sex as "female" | "male");
const rig = baseRig(f, { correctives: false });
const st = HAIR_STYLES.shoulder_loose;
const fr = scalpFrame(f, st.hairline ?? {});
const cap = st.parts.find((p) => p.part === "cap") as CapPart;
const g = scalpGround(fr, (u, v) => capThickness(cap, u, v));
const back = st.parts[2] as DrapePart;
const r = drapePiece(
  g,
  back,
  (a) => [a[0], a[1] as number],
  (q) => {
    const [u, v] = fr.uvOf(q);
    return capThickness(cap, u, v);
  },
  0.04,
  1,
);
const pts = r.guides[Math.floor(r.guides.length / 2)].pts;
const n = Number(nb);
const { skeleton } = addHairChains(rig.skeleton, [
  { name: "hair_back", points: pts, bones: n },
]);
const names = Array.from({ length: n }, (_, k) => `hair_back_${k + 1}`);
const jointsAt = [
  skeleton.bones[skeleton.byName.get(names[0])!].head,
  ...names.map((b) => skeleton.bones[skeleton.byName.get(b)!].tail),
];
const radius = names.map(() => 0.006);
const colliders = fitColliders(f, rig, [{ joints: jointsAt, radius }]);
console.log(
  colliders
    .map((c) => `${c.name} r ${Math.round(c.radius * 1000)} mm`)
    .join(", "),
);
const ph = {
  version: 1 as const,
  units: "metres" as const,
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
  colliders,
};
for (const m of SIM_MOTIONS) {
  const t0 = performance.now();
  const res = simulateHair(ph, skeleton, m);
  console.log(simLine(res.facts), Math.round(performance.now() - t0), "ms");
}
