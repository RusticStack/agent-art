// SV spike measurements: kit texture luminance + line density, sheet luminance of the ship pixels.
// usage: node measure.mjs <repo> <sheet.png ...>
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const repo = process.argv[2];
const imp = (p) => import(pathToFileURL(path.join(repo, p)).href);
const { paintKit } = await imp('src/kittex.js');
const { decodePNG } = await imp('src/png.js');
const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const Y = (r, g, b) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b); // relative luminance 0..1
const L = (r, g, b) => { const y = Y(r, g, b); return y > 0.008856 ? 116 * Math.cbrt(y) - 16 : 903.3 * y; }; // CIE L* 0..100
const out = { kit: {}, sheets: {} };
for (const name of ['hull', 'hull_dark', 'metal', 'metal_dark', 'armor', 'slab']) {
  const p = paintKit(name);
  let s = 0, n = 0, edges = 0, darkLines = 0; const ls = [];
  for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) {
    const o = (y * p.w + x) * 4, l = L(p.color[o], p.color[o + 1], p.color[o + 2]);
    ls.push(l); s += l; n++;
  }
  const mean = s / n, sd = Math.sqrt(ls.reduce((a, v) => a + (v - mean) ** 2, 0) / n);
  // edge density: share of horizontal+vertical neighbour pairs with |dL*| > 8 (a visible line)
  let pairs = 0;
  for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) {
    const a = ls[y * p.w + x];
    if (x + 1 < p.w) { pairs++; if (Math.abs(a - ls[y * p.w + x + 1]) > 8) edges++; }
    if (y + 1 < p.h) { pairs++; if (Math.abs(a - ls[(y + 1) * p.w + x]) > 8) edges++; }
    if (a < mean - 15) darkLines++;
  }
  out.kit[name] = { size: [p.w, p.h], mean_Lstar: +mean.toFixed(1), sd_Lstar: +sd.toFixed(1), edge_pair_share: +(edges / pairs).toFixed(3), dark_pixel_share: +(darkLines / n).toFixed(3) };
}
// sheets: pixels that differ from the sheet background inside the five view cells (skip header and labels)
const BG = [32, 35, 42];
const SH = { size: 384, gap: 10, head: 44, lab: 34, columns: 4 };
for (const f of process.argv.slice(3)) {
  const img = decodePNG(fs.readFileSync(f));
  const W = img.width, D = img.data;
  const cells = [];
  for (let i = 0; i < 6; i++) { const c = i % 4, r = Math.floor(i / 4); cells.push([SH.gap + c * (SH.size + SH.gap), SH.head + r * (SH.size + SH.lab + SH.gap) + SH.lab]); }
  const res = [];
  for (const [cx, cy] of cells) {
    let n = 0, s = 0, edges = 0, pairs = 0, tot = 0; const ls = new Map();
    for (let y = cy; y < cy + SH.size && y < img.height; y++) for (let x = cx; x < cx + SH.size && x < W; x++) {
      const o = (y * W + x) * 4; tot++;
      const bg = Math.abs(D[o] - BG[0]) + Math.abs(D[o + 1] - BG[1]) + Math.abs(D[o + 2] - BG[2]) < 10;
      if (bg) continue;
      const l = L(D[o], D[o + 1], D[o + 2]); ls.set(y * W + x, l); n++; s += l;
    }
    for (const [k, l] of ls) { const r = ls.get(k + 1), d = ls.get(k + W); if (r !== undefined) { pairs++; if (Math.abs(l - r) > 12) edges++; } if (d !== undefined) { pairs++; if (Math.abs(l - d) > 12) edges++; } }
    res.push({ coverage: +(n / tot).toFixed(3), mean_Lstar: n ? +(s / n).toFixed(1) : null, edge_pair_share: pairs ? +(edges / pairs).toFixed(3) : null });
  }
  out.sheets[f] = res;
}
console.log(JSON.stringify(out, null, 1));
