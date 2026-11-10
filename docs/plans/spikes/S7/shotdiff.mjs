// PSNR / max error of rendered 512x512 screenshots (OUTDIR/shots) against a baseline render.
//   node shotdiff.mjs <three tag> <baseline.glb> <variant.glb,...>
import fs from 'node:fs';
import path from 'node:path';
import { OUTDIR, decodePNG, psnr } from './lib.mjs';
const [T, base, list] = process.argv.slice(2);
const load = (f) => decodePNG(fs.readFileSync(path.join(OUTDIR, 'shots', `${f}.${T}.png`)));
const b = load(base);
for (const f of list.split(',')) {
  const v = load(f);
  let max = 0, diff = 0;
  for (let i = 0; i < b.data.length; i += 4) { let m = 0; for (let c = 0; c < 3; c++) m = Math.max(m, Math.abs(b.data[i + c] - v.data[i + c])); if (m > max) max = m; if (m > 8) diff++; }
  console.log(JSON.stringify({ variant: f, psnr_vs_base: psnr(b.data, v.data), max_channel_err: max, pct_pixels_off_by_more_than_8: +(diff / (b.data.length / 4) * 100).toFixed(3) }));
}
