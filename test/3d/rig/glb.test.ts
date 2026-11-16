// The rig in a .glb: skeleton, weights, inverse bind matrices and a clip written by writeGlb,
// read back by readGlb, and the loaded file posed from the file alone matches the toolset's own
// linear skinning of the same pose.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  compareGlbFacts,
  readGlb,
  writeGlb,
} from "../../../src/core3d/backends/gltf.ts";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { compose } from "../../../src/core3d/surface/layers.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import {
  autoWeights,
  buildClip,
  buildSkeleton,
  glbRig,
  poseGlb,
  sampleClip,
  skinPositions,
  forward,
} from "../../../src/core3d/rig/index.ts";
import { tube } from "./rigshapes.ts";

function arm() {
  const mesh = tube(0.6, 0.05, 25, 12);
  const sk = buildSkeleton({
    bones: [
      { name: "upper", head: [0, 0, 0], tail: [0.3, 0, 0], bend: [0, 0, 1] },
      {
        name: "lower",
        parent: "upper",
        head: [0.3, 0, 0],
        tail: [0.6, 0, 0],
        bend: [0, 0, 1],
      },
    ],
  }).skeleton;
  const w = autoWeights(mesh, sk).weights;
  const layout = unwrap(mesh, { size: 128 });
  const maps = compose(
    mesh,
    layout,
    bake(mesh, layout, { occlusion: false }),
    [],
    {},
    {},
    {
      assign: [
        {
          id: "skin",
          material: { colour: "#b09070", roughness: 0.6, metallic: 0 },
        },
      ],
    },
  );
  return { mesh, sk, w, layout, maps };
}

/** Largest distance between the file's posed vertices and the toolset's, matched by rest place. */
function worst(
  rest: Float64Array,
  posed: Float64Array,
  fileRest: number[],
  filePosed: Float64Array,
): number {
  const key = (x: number, y: number, z: number) =>
    `${Math.round(x * 1e5)},${Math.round(y * 1e5)},${Math.round(z * 1e5)}`;
  const at = new Map<string, number>();
  for (let v = 0; v < rest.length / 3; v++)
    at.set(key(rest[3 * v], rest[3 * v + 1], rest[3 * v + 2]), v);
  let w = 0;
  for (let v = 0; v < fileRest.length / 3; v++) {
    const u = at.get(
      key(fileRest[3 * v], fileRest[3 * v + 1], fileRest[3 * v + 2]),
    );
    assert.ok(u !== undefined, `file vertex ${v} has no toolset vertex`);
    for (let c = 0; c < 3; c++)
      w = Math.max(w, Math.abs(filePosed[3 * v + c] - posed[3 * u + c]));
  }
  return w;
}

test("glb rig: skin, joints and a clip written and read back; the loaded file poses like the toolset", () => {
  const a = arm();
  const { clip } = buildClip(a.sk, {
    name: "raise",
    keys: [
      { t: 0, pose: "rest" },
      { t: 0.5, pose: { name: "half", bones: { lower: { x: 60 } } } },
      {
        t: 1,
        pose: { name: "up", bones: { upper: { z: 40 }, lower: { x: 110 } } },
      },
    ],
  });
  const res = writeGlb(
    { mesh: a.mesh, layout: a.layout, maps: a.maps },
    { name: "arm", rig: glbRig(a.sk, a.w, { clips: [clip] }) },
  );
  assert.match(
    res.reply,
    /skin: 2 joints \(rest pose as bind pose\), up to [1-4] bones per vertex \(JOINTS_0, WEIGHTS_0\), linear blend in any player; clips: raise/,
  );
  const back = readGlb(res.glb);
  assert.deepEqual(back.problems, []);
  assert.deepEqual(compareGlbFacts(res.facts, back.facts), []);
  assert.equal(
    back.facts.nodes.length,
    1,
    "joints are not reported as empties",
  );
  assert.match(
    back.reply,
    /skin: 2 joints, up to \d bones per vertex; clips: raise/,
  );
  const r = back.rig!;
  assert.deepEqual(
    r.bones.map((b) => [b.name, b.parent]),
    [
      ["upper", -1],
      ["lower", 0],
    ],
  );
  // rest: the file's own skinning gives the rest mesh back
  const rest0 = poseGlb(back);
  for (let i = 0; i < r.positions.length; i++)
    assert.ok(Math.abs(rest0.positions[i] - r.positions[i]) < 1e-5);
  // posed: at a key and between keys the file matches the toolset's linear skinning
  for (const t of [0.5, 0.75, 1]) {
    const mine = skinPositions(
      a.mesh,
      a.sk,
      a.w,
      forward(a.sk, sampleClip(a.sk, clip, t)),
    ).positions;
    const file = poseGlb(back, "raise", t);
    const d = worst(a.mesh.positions, mine, r.positions, file.positions);
    assert.ok(d < 5e-4, `t ${t}: file and toolset differ by ${d} m`);
  }
  assert.throws(
    () => poseGlb(back, "walk"),
    /no clip "walk"; the file has: raise/,
  );
});

test("glb rig: refusals and the method warning", () => {
  const a = arm();
  const rig = glbRig(a.sk, a.w, { method: "dual_quaternion", keepVolume: 1 });
  assert.throws(
    () =>
      writeGlb(
        { mesh: a.mesh, layout: a.layout, maps: a.maps },
        { rig, nodes: "bodies" },
      ),
    /a rig is written with one map set, merged nodes and the toolset's axes; here: nodes "bodies"/,
  );
  assert.throws(
    () =>
      writeGlb(
        { mesh: a.mesh, layout: a.layout, maps: a.maps },
        { rig, axes: { forward: "+X" } },
      ),
    /turned axes/,
  );
  const res = writeGlb(
    { mesh: a.mesh, layout: a.layout, maps: a.maps },
    { rig },
  );
  assert.match(
    res.reply,
    /WARNING: this body is skinned in the toolset by dual quaternions with the volume correction; a file plays linear blend only/,
  );
  assert.throws(
    () =>
      poseGlb(
        readGlb(writeGlb({ mesh: a.mesh, layout: a.layout, maps: a.maps }).glb),
      ),
    /the file has no skin/,
  );
});
