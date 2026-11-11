// V1 + V3 review round: the three evidence ships and the reviewer's three (delta, asym, hauler) on a
// light backdrop: iso, rear (nozzles and glow), side, and a close crop of the canopy sill from a large
// side render. Usage (repository root; needs dist/preview: npx vite build -c vite.preview.config.js):
//   node docs/plans/evidence/V1/review.mjs [scratch dir]
// Writes docs/plans/evidence/V1/review-sheet.png and review-stats.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), repo = path.resolve(here, '../../../..');
const { Engine } = await import(pathToFileURL(path.join(repo, 'src/engine.js')).href);
const { encodePNG, decodePNG } = await import(pathToFileURL(path.join(repo, 'src/png.js')).href);
const scratch = process.argv[2] ?? 'C:/dev-overflow/claude-tmp/V1/evidence-review';
fs.mkdirSync(scratch, { recursive: true });

const load = (f) => { const j = JSON.parse(fs.readFileSync(path.join(here, f), 'utf8')); delete j.action; delete j.overwrite; delete j.name; return j; };
const SHIPS = [['twinboom', 'twinboom.json'], ['manta', 'manta.json'], ['lancer', 'lancer.json'], ['delta (review c1)', 'review/c1.json'], ['asym (review c2)', 'review/c2.json'], ['hauler (review c3)', 'review/c3.json']];
const BG = '#d2d2d2', BGC = [0xd2, 0xd2, 0xd2];
const img = (r) => decodePNG(Buffer.isBuffer(r.image) ? r.image : Buffer.from(r.image, 'base64'));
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
/** Crop [x0, y0, w, h] and scale to S x S (nearest). */
function crop(im, x0, y0, w, h, S) {
  const out = new Uint8ClampedArray(S * S * 4), k = Math.max(w, h) / S;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const sx = Math.min(im.width - 1, Math.max(0, Math.round(x0 + x * k))), sy = Math.min(im.height - 1, Math.max(0, Math.round(y0 + y * k)));
    out.set(im.data.subarray((sy * im.width + sx) * 4, (sy * im.width + sx) * 4 + 4), (y * S + x) * 4);
  }
  return { width: S, height: S, data: out };
}
/** Bounding box of the pixels that differ from the backdrop (the model's silhouette). */
function inkBox(im) {
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let y = 0; y < im.height; y++) for (let x = 0; x < im.width; x++) {
    const i = (y * im.width + x) * 4, d = Math.abs(im.data[i] - BGC[0]) + Math.abs(im.data[i + 1] - BGC[1]) + Math.abs(im.data[i + 2] - BGC[2]);
    if (d > 24) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  }
  return [x0, y0, x1, y1];
}

const rows = [], stats = [];
for (const [label, file] of SHIPS) {
  const home = fs.mkdtempSync(path.join(scratch, 'home-'));
  const e = new Engine({ home });
  const def = load(file);
  const c = await e.run('model_create', { ...def, name: 'ship', overwrite: true, unwrap: false });
  const info = e.run('model_info', { name: 'ship' });
  const p = await e.run('model_preview', { name: 'ship', renderer: 'three', background: BG, size: 300, views: ['iso', 'back', 'side'] });
  // the canopy sill, close: a 1200 px side render cropped around the canopy anchors (side view: nose left)
  const big = img(await e.run('model_preview', { name: 'ship', renderer: 'three', background: BG, size: 1200, views: ['side'] }));
  const A = info.ship?.anchors ?? {}, cn = Object.keys(A).find((k) => k.endsWith('.sill_front'))?.replace('.sill_front', '');
  let close = null;
  if (cn) {
    const [bx0, by0, bx1, by1] = inkBox(big), b = info.bounds_m ?? info.bounds_px;
    const X = (z) => bx0 + ((b.max[2] - z) / (b.max[2] - b.min[2])) * (bx1 - bx0), Y = (y) => by0 + ((b.max[1] - y) / (b.max[1] - b.min[1])) * (by1 - by0);
    const f = A[`${cn}.sill_front`], r = A[`${cn}.sill_rear`], t = A[`${cn}.top`];
    const xa = Math.min(X(f[2]), X(r[2])), xb = Math.max(X(f[2]), X(r[2])), ya = Y(t[1]), yb = Y(Math.min(f[1], r[1]));
    const w = (xb - xa) * 1.5, h = Math.max(yb - ya, 1) * 2.2, sz = Math.max(w, h);
    close = crop(big, (xa + xb) / 2 - sz / 2, (ya + yb) / 2 - sz / 2, sz, sz, 300);
  }
  const views = img(p);
  rows.push(close ? stack([views, close], 'h') : views);
  stats.push({ ship: label, triangles: c.triangles, materials: c.materials.length, warnings: c.warnings || [], stance: c.ship && Object.entries(c.ship).filter(([k]) => k.startsWith('stance')).map(([, v]) => v) });
  await e.close?.();
}
const sheet = stack(rows);
fs.writeFileSync(path.join(here, 'review-sheet.png'), encodePNG(sheet.width, sheet.height, sheet.data));
fs.writeFileSync(path.join(here, 'review-stats.json'), JSON.stringify(stats, null, 1) + '\n');
console.log(JSON.stringify(stats, null, 1));
process.exit(0);
