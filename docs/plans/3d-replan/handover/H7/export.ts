// H7 proof, item 4: one glb with the arms skin, the weapon nodes and every clip, read back and
// compared at five times per clip; a second glb with the stand-in swapped for another weapon mesh
// with its own stated grip frames.
// node export.ts <sex> <out dir> <tag> [--quick]
import fs from "node:fs";
import path from "node:path";
import type { Sex } from "../../../../../src/core3d/human/base.ts";
import { readGlb, writeGlb } from "../../../../../src/core3d/backends/gltf.ts";
import { FP_COMPOSITIONS, fpRig } from "../../../../../src/core3d/rig/fparms.ts";
import type { FpGun, FpRig } from "../../../../../src/core3d/rig/fparms.ts";
import { fpClip, fpClipSpecs } from "../../../../../src/core3d/rig/fpclips.ts";
import type { FpClip } from "../../../../../src/core3d/rig/fpclips.ts";
import { fpGlbRig, fpReadBack } from "../../../../../src/core3d/rig/fpglb.ts";
import { boxMesh, cylinderMesh, joinMeshes, pistolGripMesh } from "../../../../../src/core3d/rig/grip.ts";
import { norm } from "../../../../../src/core3d/rig/math.ts";
import type { V3 } from "../../../../../src/core3d/rig/math.ts";
import { unwrap } from "../../../../../src/core3d/surface/unwrap.ts";
import { bake } from "../../../../../src/core3d/surface/bake.ts";
import { compose } from "../../../../../src/core3d/surface/layers.ts";
import { person, rigs } from "./setup.ts";

const args = process.argv.slice(2);
const [sex, outDir, tag = "e1"] = args as [Sex, string, string];
const quick = args.includes("--quick");
const say = (s: string) => console.log(s);

/** Arms one region, the weapon parts another; unwrapped, skin and grey materials. */
function write(rig: FpRig, clips: FpClip[], file: string) {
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
  const fl = unwrap(mesh as never, { size: 512 });
  const fm = compose(mesh as never, fl, bake(mesh as never, fl, { occlusion: false }), [], {}, {}, {
    assign: [
      { id: "skin", region: "arms:all", material: { colour: "#c8a088", roughness: 0.7, metallic: 0 } },
      { id: "weapon", region: "weapon:all", material: { colour: "#34373b", roughness: 0.5, metallic: 0.3 } },
    ],
  } as never);
  const g = fpGlbRig(rig, clips);
  const res = writeGlb({ mesh: mesh as never, layout: fl, maps: fm, morphs: g.morphs }, { name: "fp_arms", rig: g.rig, file, texelFloor: 0 } as never);
  const back = readGlb(fs.readFileSync(file));
  say(`${path.basename(file)}: ${res.facts.bytes} bytes, ${back.problems.length} problems${back.problems.length ? ` (${back.problems.slice(0, 2).join("; ")})` : ""}, ${back.rig?.bones.length} joints, clips ${back.rig?.clips.map((c) => c.name).join(", ")}, ${back.rig?.targets?.length ?? 0} morph targets`);
  let worst = 0;
  for (const r of fpReadBack(rig, clips, back)) {
    worst = Math.max(worst, ...r.mm);
    say(`  read back "${r.clip}" at ${r.times.map((t) => t.toFixed(2)).join(", ")} s: ${r.mm.map((m) => m.toFixed(3)).join(", ")} mm (${(r.matched * 100).toFixed(1)} % of file vertices matched)`);
  }
  say(`  worst ${worst.toFixed(3)} mm over every clip and time`);
}

const p = person(sex);
const R = rigs(p, { scale: 1.1 });
const names = quick ? ["fire", "reload"] : Object.keys(fpClipSpecs(FP_COMPOSITIONS.long as never, "long"));
const specs = fpClipSpecs(FP_COMPOSITIONS.long as never, "long");
const clips = names.map((n) => fpClip(R.rifle, specs[n]));
for (const c of clips) say(c.reply);
write(R.rifle, clips, path.join(outDir, `fp-arms-${sex}-rifle-${tag}.glb`));

// the swap: another weapon mesh (a bullpup-shaped carbine of simple forms) with its own frames
function otherGun(): FpGun {
  const gAxis = norm([0, 1, 0.2]);
  const grip: V3 = [0, -0.085, 0.12];
  return {
    name: "swapped carbine",
    body: joinMeshes([
      boxMesh([0, 0.0, 0.0], [0.056, 0.09, 0.42]),
      cylinderMesh([0, 0.01, 0.26], [0, 0, 1], 0.02, 0.18, 12),
      cylinderMesh([0, 0.06, 0.06], [0, 0, 1], 0.018, 0.16, 10),
      pistolGripMesh(grip, gAxis, [0, 0, 1], { width: 0.032, depth: 0.046, height: 0.105 }),
      boxMesh([0, -0.05, 0.16], [0.006, 0.02, 0.007]),
      boxMesh([0, -0.06, 0.25], [0.03, 0.06, 0.05]),
    ]),
    magazine: boxMesh([0, -0.09, -0.12], [0.026, 0.12, 0.06]),
    bolt: boxMesh([0.036, 0.02, 0.1], [0.02, 0.012, 0.016]),
    frames: {
      grip: { at: grip, axis: gAxis, front: [0, 0, 1] },
      trigger: [0, -0.05, 0.164],
      fore: { at: [0, -0.06, 0.25], axis: [0, 0, 1] },
      sight: { rear: [0, 0.078, 0.0], front: [0, 0.078, 0.14] },
      magazine: { at: [0, -0.045, -0.12], out: [0, -1, 0] },
      bolt: { at: [0.036, 0.02, 0.1], pull: [0, 0, -0.06] },
      muzzle: [0, 0.01, 0.35],
    },
  };
}
const R2 = fpRig(p.h, { gun: otherGun(), eye: p.eye, scale: 1.1 });
const clips2 = ["fire", "reload"].map((n) => fpClip(R2, specs[n]));
for (const c of clips2) say(`swapped: ${c.reply}`);
write(R2, clips2, path.join(outDir, `fp-arms-${sex}-swapped-${tag}.glb`));
