// H9 proof, step 5 (development time): the pistol's second hand over the firing hand, and the
// support hand on the carbine's magazine and on its charging handle. Pistol rows: H8 (H8 closing),
// H9 (both hands by contact). Carbine rows: magazine, charging handle (graspPlace and graspFingers
// on those parts from the ready composition; the clips call them in step 8). Views: from the eye,
// from the support side, from below, from the firing side, the frame.
// node step5.ts <sex> <solved json> <out dir> <support elbow x,y,z>
import { readFileSync, writeFileSync } from "node:fs";
import type { Sex } from "../../../../../src/core3d/human/base.ts";
import { FP_COMPOSITIONS, fpCompose, fpForward, fpRig, rdf } from "../../../../../src/core3d/rig/fparms.ts";
import type { FpComposition, FpPose, FpRig } from "../../../../../src/core3d/rig/fparms.ts";
import {
  graspFingers,
  graspMisses,
  graspPlace,
  graspReport,
  gunPart,
  handCapsules,
  partShape,
  partWithHand,
  segDist,
} from "../../../../../src/core3d/rig/grasp.ts";
import type { V3 } from "../../../../../src/core3d/rig/math.ts";
import { paintOf, person } from "../H8/setup.ts";
import { carbine as carbine9, pistol as pistol9 } from "./weapons.ts";
import { pistol as pistol8 } from "../H8/weapons.ts";
import { sheet, visible } from "./views.ts";
import type { SheetRow } from "./views.ts";

const [sex, keepFile, outDir, elbowS] = process.argv.slice(2) as [Sex, string, string, string];
const p = person(sex, "bare");
const lines: string[] = [];
const f1 = (x: number) => x.toFixed(1);

/** Hand in hand (support capsules into firing capsules, mm, 0 when apart) and the support finger length on the firing hand. */
function onHand(rig: FpRig, pose: FpPose, handSdf: (q: V3) => number) {
  const sup = handCapsules(rig, pose, "L"),
    fir = handCapsules(rig, pose, "R");
  let deep = 0;
  for (const a of sup) for (const b of fir) deep = Math.max(deep, a.r + b.r - segDist(a.a, a.b, b.a, b.b));
  // finger phalanges (skip the hand bone and the thumb: entries 0..3) touching the firing hand
  let on = 0,
    all = 0;
  for (const c of sup.slice(4)) {
    const L = Math.hypot(c.b[0] - c.a[0], c.b[1] - c.a[1], c.b[2] - c.a[2]);
    all += L;
    let m = Infinity;
    for (const s of [0.15, 0.4, 0.65, 0.9, 1])
      m = Math.min(m, handSdf([c.a[0] + s * (c.b[0] - c.a[0]), c.a[1] + s * (c.b[1] - c.a[1]), c.a[2] + s * (c.b[2] - c.a[2])]) - c.r);
    if (m >= -0.0015 && m <= 0.004) on += L;
  }
  return { deep: deep * 1000, share: on / all };
}

// ---- the pistol in two hands
const g8 = pistol8(),
  g9 = pistol9();
const rig8 = fpRig(p.h, { gun: g8, eye: p.eye, scale: 1.1, cut: 0.7 });
const rig9 = fpRig(p.h, { gun: g9, eye: p.eye, scale: 1.1, cut: 0.7 });
const two = FP_COMPOSITIONS.pistol.pistol_two!;
const t0 = performance.now();
const c8 = fpCompose(rig8, two, { name: "h8" });
const c9 = fpCompose(rig9, two, { name: "h9" });
lines.push(`${sex} pistol in two hands: two composes ${((performance.now() - t0) / 1000).toFixed(0)} s`);
const grip = g9.frames.parts!.find((x) => x.name === "pistol_frame")!;
for (const [label, rig, c] of [
  ["H8", rig8, c8],
  ["H9", rig9, c9],
] as const) {
  const ps2 = partWithHand(partShape({ ...grip, grip: grip.second! }, g9.body), handCapsules(rig, c.pose, "R"));
  const n = graspReport(rig, c.pose, ps2, "L");
  const h = onHand(rig, c.pose, ps2.handSdf);
  const nf = graspReport(rig, c.pose, partShape(grip, g9.body), "R");
  lines.push(`${label} support over the firing hand: ${n.reply}`);
  lines.push(
    `  hand in hand ${f1(h.deep)} mm (most 1); support finger length on the firing hand ${(h.share * 100).toFixed(0)} % (least 50); visible ${(visible(rig, c.pose, "L") * 100).toFixed(0)} %; flex ${n.flex.map((x) => x.map((y) => y.toFixed(0)).join("/")).join(", ")}`,
  );
  lines.push(`  firing hand: ${nf.touching} of 9 phalanges, ${(nf.share * 100).toFixed(0)} %; palm ${f1(nf.palmMm)} mm; trigger ${c.fire?.trigger ? `${c.fire.trigger.state} ${f1(c.fire.trigger.mm)} mm` : c.fingers.trigger !== undefined ? `on ${f1(c.fingers.trigger)} mm` : "none"}`);
  if (label === "H9") lines.push(`  misses: ${graspMisses(n).join("; ") || "none"}`);
}

