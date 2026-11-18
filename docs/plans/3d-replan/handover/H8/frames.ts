// H8 proof, items 2 and 4: each preset solved to its drawn target, one row per preset: the drawn
// target, the render, the target's outline over the render, the H7 frame of the same preset; then
// close frames of each hand at 400 px (from the eye and from below). Solved compositions are kept in
// a JSON file so later runs (clips) start from them.
// node frames.ts <sex> <bare|dressed> <out dir> <tag> [presets] [--solve] [--keep <json>] [--h7 <png>] [--scale k]
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import type { Sex } from "../../../../../src/core3d/human/base.ts";
import { FP_COMPOSITIONS, fpCompose } from "../../../../../src/core3d/rig/fparms.ts";
import type { FpComposition, FpPresetName } from "../../../../../src/core3d/rig/fparms.ts";
import { FP_TARGETS, fpMeasure, fpSolveTo, targetResiduals } from "../../../../../src/core3d/rig/fptarget.ts";
import { fingerReport } from "../../../../../src/core3d/rig/fpfingers.ts";
import { loadTile } from "../H7/render.ts";
import type { Img } from "../H7/render.ts";
import { frame, handClose, overlayImg, sheet, shrink, targetImg } from "./render8.ts";
import { paintOf, person, rigs } from "./setup.ts";

const args = process.argv.slice(2);
const [sex, dress, outDir, tag] = args as [Sex, "bare" | "dressed", string, string];
const sel = args[4] && !args[4].startsWith("--") ? args[4] : "rifle:ready,rifle:ads,rifle:lowered,rifle:sprint,pistol:pistol_two";
const opt = (n: string) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : undefined;
};
const solve = args.includes("--solve");
const keepFile = opt("--keep");
const h7 = opt("--h7");
const scale = +(opt("--scale") ?? 1.1);
const cut = +(opt("--cut") ?? 0.7);
const H7ROW: Record<string, number> = { "rifle:ready": 0, "rifle:ads": 1, "rifle:lowered": 2, "rifle:sprint": 3, "pistol:pistol_two": 4 };
const kept: Record<string, { c: FpComposition; fov: number; near?: number }> = keepFile && existsSync(keepFile) ? JSON.parse(readFileSync(keepFile, "utf8")) : {};

