// The first-person arms in a .glb: the arms skin, the weapon nodes and a clip, read back and posed
// from the file alone within 1 mm of the toolset at five times.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadBase } from "../../../src/core3d/human/base.ts";
import { baseRig } from "../../../src/core3d/human/rig.ts";
import { landmarkAt } from "../../../src/core3d/soft/fixed/mesh.ts";
import { readGlb, writeGlb } from "../../../src/core3d/backends/gltf.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { compose } from "../../../src/core3d/surface/layers.ts";
import { FP_COMPOSITIONS, fpRig } from "../../../src/core3d/rig/fparms.ts";
import { fpClip, fpClipSpecs } from "../../../src/core3d/rig/fpclips.ts";
import { fpGlbRig, fpReadBack } from "../../../src/core3d/rig/fpglb.ts";
import type { V3 } from "../../../src/core3d/rig/math.ts";
import { testCarbine } from "./fp-gun.ts";

test("fire in a glb: roots move, the weapon kicks, posed from the file within 1 mm at five times", () => {
  const f = loadBase("male");
  const r = baseRig(f);
  const rig = fpRig(
    {
      mesh: { positions: f.positions, triangles: f.triangles },
      sk: r.skeleton,
      w: r.weights,
      correctives: r.correctives,
    },
    { gun: testCarbine(), eye: landmarkAt(f, "right_eye") as V3 },
  );
  const clip = fpClip(
    rig,
    fpClipSpecs(FP_COMPOSITIONS.long as never, "long").fire,
  );
  const nT = rig.mesh.triangles.length / 3;
  const mesh = {
    positions: rig.mesh.positions,
    triangles: Uint32Array.from(rig.mesh.triangles),
    region: Uint32Array.from({ length: nT }, (_, t) => (t < rig.armsT ? 0 : 1)),
    regions: [
      { name: "arms:all", op: "arms" },
      { name: "weapon:all", op: "weapon" },
    ],
    hardEdges: new Uint32Array(0),
  };
  const fl = unwrap(mesh as never, { size: 128 });
  const fm = compose(
    mesh as never,
    fl,
    bake(mesh as never, fl, { occlusion: false }),
    [],
    {},
    {},
    {
      assign: [
        {
          region: "arms:all",
          material: { colour: "#c8a088", roughness: 0.7, metallic: 0 },
        },
        {
          region: "weapon:all",
          material: { colour: "#34373b", roughness: 0.5, metallic: 0.3 },
        },
      ],
    } as never,
  );
  const g = fpGlbRig(rig, [clip]);
  const res = writeGlb(
    { mesh: mesh as never, layout: fl, maps: fm, morphs: g.morphs },
    { name: "fp_arms", rig: g.rig, texelFloor: 0 } as never,
  );
  const back = readGlb(res.glb);
  assert.equal(back.problems.length, 0, back.problems.join("; "));
  for (const n of ["upper_arm.L", "upper_arm.R", "weapon", "weapon_magazine"])
    assert.ok(
      back.rig!.bones.some((b) => b.name === n),
      `${n} written`,
    );
  const ch = back.rig!.clips[0].channels.filter(
    (c) => c.path === "translation",
  );
  assert.ok(ch.length >= 5, `${ch.length} root translation channels`);
  const [rb] = fpReadBack(rig, [clip], back);
  assert.equal(rb.mm.length, 5);
  assert.ok(
    rb.matched > 0.99,
    `${(rb.matched * 100).toFixed(1)} % of the file matched`,
  );
  for (const m of rb.mm) assert.ok(m < 1, `${m.toFixed(3)} mm`);
});