// ---- the carbine: support hand on the magazine and on the charging handle
const k = JSON.parse(readFileSync(keepFile, "utf8"))[`${sex}:dressed:rifle:ready`] as { c: FpComposition; fov: number; near?: number };
const gc = carbine9();
const rigC = fpRig(p.h, { gun: gc, eye: p.eye, scale: 1.1, cut: 0.7 });
rigC.camera.weaponFov = k.fov;
rigC.camera.near = k.near ?? 0.02;
const elbow = elbowS.split(",").map(Number) as [number, number, number];
const base = fpCompose(rigC, { ...k.c, support: { ...k.c.support!, elbow } }, { name: "ready" });
const aim = { elbow: rdf(elbow), shoulder: rdf(k.c.support!.shoulder) };
const held: [string, FpPose][] = [];
for (const name of ["magazine", "bolt"] as const) {
  const pose: FpPose = { ...base.pose, angles: base.pose.angles.map((a) => ({ ...a })), at: base.pose.at.map((a) => [...a] as V3) };
  const ps = gunPart(rigC, name)!;
  const place = fpForward(rigC, pose).world[rigC.roots.weapon];
  const t1 = performance.now();
  const gp = graspPlace(rigC, pose, place, ps, "L", aim);
  const gf = graspFingers(rigC, pose, place, ps, "L");
  const n = graspReport(rigC, pose, ps, "L");
  lines.push(`carbine support on the ${name === "bolt" ? "charging handle" : name}: ${n.reply}`);
  lines.push(
    `  contact ${gp.phi.toFixed(0)} deg, spin ${gp.spin.toFixed(0)} deg, palm miss ${f1(gp.arm.mm)} mm; flex ${gf.flex.map((x) => x.map((y) => y.toFixed(0)).join("/")).join(", ")}; visible ${(visible(rigC, pose, "L") * 100).toFixed(0)} %; ${((performance.now() - t1) / 1000).toFixed(0)} s; misses: ${graspMisses(n).join("; ") || "none"}`,
  );
  held.push([name, pose]);
}
for (const l of lines) console.log(l);

const views = (): SheetRow["views"] => [
  ["from the eye", "eye"],
  ["from the support side", { weapon: [-1, -0.3, 0.3] as V3 }],
  ["from below", { weapon: [0, 1, 0.25] as V3 }],
  ["from the firing side", { weapon: [1, -0.3, 0.3] as V3 }],
];
await sheet(`${outDir}/s5-${sex}-pistol-two.png`, `H9 step 5, ${sex} bare: pistol in two hands, H8 above, H9 below`, [
  { label: "H8 (H8 closing)", rig: rig8, pose: c8.pose, paint: paintOf(rig8, p, g8.colours), side: "L", views: views() },
  { label: "H9 (both hands by contact)", rig: rig9, pose: c9.pose, paint: paintOf(rig9, p, g9.colours), side: "L", views: views() },
]);
await sheet(
  `${outDir}/s5-${sex}-magazine-bolt.png`,
  `H9 step 5, ${sex} bare: carbine support hand on the magazine (above) and on the charging handle (below)`,
  held.map(([name, pose]) => ({
    label: name === "bolt" ? "charging handle" : "magazine",
    rig: rigC,
    pose,
    paint: paintOf(rigC, p, gc.colours),
    side: "L" as const,
    views: [
      ["from the eye", "eye"],
      ["from the support side", { weapon: [-1, -0.2, 0.2] as V3 }],
      ["from below", { weapon: [0, 1, 0.2] as V3 }],
      ["from the front", { weapon: [0, -0.1, -1] as V3 }],
    ],
  })),
);
writeFileSync(`${outDir}/s5-${sex}.txt`, lines.join("\n") + "\n");
console.log(`wrote ${outDir}/s5-${sex}-pistol-two.png and -magazine-bolt.png`);
