// P7.1 extra proof (development time): the H2 humanoid skeleton placed from the base body's own
// landmarks, weights by H2's autoWeights, then one arm bent 90 degrees and the hand curled.
// Usage: node pose.ts <dir with base-female.json> <evidence folder> <tag>
// Nothing in rig/ is changed; this only calls it.
import fs from "node:fs";
import path from "node:path";
import { fixedFromJSON, landmarkAt } from "../../../../../src/core3d/soft/fixed/index.ts";
import { makeMesh } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { checkMesh } from "../../../../../src/core3d/kernel/mesh/validity.ts";
import { autoWeights, buildSkeleton, humanoidSkeleton, skinPositions, solvePose } from "../../../../../src/core3d/rig/index.ts";
import { render, sheet, viewAt } from "./render.ts";

type V3 = [number, number, number];
const [dir, ev, tag] = process.argv.slice(2);
fs.mkdirSync(ev, { recursive: true });
const lines: string[] = [];
const say = (s: string) => (console.log(s), lines.push(s));
const rows: ReturnType<typeof render>[][] = [];
const labels: string[][] = [];
for (const sex of ["female", "male"]) {
  const doc = JSON.parse(fs.readFileSync(path.join(dir, `base-${sex}.json`), "utf8"));
  const f = fixedFromJSON(doc.frozen);
  const L = (n: string) => landmarkAt(f, n, f.positions) as V3;
  const mid = (a: V3, b: V3): V3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  const nf = L("neck_front");
  const crown = L("crown");
  // the neck joint sits behind the front of the neck, at the middle of the neck's depth (the body's
  // own back of neck: the crown's z is the head's middle)
  const neck: V3 = [0, nf[1], (nf[2] + crown[2]) / 2 - 0.02];
  const hips = mid(L("left_hip"), L("right_hip"));
  const lm: Record<string, V3> = {
    crown,
    chin: L("chin"),
    neck,
    pelvis: [0, hips[1] + 0.06, hips[2]],
    "shoulder.L": L("left_shoulder"),
    "elbow.L": L("left_elbow"),
    "wrist.L": L("left_wrist"),
    "hand_tip.L": L("left_tip_middle"),
    "thumb_base.L": L("left_knuckle_thumb"),
    "thumb_tip.L": L("left_tip_thumb"),
    "index_base.L": L("left_knuckle_index"),
    "little_base.L": L("left_knuckle_little"),
    "hip.L": L("left_hip"),
    "knee.L": L("left_knee"),
    "ankle.L": L("left_ankle"),
    "toe.L": L("left_toe_2_tip"),
  };
  const spec = humanoidSkeleton(lm, { fingers: "five" });
  const { skeleton: sk, reply } = buildSkeleton(spec);
  say(`${sex}: ${reply.split("\n")[0]}`);
  const m = makeMesh({ positions: f.positions, triangles: f.triangles });
  const aw = autoWeights(m, sk);
  say(`${sex}: weights ${String((aw as { reply?: string }).reply ?? "").split("\n")[0]}`);
  const poses: [string, Parameters<typeof solvePose>[1]][] = [
    ["rest", { name: "rest" }],
    ["arm bent 90", { name: "bend", bones: { "upper_arm.L": { x: 40 }, "forearm.L": { x: 90 } } }],
    ["half-closed hand", { name: "half", bones: { "upper_arm.L": { x: 40 }, "forearm.L": { x: 90 } }, curl: { "hand.L": 0.5 } }],
    ["fist", { name: "fist", bones: { "upper_arm.L": { x: 40 }, "forearm.L": { x: 90 } }, curl: { "hand.L": 1 } }],
  ];
  const row: ReturnType<typeof render>[] = [];
  const lab: string[] = [];
  for (const [name, p] of poses) {
    const r = solvePose(sk, p);
    const s = skinPositions(m, sk, aw.weights, r.posed, { method: "dual_quaternion", keepVolume: 1 });
    const v = checkMesh(makeMesh({ positions: s.positions, triangles: f.triangles }));
    say(`${sex} ${name}: ${v.message}${v.counts["self-intersection"] ? ` (${v.counts["self-intersection"]} crossings)` : ""}`);
    const hand = r.posed.world[sk.byName.get("hand.L")!].t as V3;
    const sh = L("left_shoulder");
    const armC: V3 = [(sh[0] + hand[0]) / 2, (sh[1] + hand[1]) / 2, (sh[2] + hand[2]) / 2];
    for (const [vn, az, el, centre, scale] of [["arm, front", 20, 10, armC, 900], ["arm, side", 80, 10, armC, 900], ["arm, close", 30, 0, hand, 1800]] as [string, number, number, V3, number][]) {
      row.push(render(s.positions, f.triangles, viewAt(az, el), 360, 360, centre, scale, { edges: true }));      lab.push(`${sex} ${name} ${vn}`);
    }
  }
  rows.push(row);
  labels.push(lab);
}
await sheet(path.join(ev, `pose-${tag}.png`), rows, labels, "H2 humanoid skeleton from the base landmarks: left arm raised 40 and bent 90 degrees, hand half closed and in a fist (dual quaternion skinning)");
fs.writeFileSync(path.join(ev, `pose-${tag}.txt`), lines.join("\n") + "\n");
