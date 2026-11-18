// H9 proof, step 3 (development time): spread about the adducted neutral. Row 1: H8 (base spread 0
// = the rest mesh's fan, range +-10 about it; the step 1 grip on H8's closing). Row 2: H9 (base
// spread at the neutral, range +-10 about it, finger-to-finger capsules). Views: the flat support
// hand from its back and its palm, the step 1 grip from above and along the guard, the frame.
// node step3.ts <sex> <solved json> <out dir> <elbow x,y,z>
import { readFileSync, writeFileSync } from "node:fs";
import type { Sex } from "../../../../../src/core3d/human/base.ts";
import {
  fpCompose,
  fpForward,
  fpRig,
} from "../../../../../src/core3d/rig/fparms.ts";
import type {
  FpComposition,
  FpPose,
  FpRig,
} from "../../../../../src/core3d/rig/fparms.ts";
import { graspReport, partShape } from "../../../../../src/core3d/rig/grasp.ts";
import { spreadNeutral } from "../../../../../src/core3d/rig/fpfingers.ts";
import { handShape } from "../../../../../src/core3d/rig/thumb.ts";
import { dot, norm, qRot, sub } from "../../../../../src/core3d/rig/math.ts";
import type { V3 } from "../../../../../src/core3d/rig/math.ts";
import { paintOf, person } from "../H8/setup.ts";
import { carbine as carbine8 } from "../H8/weapons.ts";
import { carbine as carbine9 } from "./weapons.ts";
import { sheet, visible } from "./views.ts";

const [sex, keepFile, outDir, elbowS] = process.argv.slice(2) as [
  Sex,
  string,
  string,
  string,
];
const kept = JSON.parse(readFileSync(keepFile, "utf8"));
const k = kept[`${sex}:dressed:rifle:ready`] as {
  c: FpComposition;
  fov: number;
  near?: number;
};
const p = person(sex, "bare");
const g8 = carbine8(),
  g9 = carbine9();
const rig8 = fpRig(p.h, { gun: g8, eye: p.eye, scale: 1.1, cut: 0.7 });
const rig9 = fpRig(p.h, { gun: g9, eye: p.eye, scale: 1.1, cut: 0.7 });
for (const r of [rig8, rig9]) {
  r.camera.weaponFov = k.fov;
  r.camera.near = k.near ?? 0.02;
}
const elbow = elbowS.split(",").map(Number) as [number, number, number];
const c8 = fpCompose(rig8, k.c, { name: "h8" });
const t0 = performance.now();
const c9 = fpCompose(
  rig9,
  { ...k.c, support: { ...k.c.support!, elbow } },
  { name: "h9" },
);
const ms = performance.now() - t0;
const ps8 = partShape(
    { ...g9.frames.parts![0], top: 0.0426, keepOut: [] },
    g8.body,
  ),
  ps9 = partShape(g9.frames.parts![0], g9.body);

// the flat hand: every finger joint straight, the base spread at 0 (H8) or at the neutral (H9)
const neutral = spreadNeutral(rig9, "L");
const flat = (rig: FpRig, pose: FpPose, atNeutral: boolean): FpPose => {
  const q: FpPose = { ...pose, angles: pose.angles.map((a) => ({ ...a })) };
  const hs = handShape(rig.sides.L, "L");
  hs.fingers.forEach((ch, f) =>
    ch.forEach(
      (b, i) =>
        (q.angles[b] = {
          x: 0,
          y: 0,
          z: i === 0 && atNeutral ? neutral[f] : 0,
        }),
    ),
  );
  return q;
};
const offMiddle = (rig: FpRig, pose: FpPose) => {
  const P = fpForward(rig, pose);
  const hs = handShape(rig.sides.L, "L");
  const d = (ch: number[]) => norm(sub(P.world[ch[1]].t, P.world[ch[0]].t));
  return hs.fingers.map(
    (ch) =>
      (Math.acos(Math.min(1, dot(d(ch), d(hs.fingers[1])))) * 180) / Math.PI,
  );
};
const f8 = flat(rig8, c8.pose, false),
  f9 = flat(rig9, c9.pose, true);
const lines: string[] = [];
const fx = (a: number[]) => a.map((x) => x.toFixed(1)).join("/");
lines.push(
  `${sex}: adducted neutral of the base spread (index .. little, L) ${fx(neutral)} deg; range +-10 about it`,
);
lines.push(
  `flat hand, each finger off the middle finger: H8 ${fx(offMiddle(rig8, f8))} deg, H9 ${fx(offMiddle(rig9, f9))} deg`,
);
for (const [label, rig, c, ps] of [
  ["H8", rig8, c8, ps8],
  ["H9", rig9, c9, ps9],
] as const) {
  const n = graspReport(rig, c.pose, ps, "L");
  lines.push(`${label} grip: ${n.reply}`);
  lines.push(
    `  flex ${n.flex.map((f) => f.map((x) => x.toFixed(0)).join("/")).join(", ")}; spread off neutral ${fx(n.spread)} (neighbours ${n.spreadStep.toFixed(1)}); visible ${(visible(rig, c.pose, "L") * 100).toFixed(0)} %`,
  );
}
lines.push(
  `H9 compose ${(ms / 1000).toFixed(1)} s; support elbow target ${elbow.join(", ")} (stated)`,
);
for (const l of lines) console.log(l);

const back = (rig: FpRig, pose: FpPose): V3 =>
  qRot(
    fpForward(rig, pose).world[handShape(rig.sides.L, "L").hand].q,
    [0, 0, 1],
  );
const rows = [
  ["H8 (spread 0: the rest fan)", rig8, c8.pose, f8, g8],
  ["H9 (spread at the neutral)", rig9, c9.pose, f9, g9],
] as const;
await sheet(
  `${outDir}/s3-${sex}-spread.png`,
  `H9 step 3, ${sex} bare: spread about the adducted neutral, H8 above, H9 below`,
  rows.map(([label, rig, pose, fl, gun]) => {
    const n = back(rig, fl);
    return {
      label,
      rig,
      pose,
      paint: paintOf(rig, p, gun.colours),
      side: "L" as const,
      views: [
        ["flat hand from its back", { view: n }, { armsOnly: true, pose: fl }],
        [
          "flat hand from its palm",
          { view: [-n[0], -n[1], -n[2]] as V3 },
          { armsOnly: true, pose: fl },
        ],
        ["grip from above", { weapon: [0, -1, 0.15] as V3 }],
        ["along the guard from the muzzle", { weapon: [0, 0.05, -1] as V3 }],
      ],
    };
  }),
);
writeFileSync(`${outDir}/s3-${sex}-spread.txt`, lines.join("\n") + "\n");
console.log(`wrote ${outDir}/s3-${sex}-spread.png`);
