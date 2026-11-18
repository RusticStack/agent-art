// H8 proof, item 5 (development time): clips on the dressed arms rig from the solved compositions.
// Per clip a strip of ten frames; for fire, burst and reload a contact sheet of every frame at 30
// per second. Every frame's fingers are checked against their ranges.
// node clips.ts <sex> <bare|dressed> <out> <tag> <solved json> [rifle:fire,rifle:reload,...]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { Sex } from "../../../../../src/core3d/human/base.ts";
import { FP_COMPOSITIONS } from "../../../../../src/core3d/rig/fparms.ts";
import type { FpComposition } from "../../../../../src/core3d/rig/fparms.ts";
import { fpClip, fpClipSpecs } from "../../../../../src/core3d/rig/fpclips.ts";
import { fingerIssues } from "../../../../../src/core3d/rig/fpfingers.ts";
import { frame, sheet, shrink } from "./render8.ts";
import type { Img } from "../H7/render.ts";
import { paintOf, person, rigs } from "./setup.ts";
import type { Dress } from "./setup.ts";

const args = process.argv.slice(2);
const [sex, dress, outDir, tag, json] = args as [Sex, Dress, string, string, string];
const sel = args[5] ?? "rifle:fire,rifle:reload";
const kept: Record<string, { c: FpComposition; fov: number; near?: number }> = existsSync(json) ? JSON.parse(readFileSync(json, "utf8")) : {};
const p = person(sex, dress);
const R = rigs(p, { scale: 1.1, cut: 0.7 });
const lines: string[] = [];
for (const s of sel.split(",")) {
  const [gun, name] = s.split(":") as ["rifle" | "pistol", string];
  const rig = R[gun];
  const size = gun === "rifle" ? "long" : "pistol";
  const comps: Record<string, FpComposition> = { ...(FP_COMPOSITIONS[size] as Record<string, FpComposition>) };
  for (const pr of ["ready", "ads", "lowered", "sprint", "pistol_two"]) {
    const k = kept[`${sex}:${dress}:${gun}:${pr}`];
    if (k) comps[pr] = k.c;
  }
  const rk = kept[`${sex}:${dress}:${gun}:${gun === "rifle" ? "ready" : "pistol_two"}`];
  if (rk) rig.camera.weaponFov = rk.fov;
  rig.camera.near = 0.02;
  const spec = fpClipSpecs(comps as never, size)[name];
  const clip = fpClip(rig, spec);
  let fingerOff = 0;
  for (const pose of clip.poses) fingerOff += fingerIssues(rig, pose).length;
  const line = `${sex} ${dress} ${s}: ${clip.reply}; finger joints off their ranges over ${clip.poses.length} frames: ${fingerOff}`;
  console.log(line);
  lines.push(line);
  const paint = paintOf(rig, p, R.guns[gun].colours);
  const tiles: { im: Img; left: number; top: number; label?: string }[] = [];
  for (let i = 0; i < 10; i++) {
    const k = Math.round((i * (clip.poses.length - 1)) / 9);
    const im = await shrink(frame(rig, clip.poses[k], paint, 640, 360), 320, 180);
    tiles.push({ im, left: (i % 5) * 325, top: 28 + Math.floor(i / 5) * 205, label: `t ${clip.times[k].toFixed(2)} s, ${clip.report.perFrame[k]} crossings` });
  }
  await sheet(`${outDir}/clip-${sex}-${dress}-${gun}-${name}-${tag}.png`, tiles, 1625, 28 + 2 * 205 + 10, `H8 ${tag} ${sex} ${dress} ${s}: ten frames. ${clip.reply.slice(0, 200)}`);
  if (name === "fire" || name === "reload" || name === "burst") {
    const all: { im: Img; left: number; top: number; label?: string }[] = [];
    const cols = 8;
    for (let k = 0; k < clip.poses.length; k++) {
      const im = await shrink(frame(rig, clip.poses[k], paint, 480, 270), 240, 135);
      all.push({ im, left: (k % cols) * 244, top: 28 + Math.floor(k / cols) * 158, label: `${k}: ${clip.times[k].toFixed(3)} s` });
    }
    await sheet(`${outDir}/contact-${sex}-${dress}-${gun}-${name}-${tag}.png`, all, cols * 244, 28 + Math.ceil(clip.poses.length / cols) * 158, `H8 ${tag} ${sex} ${dress} ${s}: every frame at 30 per second`);
  }
}
writeFileSync(`${outDir}/clips-${sex}-${dress}-${tag}.txt`, lines.join("\n") + "\n");
