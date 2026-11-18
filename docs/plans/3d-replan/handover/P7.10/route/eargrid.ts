// P7.10 face route (development time): S's own ear seen from the side (along -x) and from behind,
// with a millimetre grid in the template frame (z, y from the eye), to state the ear's corners on.
// Optionally overlays stated points (template names). Usage: node eargrid.ts <out png> [sex]
import sharp from "sharp";
import { surfaceOf, frameOf, headOf } from "./frame.ts";
import { renderTex } from "../render.ts";
type V3 = [number, number, number];
const out = process.argv[2];
const sex = (process.argv[3] ?? "female") as "female" | "male";
const S = surfaceOf(sex);
const fr = frameOf(sex);
const k = fr.scale / 1000;
const { m } = headOf(sex);
const W = 900,
  H = 900,
  px = 9000;
const c: V3 = [
  0.07 * fr.scale,
  fr.eye[1] - 0.005 * fr.scale,
  fr.eye[2] - 0.09 * fr.scale,
];
const zone = (S as any).zone as string[];
const T = S.triangles;
const tile = renderTex(
  S.positions,
  T,
  null,
  null,
  { dir: [1, 0, 0], up: [0, 1, 0] },
  W,
  H,
  c,
  px,
  {
    lighting: "soft",
    faceColour: (t) =>
      [0, 1, 2].some((q) => zone[T[t * 3 + q]] === "ear")
        ? [0.95, 0.75, 0.65]
        : [0.8, 0.8, 0.8],
  },
);
// screen: x = W/2 - (z - c.z) px (right is -z), y = H/2 - (y - c.y) px
const sx = (zmm: number) => W / 2 - (fr.eye[2] + zmm * k - c[2]) * px;
const sy = (ymm: number) => H / 2 - (fr.eye[1] + ymm * k - c[1]) * px;
let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">`;
for (let z = -140; z <= -40; z += 5)
  svg += `<line x1="${sx(z)}" y1="0" x2="${sx(z)}" y2="${H}" stroke="${z % 10 ? "#99c" : "#33a"}" stroke-width="${z % 10 ? 0.6 : 1.2}"/><text x="${sx(z) + 2}" y="12" font-size="10" font-family="Arial">${z % 10 ? "" : z}</text>`;
for (let y = -60; y <= 50; y += 5)
  svg += `<line x1="0" y1="${sy(y)}" x2="${W}" y2="${sy(y)}" stroke="${y % 10 ? "#c99" : "#a33"}" stroke-width="${y % 10 ? 0.6 : 1.2}"/><text x="2" y="${sy(y) - 2}" font-size="10" font-family="Arial">${y % 10 ? "" : y}</text>`;
// stated corners near the ear (left side), by name
m.names.forEach((n, i) => {
  if (n.startsWith("R.")) return;
  const x = m.P[i * 3];
  if (x < 0.05 * fr.scale) return;
  const zz = (m.P[i * 3 + 2] - fr.eye[2]) / k,
    yy = (m.P[i * 3 + 1] - fr.eye[1]) / k;
  svg += `<circle cx="${sx(zz)}" cy="${sy(yy)}" r="3" fill="#0a0"/><text x="${sx(zz) + 4}" y="${sy(yy) - 3}" font-size="11" font-family="Arial" fill="#060">${n}</text>`;
});
svg += `</svg>`;
await sharp(Buffer.from(tile.img), {
  raw: { width: W, height: H, channels: 3 },
})
  .composite([{ input: Buffer.from(svg) }])
  .png()
  .toFile(out);
console.log(out);