const t0 = performance.now();
const p = person(sex, dress);
const R = rigs(p, { scale, cut });
console.log(`${sex} ${dress}: person ${(p.ms / 1000).toFixed(1)} s; ${R.rifle.reply.slice(0, 160)}`);
const rows: { im: Img; left: number; top: number; label?: string }[] = [];
const hands: { im: Img; left: number; top: number; label?: string }[] = [];
let k = 0;
for (const s of sel.split(",")) {
  const [gun, preset] = s.split(":") as ["rifle" | "pistol", FpPresetName];
  const rig = R[gun];
  const target = FP_TARGETS[preset];
  const key = `${sex}:${dress}:${s}`;
  let comp = kept[key]?.c ?? FP_COMPOSITIONS[gun === "rifle" ? "long" : "pistol"][preset]!;
  if (kept[key]) rig.camera.weaponFov = kept[key].fov;
  // the other presets keep the ready preset's weapon field of view
  const readyKey = `${sex}:${dress}:rifle:ready`;
  if (preset !== "ready" && kept[readyKey]) rig.camera.weaponFov = kept[readyKey].fov;
  // the near plane is the preset's own (aim down sights clips the stock)
  rig.camera.near = kept[key]?.near ?? 0.02;
  let solveLine = "";
  if (solve) {
    const rr = (opt("--rounds") ?? "160,20").split(",").map(Number);
    const r = fpSolveTo(rig, target, comp, { fov: preset === "ready" ? [40, 62] : false, rounds: rr[0], elbowRounds: rr[1] });
    comp = r.composition;
    kept[key] = { c: comp, fov: rig.camera.weaponFov, near: rig.camera.near };
    solveLine = r.stages.map((x) => `${x.name} ${x.evals} evals ${(x.ms / 1000).toFixed(0)} s`).join(", ");
    console.log(r.reply);
  }
  const c = fpCompose(rig, comp, { name: s });
  const m = fpMeasure(rig, c.pose);
  const res = targetResiduals(target, m);
  for (const a of c.arms) if (a.mm > 3) res.misses.push(`${a.role} palm ${a.mm.toFixed(1)} mm`);
  if (m.trigger !== undefined && m.trigger > 5) res.misses.push(`trigger pad ${m.trigger.toFixed(1)} mm`);
  const fing = fingerReport(rig, c.pose);
  const paint = paintOf(rig, p, R.guns[gun].colours);
  const im = frame(rig, c.pose, paint);
  const ov = await overlayImg(target, im);
  const tg = await targetImg(target, 640, 360);
  const anchors = Object.entries(res.anchors).map(([n, v]) => `${n} ${v.toFixed(0)}`).join(", ");
  const line1 = `${s}: weapon ${(m.shares.weapon * 100).toFixed(1)} %, arms ${(m.shares.arms * 100).toFixed(1)} % (upper arm ${(m.shares.upper * 100).toFixed(1)} %), support forearm ${m.supportWidth.toFixed(0)} px at the edge, cut ${m.cutPx.toFixed(0)} px out, crossings ${m.crossings} added over rest (${m.crossingsAll} in all), yaw ${m.turn.yaw.toFixed(0)} pitch ${m.turn.pitch.toFixed(0)} roll ${m.turn.roll.toFixed(0)}, fov ${rig.camera.weaponFov.toFixed(1)}`;
  const line2 = `anchor residuals px (720p): ${anchors}; palms ${c.arms.map((a) => `${a.role} ${a.mm.toFixed(1)} mm`).join(", ")}${m.trigger !== undefined ? `, trigger ${m.trigger.toFixed(1)} mm` : ""}; elbows ${c.arms.map((a) => `${a.role} ${a.elbowAngle.toFixed(0)}`).join(", ")}`;
  const line3 = `${res.misses.length ? `misses: ${res.misses.join("; ")}` : "every limit met"}; fingers: ${fing.reply}${solveLine ? `; solve ${solveLine}` : ""}`;
  console.log(line1);
  console.log("  " + line2);
  console.log("  " + line3);
  const top = 28 + k * 430;
  rows.push({ im: tg, left: 0, top, label: `${line1}\n${line2}\n${line3.slice(0, 240)}` });
  rows.push({ im: await shrink(im, 640, 360), left: 650, top });
  rows.push({ im: await shrink(ov, 640, 360), left: 1300, top });
  if (h7 && H7ROW[s] !== undefined) rows.push({ im: await loadTile(h7, (H7ROW[s] % 2) * 650, 28 + Math.floor(H7ROW[s] / 2) * 400, 640, 360, 640, 360), left: 1950, top });
  await sheet(`${outDir}/frame-${sex}-${dress}-${gun}-${preset}-${tag}.png`, [{ im: ov, left: 0, top: 28, label: `${line1}\n${line2}\n${line3}` }], 1280, 28 + 720 + 70, `H8 ${tag} ${sex} ${dress} ${s}: render with the target outline`);
  // hands
  const hk = hands.length / 4;
  const hTop = 28 + hk * 440;
  const F = "R",
    Sd = "L";
  hands.push(
    { im: handClose(rig, c.pose, paint, F, "eye"), left: 0, top: hTop, label: `${s} firing hand, from the eye` },
    { im: handClose(rig, c.pose, paint, F, "outside"), left: 410, top: hTop, label: "firing hand, from outside" },
    { im: handClose(rig, c.pose, paint, Sd, "eye"), left: 820, top: hTop, label: "support hand, from the eye" },
    { im: handClose(rig, c.pose, paint, Sd, "below"), left: 1230, top: hTop, label: "support hand, from below" },
  );
  writeFileSync(`${outDir}/frame-${sex}-${dress}-${gun}-${preset}-${tag}.txt`, `${line1}\n${line2}\n${line3}\n`);
  k++;
}
await sheet(`${outDir}/frames-${sex}-${dress}-${tag}.png`, rows, h7 ? 2600 : 1950, 28 + k * 430, `H8 ${tag} ${sex} ${dress}: drawn target | render | target outline over the render${h7 ? " | H7 frame" : ""} (1280 x 720 shown at half size)`);
await sheet(`${outDir}/hands-${sex}-${dress}-${tag}.png`, hands, 1640, 28 + (hands.length / 4) * 440, `H8 ${tag} ${sex} ${dress}: each hand at 400 px`);
if (keepFile) writeFileSync(keepFile, JSON.stringify(kept, null, 1));
console.log(`wrote ${outDir}/frames-${sex}-${dress}-${tag}.png; ${((performance.now() - t0) / 1000).toFixed(0)} s`);
