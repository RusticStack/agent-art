// Use helper (not product code): a gridded crop of a picture, for reading picture points by eye.
// Run: node docs/plans/3d-replan/handover/P3.2w/crop.mjs <picture> <out.png> <x0> <y0> <w> <h> <zoom> [grid step px]
// Grid lines every step px (yellow every 100), labelled in picture pixels. Started from the P3.2v helper.
import sharp from "sharp";

const [file, out, x0, y0, w, h, k, stepS] = process.argv.slice(2);
const X0 = +x0;
const Y0 = +y0;
const W = +w;
const H = +h;
const K = +k;
const step = +(stepS || 20);
const img = await sharp(file)
  .extract({ left: X0, top: Y0, width: W, height: H })
  .resize(W * K, H * K, { kernel: "nearest" })
  .png()
  .toBuffer();
let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W * K}" height="${H * K}">`;
for (let x = Math.ceil(X0 / step) * step; x < X0 + W; x += step)
  svg += `<line x1="${(x - X0) * K}" y1="0" x2="${(x - X0) * K}" y2="${H * K}" stroke="${x % 100 ? "#0f0" : "#ff0"}" stroke-opacity="0.45" stroke-width="1"/><text x="${(x - X0) * K + 2}" y="12" fill="#ff0" font-size="11">${x}</text>`;
for (let y = Math.ceil(Y0 / step) * step; y < Y0 + H; y += step)
  svg += `<line x1="0" y1="${(y - Y0) * K}" x2="${W * K}" y2="${(y - Y0) * K}" stroke="${y % 100 ? "#0f0" : "#ff0"}" stroke-opacity="0.45" stroke-width="1"/><text x="2" y="${(y - Y0) * K - 2}" fill="#ff0" font-size="11">${y}</text>`;
svg += `</svg>`;
await sharp(img)
  .composite([{ input: Buffer.from(svg), left: 0, top: 0 }])
  .png()
  .toFile(out);
