// H7 proof, item 2: one 1280 x 720 first-person frame per composition preset and sex, the H6
// frame of the same preset beside it, and the frame check printed under each.
// node frames.ts <sex> <out dir> <tag> [presets, e.g. rifle:ready,pistol:pistol_two] [--h6 <png>]
import type { Sex } from "../../../../../src/core3d/human/base.ts";
import {
  FP_COMPOSITIONS,
  fpCompose,
  fpFrame,
  fpSkin,
  frameLine,
} from "../../../../../src/core3d/rig/fparms.ts";
import type { FpPresetName } from "../../../../../src/core3d/rig/fparms.ts";
import { background, centreMark, draw, loadTile, writeSheet } from "./render.ts";
import type { Img } from "./render.ts";
import { paintOf, person, rigs } from "./setup.ts";

const args = process.argv.slice(2);
const [sex, outDir, tag = "r1"] = args as [Sex, string, string];
const sel = args[3] && !args[3].startsWith("--") ? args[3] : "rifle:ready,rifle:ads,rifle:lowered,rifle:sprint,pistol:pistol_two";
const h6i = args.indexOf("--h6");
const h6 = h6i >= 0 ? args[h6i + 1] : undefined;
const scaleI = args.indexOf("--scale");
const scale = scaleI >= 0 ? +args[scaleI + 1] : 1;
// the H6 sheet's rows: rifle hip, ads, lowered, sprint, pistol hip, ads, lowered, sprint
const H6ROW: Record<string, number> = {
  "rifle:ready": 0,
  "rifle:ads": 1,
  "rifle:lowered": 2,
  "rifle:sprint": 3,
  "pistol:pistol_two": 4,
  "pistol:ready": 4,
  "pistol:ads": 5,
  "pistol:lowered": 6,
  "pistol:sprint": 7,
};
const p = person(sex);
const R = rigs(p, { scale });
console.log(R.rifle.reply);
const W = 1280,
  H = 720;
const small: { im: Img; left: number; top: number; label: string }[] = [];
let k = 0;
for (const s of sel.split(",")) {
  const [gun, preset] = s.split(":") as ["rifle" | "pistol", FpPresetName];
  const rig = R[gun];
  const comp = FP_COMPOSITIONS[gun === "rifle" ? "long" : "pistol"][preset]!;
  const c = fpCompose(rig, comp, { name: s });
  const f = fpFrame(rig, c.pose, c);
  const P = fpSkin(rig, c.pose);
  const im = draw(background(W, H), P, rig.mesh.triangles, rig.camera.weaponFov, paintOf(rig, p));
  centreMark(im);
  const line = frameLine(`${sex} ${s}`, f);
  const arms = c.arms
    .map(
      (a) =>
        `${a.role} ${a.side}: wrist x ${a.wrist.x.toFixed(0)} z ${a.wrist.z.toFixed(0)}, twist forearm ${a.pronation.forearm.toFixed(0)} hand ${a.pronation.hand.toFixed(0)}, elbow ${a.elbowAngle.toFixed(0)} deg, forearm turned ${a.turned.toFixed(0)} deg off its target`,
    )
    .join("; ");
  console.log(`${line} | ${arms} | ${c.ms.toFixed(0)} ms`);
  const tiles: { im: Img; left: number; top: number; label?: string }[] = [{ im, left: 0, top: 28, label: `${line}\n${arms}\n${c.ms.toFixed(0)} ms; weapon fov ${rig.camera.weaponFov}, world fov ${rig.camera.fov}, arms scale ${scale}` }];
  if (h6 && H6ROW[s] !== undefined) {
    const t = await loadTile(h6, 0, 22 + H6ROW[s] * 288, 480, 270, 640, 360);
    tiles.push({ im: t, left: W + 10, top: 28, label: "H6 frame of the same preset (whole body, camera in the head)" });
  }
  await writeSheet(`${outDir}/frame-${sex}-${gun}-${preset}-${tag}.png`, tiles, W + 660, H + 90, `H7 ${tag} ${sex} ${gun} ${preset}: first-person frame, 1280 x 720`);
  // the small overview: 640 x 360 tiles, two columns
  const sm = await (async () => {
    const sharp = (await import("sharp")).default;
    const buf = await sharp(Buffer.from(im.img), { raw: { width: W, height: H, channels: 3 } }).resize(640, 360).raw().toBuffer();
    return { w: 640, h: 360, img: new Uint8Array(buf) } as Img;
  })();
  small.push({ im: sm, left: (k % 2) * 650, top: 28 + Math.floor(k / 2) * 400, label: `${s}: arms ${Math.round(f.cover.arms * 100)} %, weapon ${Math.round(f.cover.weapon * 100)} %, R ${f.edges.R}, L ${f.edges.L}, ${f.crossings} x` });
  k++;
}
await writeSheet(`${outDir}/frames-${sex}-${tag}.png`, small, 1300, 28 + Math.ceil(k / 2) * 400, `H7 ${tag} ${sex}: presets`);
console.log(`wrote ${outDir}/frames-${sex}-${tag}.png`);
