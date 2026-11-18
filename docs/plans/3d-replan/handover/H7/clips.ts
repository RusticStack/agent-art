// H7 proof, item 3: the clips on the arms rig. Per clip a strip of eight frames; for fire and
// reload a contact sheet of every frame at 30 per second.
// node clips.ts <sex> <out dir> <tag> [rifle:fire,rifle:reload,...] [--scale 1.1]
import sharp from "sharp";
import type { Sex } from "../../../../../src/core3d/human/base.ts";
import { FP_COMPOSITIONS, fpSkin } from "../../../../../src/core3d/rig/fparms.ts";
import { fpClip, fpClipSpecs } from "../../../../../src/core3d/rig/fpclips.ts";
import { background, draw, writeSheet } from "./render.ts";
import type { Img } from "./render.ts";
import { paintOf, person, rigs } from "./setup.ts";

const args = process.argv.slice(2);
const [sex, outDir, tag = "r1"] = args as [Sex, string, string];
const sel = args[3] && !args[3].startsWith("--") ? args[3] : "rifle:fire,rifle:reload,pistol:fire,pistol:reload";
const si = args.indexOf("--scale");
const scale = si >= 0 ? +args[si + 1] : 1.1;
const p = person(sex);
const R = rigs(p, { scale });
const small = async (im: Img, w: number, h: number): Promise<Img> => {
  const buf = await sharp(Buffer.from(im.img), { raw: { width: im.w, height: im.h, channels: 3 } }).resize(w, h).raw().toBuffer();
  return { w, h, img: new Uint8Array(buf) };
};
for (const s of sel.split(",")) {
  const [gun, name] = s.split(":") as ["rifle" | "pistol", string];
  const rig = R[gun];
  const size = gun === "rifle" ? "long" : "pistol";
  const spec = fpClipSpecs(FP_COMPOSITIONS[size] as never, size)[name];
  const clip = fpClip(rig, spec);
  console.log(`${sex} ${gun} ${clip.reply}`);
  const render = (k: number) => draw(background(640, 360), fpSkin(rig, clip.poses[k]), rig.mesh.triangles, rig.camera.weaponFov, paintOf(rig, p));
  // the strip: eight frames evenly over the clip
  const tiles: { im: Img; left: number; top: number; label?: string }[] = [];
  for (let i = 0; i < 8; i++) {
    const k = Math.round((i * (clip.poses.length - 1)) / 7);
    const im = await small(render(k), 400, 225);
    tiles.push({ im, left: (i % 4) * 405, top: 28 + Math.floor(i / 4) * 250, label: `t ${clip.times[k].toFixed(2)} s, ${clip.report.perFrame[k]} x` });
  }
  await writeSheet(`${outDir}/clip-${sex}-${gun}-${name}-${tag}.png`, tiles, 1620, 28 + 2 * 250, `H7 ${tag} ${sex} ${gun} ${name}: ${clip.reply.slice(0, 220)}`);
  if (name === "fire" || name === "reload" || name === "burst") {
    const all: { im: Img; left: number; top: number; label?: string }[] = [];
    const cols = 8;
    for (let k = 0; k < clip.poses.length; k++) {
      const im = await small(render(k), 240, 135);
      all.push({ im, left: (k % cols) * 244, top: 28 + Math.floor(k / cols) * 158, label: `${k}: ${clip.times[k].toFixed(3)} s` });
    }
    await writeSheet(`${outDir}/contact-${sex}-${gun}-${name}-${tag}.png`, all, cols * 244, 28 + Math.ceil(clip.poses.length / cols) * 158, `H7 ${tag} ${sex} ${gun} ${name}: every frame at 30 per second`);
  }
}
