// H6 proof, item 2: first-person frames (16:9, perspective at the stated fov and near plane) of
// the arms-only part with the weapon, per preset and weapon size; beside each, the same pose from
// the side (whole body) so the arm placement can be judged. Red = crossings on the arms; orange =
// the cut's caps (they must not show in the frame).
// node fp-sheet.ts <sex> <out.png> [tag] [presets] [objects]
import type { Sex } from "../../../../../src/core3d/human/base.ts";
import { fpArms, fpView } from "../../../../../src/core3d/rig/fp.ts";
import type { FpPreset } from "../../../../../src/core3d/rig/fp.ts";
import {
  crossings,
  skinWithCorrectives,
} from "../../../../../src/core3d/rig/index.ts";
import { landmarkAt } from "../../../../../src/core3d/soft/fixed/mesh.ts";
import type { V3 } from "../../../../../src/core3d/rig/math.ts";
import { after, tile } from "../H3/common.ts";
import { sheet } from "../P7.1/render.ts";
import type { Tile } from "../P7.1/render.ts";
import { pistol, rifle } from "./standins.ts";
import { perspective } from "../H5/persp.ts";

const [sex, out, tag = "r1", presetArg, objArg] = process.argv.slice(2) as [
  Sex,
  string,
  string?,
  string?,
  string?,
];
const a = after(sex);
const mesh = { positions: a.f.positions, triangles: a.f.triangles };
const h = { mesh, sk: a.skeleton, w: a.weights, correctives: a.correctives };
const eye = landmarkAt(a.f, "right_eye") as V3;
const arms = fpArms(h);
console.log(arms.reply);
const SKIN: V3 = [0.84, 0.68, 0.58];
const GUN: V3 = [0.3, 0.36, 0.45];
const RED: V3 = [0.95, 0.15, 0.1];
const CAP: V3 = [1, 0.55, 0.1];
const presets = (presetArg ?? "hip,ads,lowered,sprint").split(
  ",",
) as FpPreset[];
const objects = (objArg ?? "rifle,pistol").split(",");
const rows: Tile[][] = [];
const labels: string[][] = [];
const nArms = arms.part.from.length;
const capTri = new Set<number>();
for (let t = 0; t < arms.part.triangles.length / 3; t++)
  for (let k = 0; k < 3; k++)
    if (arms.part.from[arms.part.triangles[3 * t + k]] < 0) capTri.add(t);
for (const obj of objects) {
  const object = (obj === "pistol" ? pistol() : rifle()).object;
  for (const preset of presets) {
    const t0 = performance.now();
    const r = fpView(h, { name: `${obj} ${preset}`, object, eye, preset });
    const ms = Math.round(performance.now() - t0);
    const AP = skinWithCorrectives(
      arms.mesh,
      a.skeleton,
      arms.weights,
      r.pose,
      arms.correctives,
    ).positions;
    const cr = crossings(AP, arms.mesh.triangles);
    const wm = r.hold.mesh;
    const Q = new Float64Array(AP.length + wm.positions.length);
    Q.set(AP);
    Q.set(wm.positions, AP.length);
    const U = new Uint32Array(arms.mesh.triangles.length + wm.triangles.length);
    U.set(arms.mesh.triangles);
    for (let i = 0; i < wm.triangles.length; i++)
      U[arms.mesh.triangles.length + i] = wm.triangles[i] + nArms;
    const nT = arms.mesh.triangles.length / 3;
    const colour = (t: number): V3 =>
      t >= nT ? GUN : capTri.has(t) ? CAP : cr.triangles.has(t) ? RED : SKIN;
    const fp = perspective(Q, U, r.camera, 480, 270, colour);
    // the whole body from the right side, at the same pose
    const BP = skinWithCorrectives(
      mesh,
      a.skeleton,
      a.weights,
      r.pose,
      a.correctives,
    ).positions;
    const nb = BP.length / 3;
    const Q2 = new Float64Array(BP.length + wm.positions.length);
    Q2.set(BP);
    Q2.set(wm.positions, BP.length);
    const U2 = new Uint32Array(a.f.triangles.length + wm.triangles.length);
    U2.set(a.f.triangles);
    for (let i = 0; i < wm.triangles.length; i++)
      U2[a.f.triangles.length + i] = wm.triangles[i] + nb;
    const nT2 = a.f.triangles.length / 3;
    const col2 = (t: number): V3 => (t >= nT2 ? GUN : SKIN);
    const c = r.camera.at;
    const side = tile(
      Q2,
      U2,
      [-1, 0.1, 0.15],
      [0, 1, 0],
      [c[0], c[1] - 0.2, c[2] + 0.15],
      520,
      270,
      undefined,
      col2,
    );
    const side2: Tile = {
      w: 480,
      h: 270,
      img: new Uint8Array(480 * 270 * 3).fill(255),
    };
    for (let y = 0; y < 270; y++)
      for (let x = 0; x < 270; x++)
        for (let q = 0; q < 3; q++)
          side2.img[(y * 480 + x + 105) * 3 + q] =
            side.img[(y * 270 + x) * 3 + q];
    rows.push([fp, side2]);
    const fr = r.frame;
    labels.push([
      `${sex} ${obj} ${preset}: fov ${r.camera.fov}, 16:9; arms ${cr.count} x; cut ring in frame ${fr.ring.inFrame}/${fr.ring.of} (${fr.ring.marginDeg.toFixed(0)} deg out); upper arm ${fr.upperArm}`,
      `side: palms ${r.hold.hands.map((x) => `${x.role} ${x.mm.toFixed(0)} mm`).join(", ")}; body ${r.hold.crossings} x; trigger ${r.hold.trigger?.toFixed(0) ?? "-"} mm; ${ms} ms`,
    ]);
    console.log(
      `${sex} ${obj} ${preset} (${ms} ms): ${r.reply.split("\n").join(" | ")}`,
    );
  }
}
await sheet(
  out,
  rows,
  labels,
  `H6 ${tag} ${sex}: first-person frames (arms-only part + stand-in) and the whole body from the side; red = crossings, orange = cut cap`,
);
console.log(`wrote ${out}`);
