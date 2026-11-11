// Prototype sameness measure: silhouette overlap (IoU) from canonical views of bench3d contact sheets.
// For each sheet: front, side, top cells -> mask (pixels that differ from the cell background) ->
// crop to the mask's bounding box -> fit into an N x N grid keeping the aspect ratio, centred ->
// IoU per view between two models; sameness = mean IoU over the three views (1 = same silhouette).
// usage: node sameness.mjs <repo> label=sheet.png ...
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const repo = process.argv[2];
const { decodePNG } = await import(pathToFileURL(path.join(repo, 'src/png.js')).href);
const SH = { size: 384, gap: 10, head: 44, lab: 34 };
const VIEWS = { front: 1, side: 2, top: 4 };
const N = 96;
function cell(img, i) { const c = i % 4, r = Math.floor(i / 4); return [SH.gap + c * (SH.size + SH.gap), SH.head + r * (SH.size + SH.lab + SH.gap) + SH.lab]; }
function mask(img, i) {
  const [cx, cy] = cell(img, i), W = img.width, D = img.data;
  const o0 = ((cy + 2) * W + cx + 2) * 4, bg = [D[o0], D[o0 + 1], D[o0 + 2]];
  const m = new Uint8Array(SH.size * SH.size); let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
  for (let y = 0; y < SH.size; y++) for (let x = 0; x < SH.size; x++) {
    const o = ((cy + y) * W + cx + x) * 4;
    if (Math.abs(D[o] - bg[0]) + Math.abs(D[o + 1] - bg[1]) + Math.abs(D[o + 2] - bg[2]) > 12) { m[y * SH.size + x] = 1; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  }
  const w = x1 - x0 + 1, h = y1 - y0 + 1, s = Math.max(w, h) / N, g = new Uint8Array(N * N);
  const ox = (N - w / s) / 2, oy = (N - h / s) / 2;
  for (let gy = 0; gy < N; gy++) for (let gx = 0; gx < N; gx++) {
    // supersample 3x3 per grid cell, majority vote
    let k = 0;
    for (let sy = 0; sy < 3; sy++) for (let sx = 0; sx < 3; sx++) {
      const x = Math.floor(x0 + (gx - ox + (sx + 0.5) / 3) * s), y = Math.floor(y0 + (gy - oy + (sy + 0.5) / 3) * s);
      if (x >= x0 && x <= x1 && y >= y0 && y <= y1 && m[y * SH.size + x]) k++;
    }
    g[gy * N + gx] = k >= 5 ? 1 : 0;
  }
  return g;
}
const iou = (a, b) => { let i = 0, u = 0; for (let k = 0; k < a.length; k++) { if (a[k] && b[k]) i++; if (a[k] || b[k]) u++; } return u ? i / u : 1; };
const items = process.argv.slice(3).map((s) => { const [label, f] = s.split('='); const img = decodePNG(fs.readFileSync(f)); return { label, m: Object.fromEntries(Object.entries(VIEWS).map(([v, i]) => [v, mask(img, i)])) }; });
const rows = [];
for (let a = 0; a < items.length; a++) for (let b = a + 1; b < items.length; b++) {
  const per = Object.fromEntries(Object.keys(VIEWS).map((v) => [v, +iou(items[a].m[v], items[b].m[v]).toFixed(3)]));
  rows.push({ a: items[a].label, b: items[b].label, ...per, mean: +((per.front + per.side + per.top) / 3).toFixed(3) });
}
console.log(JSON.stringify(rows));
