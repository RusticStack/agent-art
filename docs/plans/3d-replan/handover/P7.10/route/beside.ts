// P7.10 face route (development time): our head at the target crop's pixel scale (our eye-to-chin
// height drawn as many pixels as the target's), painted and paint off, in a camera close to the
// target's (turn, tilt and roll by eye). With the private crop, writes the side-by-side only to the
// private path given. Usage: node beside.ts <sex> <eye-to-chin px> <crop w> <crop h> <turn> <roll>
//   <out png> [<crop png> <private out png>]
import sharp from "sharp";
import { eyeScene, EYE_COLOURS } from "./eyes.ts";
import { SKIN } from "./sheet.ts";
import { surfaceOf } from "./frame.ts";
import { renderTex } from "../render.ts";
import { sheet } from "../../P7.1/render.ts";
type V3 = [number, number, number];
const [sex, ecPx, cw, ch, turn, roll, out, crop, privOut] = process.argv.slice(
  2,
) as [
  "female" | "male",
  string,
  string,
  string,
  string,
  string,
  string,
  string?,
  string?,
];
const s = eyeScene(sex, {});
const fr = s.fr;
// our eye-to-chin height on S, as the ratios of try.ts measure it
const S = surfaceOf(sex);
let chin = 9;
for (let i = 0; i < S.positions.length / 3; i++)
  if (
    S.positions[i * 3 + 2] > fr.eye[2] - 0.03 &&
    Math.abs(S.positions[i * 3]) < 0.01
  )
    chin = Math.min(chin, S.positions[i * 3 + 1]);
const ec = fr.eye[1] - chin;
const px = Number(ecPx) / ec;
const a = (Number(turn) * Math.PI) / 180,
  r = (Number(roll) * Math.PI) / 180;
const dir: V3 = [
  Math.sin(a) * Math.cos(0.1),
  Math.sin(0.1),
  Math.cos(a) * Math.cos(0.1),
];
const right: V3 = [Math.cos(a), 0, -Math.sin(a)];
const up: V3 = [-Math.sin(r) * right[0], Math.cos(r), -Math.sin(r) * right[2]];
const c: V3 = [0, fr.eye[1] - ec * 0.45, fr.eye[2] - 0.04 * fr.scale];
const col = EYE_COLOURS(sex);
const W = Number(cw),
  H = Number(ch);
const tiles = [
  renderTex(s.P, s.T, null, null, { dir, up }, W, H, c, px, {
    lighting: "soft",
    light: 1.05,
    faceColour: (t) => col[s.zones[t]] ?? SKIN[sex],
  }),
  renderTex(s.P, s.T, null, null, { dir, up }, W, H, c, px, {
    lighting: "key",
  }),
];
await sheet(
  out,
  [tiles],
  [[`${sex}: zone colours, brow bars stand-in, eyeballs`, `${sex}: paint off`]],
  `P7.10 ${sex} head at the target's scale (eye to chin ${ecPx} px)`,
);
console.log(out, `${(px / 1000).toFixed(2)} px per mm`);
if (crop && privOut) {
  const ours = await sharp(out).png().toBuffer();
  const om = await sharp(ours).metadata();
  const tg = await sharp(crop)
    .resize({ height: om.height!, fit: "contain", background: "#ffffff" })
    .png()
    .toBuffer();
  const tm = await sharp(tg).metadata();
  // the crop is scaled with ours so both keep the same pixels per millimetre
  const k = om.height! / H;
  const tgs = await sharp(crop)
    .resize({ width: Math.round(W * k), height: Math.round(H * k) })
    .png()
    .toBuffer();
  void tm;
  await sharp({
    create: {
      width: Math.round(W * k) + om.width!,
      height: om.height!,
      channels: 3,
      background: "#ffffff",
    },
  })
    .composite([
      { input: tgs, left: 0, top: om.height! - Math.round(H * k) },
      { input: ours, left: Math.round(W * k), top: 0 },
    ])
    .png()
    .toFile(privOut);
  console.log(privOut);
}
