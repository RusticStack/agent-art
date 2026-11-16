// Export: a frozen mesh's morphs are written into the glb as named morph targets, and the
// reader reports them with their largest offset.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readGlb, writeGlb } from "../../../src/core3d/backends/gltf.ts";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { compose } from "../../../src/core3d/surface/layers.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import {
  applyFixed,
  freezeMesh,
  morphTargets,
  toRegionMesh,
} from "../../../src/core3d/soft/fixed/index.ts";
import { headMesh } from "./shapes.ts";

test("glb: morph targets named, offsets per written vertex, read back", () => {
  const head = headMesh({ cols: 32, rows: 20 });
  const f = applyFixed(freezeMesh(head.mesh).fixed, [
    { morph: "begin", name: "brow_up" },
    {
      sculpt: "move",
      where: { point: head.at.brow_mid },
      radius: 0.03,
      by: [0, 0.006, 0],
    },
    { morph: "end" },
    { morph: "begin", name: "smile_left" },
    {
      sculpt: "move",
      where: { point: head.at.left_mouth_corner },
      radius: 0.025,
      by: [0.004, 0.006, 0],
      symmetric: false,
    },
    { morph: "end" },
  ]).fixed;
  const mesh = toRegionMesh(f);
  const layout = unwrap(mesh, { size: 128 });
  const b = bake(mesh, layout, { occlusion: false });
  const maps = compose(
    mesh,
    layout,
    b,
    [],
    {},
    {},
    {
      assign: [
        {
          id: "skin",
          material: { colour: "#c09080", roughness: 0.6, metallic: 0 },
        },
      ],
    },
  );
  const targets = morphTargets(f);
  const r = writeGlb(
    { mesh, layout, maps, morphs: targets },
    { name: "head", texelFloor: 0 },
  );
  assert.deepEqual(
    r.facts.morphs?.map((m) => m.name),
    ["brow_up", "smile_left"],
  );
  const back = readGlb(r.glb);
  assert.deepEqual(back.facts.morphs, r.facts.morphs);
  assert.match(
    back.reply,
    /morph targets: brow_up \(largest \d+\.\d mm\), smile_left/,
  );
  assert.doesNotMatch(back.reply, /problem/);
  const m = back.json.meshes[0];
  assert.deepEqual(m.extras.targetNames, ["brow_up", "smile_left"]);
  assert.deepEqual(m.weights, [0, 0]);
  for (const p of m.primitives) assert.equal(p.targets.length, 2);
  assert.ok(Math.abs((back.facts.morphs?.[0].largest_mm ?? 0) - 6) < 0.6);

  // without morphs nothing about targets is written
  const plain = writeGlb(
    { mesh, layout, maps },
    { name: "head", texelFloor: 0 },
  );
  assert.equal(plain.facts.morphs, undefined);
  assert.equal(readGlb(plain.glb).json.meshes[0].extras, undefined);

  // a wrong length is refused with the shape that works
  assert.throws(
    () =>
      writeGlb({
        mesh,
        layout,
        maps,
        morphs: [{ name: "x", offsets: [0, 0, 0] }],
      }),
    /needs 3 per mesh vertex/,
  );
});
