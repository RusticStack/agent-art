// Exact pixel comparison of two screenshot folders (same file names):
//   node scripts/shot-diff.mjs <dirBefore> <dirAfter> [--md]
// Per image: the largest per-channel difference (0-255), the number of pixels that differ at all, and the number that
// differ by more than 8 levels in any channel. Exit 1 when a file is missing or a size differs.
import fs from 'node:fs';
import path from 'node:path';

process.env.PLAYWRIGHT_BROWSERS_PATH ||= 'C:\\dev-overflow\\playwright';
const { chromium } = await import('@playwright/test');

const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const md = process.argv.includes('--md');
const [a, b] = args;
if (!a || !b) { console.error('usage: shot-diff <dirBefore> <dirAfter> [--md]'); process.exit(2); }
const files = fs.readdirSync(a).filter((f) => f.endsWith('.png')).sort();
const browser = await chromium.launch();
const page = await browser.newPage();
const rows = [];
let bad = 0;
for (const f of files) {
  const pb = path.join(b, f);
  if (!fs.existsSync(pb)) { rows.push({ f, err: 'missing in after' }); bad++; continue; }
  const uri = (p) => 'data:image/png;base64,' + fs.readFileSync(p).toString('base64');
  const r = await page.evaluate(async ([ua, ub]) => {
    const load = (u) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = u; });
    const [ia, ib] = await Promise.all([load(ua), load(ub)]);
    if (ia.width !== ib.width || ia.height !== ib.height) return { size: `${ia.width}x${ia.height} vs ${ib.width}x${ib.height}` };
    const px = (img) => { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const x = c.getContext('2d'); x.drawImage(img, 0, 0); return x.getImageData(0, 0, c.width, c.height).data; };
    const da = px(ia), db = px(ib);
    let max = 0, n = 0, n8 = 0;
    for (let i = 0; i < da.length; i += 4) {
      const d = Math.max(Math.abs(da[i] - db[i]), Math.abs(da[i + 1] - db[i + 1]), Math.abs(da[i + 2] - db[i + 2]));
      if (d > max) max = d;
      if (d > 0) n++;
      if (d > 8) n8++;
    }
    return { max, n, n8, total: da.length / 4, w: ia.width, h: ia.height };
  }, [uri(path.join(a, f)), uri(pb)]);
  if (r.size) { rows.push({ f, err: `size differs (${r.size})` }); bad++; continue; }
  rows.push({ f, ...r });
}
await browser.close();
if (md) {
  console.log('| image | size | max channel diff | pixels differing | pixels differing by more than 8 |\n|---|---|---|---|---|');
  for (const r of rows) console.log(r.err ? `| ${r.f} | | ${r.err} | | |` : `| ${r.f.replace('.png', '')} | ${r.w}x${r.h} | ${r.max} | ${r.n} | ${r.n8} |`);
} else {
  for (const r of rows) console.log(r.err ? `${r.f}: ${r.err}` : `${r.f}: max ${r.max}, ${r.n} px differ (${r.n8} by more than 8) of ${r.total}`);
}
const worst = rows.filter((r) => !r.err).reduce((m, r) => Math.max(m, r.max), 0);
console.log(`\n${rows.length} images, largest per-channel difference ${worst}, ${rows.reduce((s, r) => s + (r.n || 0), 0)} differing pixels in total`);
process.exit(bad ? 1 : 0);
