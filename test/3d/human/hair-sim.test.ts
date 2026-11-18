// Hair physics: chains of hair bones hanging from the head, colliders fitted to the body, and the
// in-repository spring-bone simulation (the scheme an engine runs from the glb extras). A bare
// chain down the back of the head holds still at rest, keeps its bone lengths, never enters a
// collider, swings and settles after a head turn, and does not drift after a run bob.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadBase } from "../../../src/core3d/human/base.ts";
import { baseRig } from "../../../src/core3d/human/rig.ts";
import {
  scalpFrame,
  scalpGround,
  drapePiece,
  capThickness,
  HAIR_STYLES,
  type CapPart,
  type DrapePart,
} from "../../../src/core3d/human/hair/index.ts";
import {
  addHairChains,
  fitColliders,
  simulateHair,
  simLine,
  chainBones,
  SIM_MOTIONS,
  CHAIN_DEFAULTS,
  type HairPhysics,
} from "../../../src/core3d/human/hair/sim.ts";
import type { V3 } from "../../../src/core3d/human/hair/vec.ts";

/** A bare chain along the middle of the back mass of shoulder_loose (a curve over the skull). */
function bareChain(sex: "female" | "male") {
  const f = loadBase(sex);
  const rig = baseRig(f, { correctives: false });
  const st = HAIR_STYLES.shoulder_loose;
  const fr = scalpFrame(f, st.hairline ?? {});
  const cap = st.parts.find((p) => p.part === "cap") as CapPart;
  const g = scalpGround(fr, (u, v) => capThickness(cap, u, v));
  // the back mass of the loose styles before they went on chains: a curve over the skull
  const back: DrapePart = {
    part: "drape",
    root: [
      [95, 0.3],
      [180, 0.26],
      [265, 0.3],
    ],
    flow: "out",
    length: 0.32 * 0.95,
    thick: 0.016,
    gravity: 0.45,
    stiff: 0.2,
    layer: 1,
    ends: 3,
    notch: 0.22,
    split: 0.7,
    feather: 0.15,
    mirror: false,
  };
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
  return { f, rig, skeleton, ph, joints };
}

test("chain bones by free length; colliders fitted to the body clear the rest chain", () => {
  assert.equal(chainBones(0.05), 2);
  assert.equal(chainBones(0.24), 4);
  assert.equal(chainBones(0.6), 6);
  for (const sex of ["female", "male"] as const) {
    const { ph, skeleton } = bareChain(sex);
    const names = ph.colliders.map((c) => c.name);
    assert.deepEqual(names, [
      "cranium",
      "face",
      "neck",
      "shoulder.L",
      "shoulder.R",
      "upper_back",
    ]);
    const cr = ph.colliders[0];
    // a skull, not a point or the whole body (fitted, then cleared of the rest chain)
    assert.ok(cr.radius > 0.06 && cr.radius < 0.11, `cranium ${cr.radius}`);
    for (const c of ph.colliders) {
      assert.ok(skeleton.byName.has(c.bone));
      assert.ok(c.radius >= 0.01 && c.radius < 0.15, `${c.name} ${c.radius}`);
    }
  }
});

test("a bare chain: still at rest, lengths kept, never in a collider, swings and settles after a turn, no drift after a run", () => {
  for (const sex of ["female", "male"] as const) {
    const { ph, skeleton } = bareChain(sex);
    const by = new Map(
      SIM_MOTIONS.map((m) => [m.name, simulateHair(ph, skeleton, m).facts]),
    );
    const line = [...by.values()].map(simLine).join("\n");
    for (const f of by.values()) {
      assert.ok(f.length_error <= 0.005, `${sex} length\n${line}`);
      assert.equal(f.inside, 0, `${sex} collider\n${line}`);
    }
    const still = by.get("still")!;
    assert.ok(still.still_mm <= 2, `${sex} still\n${line}`);
    const turn = by.get("turn 60")!;
    assert.ok(
      turn.tip_peak_mm >= 20 && turn.tip_peak_mm <= 90,
      `${sex} turn peak\n${line}`,
    );
    assert.ok(turn.settle_s <= 1, `${sex} turn settle\n${line}`);
    assert.ok(turn.overshoot <= 0.35, `${sex} turn overshoot\n${line}`);
    const run = by.get("run bob")!;
    assert.ok(run.tip_speed < 6, `${sex} run speed\n${line}`);
    assert.ok(run.end_mm <= 5, `${sex} run drift\n${line}`);
  }
});

test("a simulated frame poses through the skeleton: the chain's tip follows the joints", async () => {
  const { forward } = await import("../../../src/core3d/rig/pose.ts");
  const { ph, skeleton } = bareChain("female");
  const turn = SIM_MOTIONS.find((m) => m.name === "turn 60")!;
  const r = simulateHair(ph, skeleton, turn);
  const k = 20;
  const posed = forward(skeleton, r.poses[k]);
  const last = skeleton.byName.get(ph.chains[0].joints[3])!;
  const tip = posed.world[last];
  const w = r.joints[k][0];
  // the posed tail of the last bone is the simulated tip
  const b = skeleton.bones[last];
  const tail: V3 = [0, b.length, 0];
  const { rApply } = await import("../../../src/core3d/rig/math.ts");
  const t = rApply(tip, tail);
  const d = Math.hypot(t[0] - w[4][0], t[1] - w[4][1], t[2] - w[4][2]);
  assert.ok(d < 0.001, `posed tip ${d * 1000} mm from the simulated one`);
});
