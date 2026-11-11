// Joins each <case>-before.png and <case>-after.png (written by sheets.mjs) side by side into
// <case>-before-after.png: before on the left, after on the right, 8 px white gap.
//   node docs/plans/evidence/P1.1/sheet.mjs [dir, default: this folder]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePNG, encodePNG } from '../../../../src/png.js';

const dir = path.resolve(process.argv[2] || path.dirname(fileURLToPath(import.meta.url)));
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('-before.png'))) {
  const name = f.slice(0, -'-before.png'.length), af = path.join(dir, `${name}-after.png`);
  if (!fs.existsSync(af)) continue;
  const a = decodePNG(fs.readFileSync(path.join(dir, f))), b = decodePNG(fs.readFileSync(af));
  const gap = 8, W = a.width + gap + b.width, H = Math.max(a.height, b.height), out = new Uint8ClampedArray(W * H * 4).fill(255);
  const blit = (img, x0) => { for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) for (let c = 0; c < 4; c++) out[((y * W) + x0 + x) * 4 + c] = img.data[(y * img.width + x) * 4 + c]; };
  blit(a, 0); blit(b, a.width + gap);
  fs.writeFileSync(path.join(dir, `${name}-before-after.png`), encodePNG(W, H, out));
  console.error(`${name}-before-after.png ${W}x${H}`);
}
