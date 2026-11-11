// V1 + V3 evidence: renders the SV fighters before (spike definitions) and after (rebuilt with the
// ship parts and the clean surface), the third fighter and the stock template, with the three.js
// preview on the mid-grey backdrop (#777777, L* 50), plus a thumbnail strip.
// Usage (repository root; needs dist/preview: npx vite build -c vite.preview.config.js):
//   node docs/plans/evidence/V1/render.mjs [scratch dir]
// Writes docs/plans/evidence/V1/{<ship>-before|after.png, sheet.png, thumbs.png}.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), repo = path.resolve(here, '../../../..');
const { Engine } = await import(pathToFileURL(path.join(repo, 'src/engine.js')).href);
const { encodePNG, decodePNG } = await import(pathToFileURL(path.join(repo, 'src/png.js')).href);
const scratch = process.argv[2] ?? 'C:/dev-overflow/claude-tmp/V1/evidence';
fs.mkdirSync(scratch, { recursive: true });

const sv = (n) => { const j = JSON.parse(fs.readFileSync(path.join(repo, `docs/plans/spikes/SV/${n}.create.json`), 'utf8')); delete j.action; delete j.overwrite; return j; };
const after = (n) => JSON.parse(fs.readFileSync(path.join(here, `${n}.json`), 'utf8'));
const SHIPS = [
  ['template-before', { template: 'fighter', seed: 7, length: 288 }, 'template seed 7 (baseline)'],
  ['twinboom-before', sv('twinboom'), 'SV twin boom'],
  ['twinboom-after', after('twinboom'), 'V1 twin boom'],
  ['manta-before', sv('manta'), 'SV manta'],
  ['manta-after', after('manta'), 'V1 manta'],
  ['lancer-after', after('lancer'), 'V1 lancer (new layout)'],
];
const BG = '#777777';
const img = (r) => decodePNG(Buffer.isBuffer(r.image) ? r.image : Buffer.from(r.image, 'base64'));
/** Stack images (rows of equal width or padded) into one PNG. */
function stack(images, dir = 'v', gap = 6, fill = [32, 35, 42, 255]) {
  const W = dir === 'v' ? Math.max(...images.map((i) => i.width)) : images.reduce((s, i) => s + i.width, 0) + gap * (images.length - 1);
  const H = dir === 'v' ? images.reduce((s, i) => s + i.height, 0) + gap * (images.length - 1) : Math.max(...images.map((i) => i.height));
  const out = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) out.set(fill, i * 4);
  let o = 0;
  for (const im of images) {
    for (let y = 0; y < im.height; y++) for (let x = 0; x < im.width; x++) {
      const X = dir === 'v' ? x : o + x, Y = dir === 'v' ? o + y : y;
      out.set(im.data.subarray((y * im.width + x) * 4, (y * im.width + x) * 4 + 4), (Y * W + X) * 4);
    }
    o += (dir === 'v' ? im.height : im.width) + gap;
  }
  return { width: W, height: H, data: out };
}
const save = (file, im) => fs.writeFileSync(path.join(here, file), encodePNG(im.width, im.height, im.data));

const sheets = [], thumbs = [], stats = [];
for (const [file, def, label] of SHIPS) {
  const home = fs.mkdtempSync(path.join(scratch, 'home-'));
  const e = new Engine({ home });
  const c = await e.run('model_create', { ...def, name: 'fighter', overwrite: true, unwrap: false });
  const p = await e.run('model_preview', { name: 'fighter', renderer: 'three', background: BG, size: 320, views: ['iso', 'front', 'side', 'top'] });
  const sheet = img(p);
  save(`${file}.png`, sheet);
  sheets.push(sheet);
  const t = await e.run('model_preview', { name: 'fighter', renderer: 'three', background: BG, size: 96, views: ['iso', 'top'] });
  thumbs.push(img(t));
  stats.push({ file, label, triangles: c.triangles, materials: c.materials.length, warnings: (c.warnings || []).filter((w) => w.startsWith('livery')), stance: c.ship && Object.entries(c.ship).filter(([k]) => k.startsWith('stance')).map(([, v]) => v) });
  await e.close?.();
}
save('sheet.png', stack(sheets));
save('thumbs.png', stack(thumbs, 'h'));
fs.writeFileSync(path.join(here, 'stats.json'), JSON.stringify(stats, null, 1) + '\n');
console.log(JSON.stringify(stats, null, 1));
process.exit(0);
