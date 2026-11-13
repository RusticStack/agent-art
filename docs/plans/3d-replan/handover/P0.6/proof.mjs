// P0.6 proof sheet: base vector font, strokes and resampling drawn with base functions only.
// node docs/plans/3d-replan/handover/P0.6/proof.mjs <out.png>
import fs from 'node:fs';
import { vfontPixels } from '../../../../../src/base/vfont.js';
import { lineMask, maskOf, ellipse } from '../../../../../src/base/vector.js';
import { blankImage, compose, crop, resampleNearest, resampleBilinear, downscale, signedDistance } from '../../../../../src/base/pixels.js';
import { writePNG } from '../../../../../src/base/image.js';

const out = process.argv[2];
if (!out) throw new Error('usage: proof.mjs <out.png>');
const W = 760, H = 520, sheet = blankImage(W, H, [28, 30, 36, 255]);
const tint = (mask, w, h, rgb) => { const im = blankImage(w, h); for (let i = 0; i < w * h; i++) { im.data[i * 4] = rgb[0]; im.data[i * 4 + 1] = rgb[1]; im.data[i * 4 + 2] = rgb[2]; im.data[i * 4 + 3] = Math.round(mask[i] * 255); } return im; };
let y = 12;
for (const [txt, size, opts] of [['AGENT ART 0123', 48, {}], ['STENCIL CUT 42', 40, { stencil: true }], ['SLANT -/+ 8.5', 32, { slant: 12, weight: 0.3 }], ['SMALL 10PX TEXT', 10, {}]]) {
  const p = vfontPixels(txt, size, opts);
  compose(sheet, tint(p.mask, p.width, p.height, [235, 210, 120]), 12, y);
  y += p.height + 10;
}
// strokes: widths 1..8 px with round joins, an anti-aliased ring
const SW = 360, SH = 150, strokes = new Float32Array(SW * SH);
[1, 2, 3, 5, 8].forEach((w, i) => { const m = lineMask(SW, SH, [[10 + i * 60, 140], [40 + i * 60, 20], [60 + i * 60, 120]], w); for (let k = 0; k < m.length; k++) strokes[k] = Math.max(strokes[k], m[k]); });
const ring = maskOf(SW, SH, [ellipse(330, 75, 26, 60, 96), ellipse(330, 75, 16, 48, 96)], 'evenodd');
for (let k = 0; k < ring.length; k++) strokes[k] = Math.max(strokes[k], ring[k]);
compose(sheet, tint(strokes, SW, SH, [140, 210, 240]), 12, y + 6);
// resampling: a 12 px disc scaled x8 nearest vs bilinear, and a 192 px disc box-downscaled to 24 px then x8 nearest
const disc = (n) => tint(maskOf(n, n, [ellipse(n / 2, n / 2, n * 0.4, n * 0.4, 64)], 'nonzero'), n, n, [200, 120, 220]);
compose(sheet, resampleNearest(disc(12), 96, 96), 400, y + 6);
compose(sheet, resampleBilinear(disc(12), 96, 96), 510, y + 6);
const big = disc(192), ds = downscale(big.data, 192, 192, 24);
compose(sheet, resampleNearest(ds, 96, 96), 620, y + 6);
// signed distance of the ring, shown as bands
const sd = signedDistance(ring, SW, SH), bands = new Float32Array(SW * SH);
for (let k = 0; k < sd.length; k++) bands[k] = Math.abs(sd[k]) < 12 ? (Math.floor(Math.abs(sd[k]) / 3) % 2 ? 0.35 : 0.9) : 0;
compose(sheet, crop(tint(bands, SW, SH, [120, 230, 140]), 280, 0, 100, SH), 400, Math.min(y + 110, H - SH - 4));
fs.writeFileSync(out, writePNG(sheet));
console.log(`wrote ${out} ${W}x${H}`);
