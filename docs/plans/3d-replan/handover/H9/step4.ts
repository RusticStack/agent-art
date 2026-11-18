// H9 proof, step 4 (development time): the firing hand on the rifle's pistol grip and on the pistol.
// Rows: H8 (no grip part: H8's closing, trigger on), H9 trigger "on", H9 trigger "indexed". Views:
// from the eye, from outside (the firing side), along the grip from below, from the far side (the
// thumb), the frame. Prints the section 4 numbers per row.
// node step4.ts <sex> <solved json> <out dir> <rifle|pistol> [support elbow x,y,z]
import { readFileSync, writeFileSync } from "node:fs";
import type { Sex } from "../../../../../src/core3d/human/base.ts";
import { FP_COMPOSITIONS, fpCompose, fpRig } from "../../../../../src/core3d/rig/fparms.ts";
import type { FpComposed, FpComposition, FpRig } from "../../../../../src/core3d/rig/fparms.ts";
import { graspMisses, graspReport, partShape } from "../../../../../src/core3d/rig/grasp.ts";
import { fingerReport } from "../../../../../src/core3d/rig/fpfingers.ts";
import type { V3 } from "../../../../../src/core3d/rig/math.ts";
import { paintOf, person } from "../H8/setup.ts";
import { carbine as carbine8, pistol as pistol8 } from "../H8/weapons.ts";
import { carbine as carbine9, pistol as pistol9 } from "./weapons.ts";
import { sheet, visible } from "./views.ts";

const [sex, keepFile, outDir, kind, elbowS] = process.argv.slice(2) as [Sex, string, string, "rifle" | "pistol", string?];
const p = person(sex, "bare");
const g8 = kind === "rifle" ? carbine8() : pistol8(),
  g9 = kind === "rifle" ? carbine9() : pistol9();
const rig8 = fpRig(p.h, { gun: g8, eye: p.eye, scale: 1.1, cut: 0.7 });
const rig9 = fpRig(p.h, { gun: g9, eye: p.eye, scale: 1.1, cut: 0.7 });
let comp: FpComposition;
if (kind === "rifle") {
  const k = JSON.parse(readFileSync(keepFile, "utf8"))[`${sex}:dressed:rifle:ready`] as { c: FpComposition; fov: number; near?: number };
  for (const r of [rig8, rig9]) {
    r.camera.weaponFov = k.fov;
    r.camera.near = k.near ?? 0.02;
  }
  comp = elbowS ? { ...k.c, support: { ...k.c.support!, elbow: elbowS.split(",").map(Number) as [number, number, number] } } : k.c;
} else comp = { ...FP_COMPOSITIONS.pistol.ready!, grip: "firing" };
const part = g9.frames.parts!.find((x) => x.name === "pistol_grip" || x.name === "pistol_frame")!;
const ps = partShape(part, g9.body);
const rows: [string, FpRig, FpComposed][] = [];
const t0 = performance.now();
rows.push(["H8 (H8 closing, trigger on)", rig8, fpCompose(rig8, comp, { name: "h8" })]);
rows.push(['H9 trigger "on"', rig9, fpCompose(rig9, comp, { name: "on", trigger: "on" })]);
rows.push(['H9 trigger "indexed"', rig9, fpCompose(rig9, comp, { name: "indexed", trigger: "indexed" })]);
const ms = performance.now() - t0;
const lines: string[] = [`${sex} ${kind}: grip section ${ps.section.length} corners; three composes ${(ms / 1000).toFixed(0)} s`];
for (const [label, rig, c] of rows) {
  const n = graspReport(rig, c.pose, ps, "R");
  const trig = c.fire?.trigger ?? (c.fingers.trigger !== undefined ? { state: "on", mm: c.fingers.trigger } : undefined);
  lines.push(`${label}: ${n.reply}`);
  lines.push(
    `  flex ${n.flex.map((f) => f.map((x) => x.toFixed(0)).join("/")).join(", ")}; trigger ${trig ? `${trig.state} pad ${trig.mm.toFixed(1)} mm${"middleMm" in trig && trig.middleMm !== undefined ? `, middle phalanx ${trig.middleMm.toFixed(1)} mm` : ""}` : "none"}; visible ${(visible(rig, c.pose, "R") * 100).toFixed(0)} %; fingers: ${fingerReport(rig, c.pose).reply}`,
  );
  if (c.fire) {
    const gp = c.fire.place;
    lines.push(`  grasp contact ${gp.phi.toFixed(0)} deg, spin ${gp.spin.toFixed(0)} deg, along ${(gp.along * 1000).toFixed(0)} mm, palm miss ${gp.arm.mm.toFixed(1)} mm; misses: ${graspMisses(n).join("; ") || "none"}`);
  }
}
for (const l of lines) console.log(l);
const up = part.frame.axis;
await sheet(
  `${outDir}/s4-${sex}-${kind}.png`,
  `H9 step 4, ${sex} bare, ${kind}: firing hand on the grip; H8, H9 trigger on, H9 indexed`,
  rows.map(([label, rig, c], i) => ({
    label,
    rig,
    pose: c.pose,
    paint: paintOf(rig, p, (i ? g9 : g8).colours),
    side: "R" as const,
    views: [
      ["from the eye", "eye"],
      ["from outside (firing side)", { weapon: [1, -0.3, 0.3] as V3 }],
      ["along the grip from below", { weapon: up }],
      ["from the far side (thumb)", { weapon: [-1, -0.3, 0.3] as V3 }],
    ],
  })),
);
writeFileSync(`${outDir}/s4-${sex}-${kind}.txt`, lines.join("\n") + "\n");
console.log(`wrote ${outDir}/s4-${sex}-${kind}.png`);
