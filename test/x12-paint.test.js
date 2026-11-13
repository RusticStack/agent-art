// X12 item 2: a cool painted white whose facets step in value under a key, and a satin control for painted materials.
// Neutral made-up shapes only (a faceted block, a mid-grey card).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { decodePNG } from '../src/png.js';
import { libMaterial, MATERIAL_LIBRARY } from '../src/model/matlib.js';
import { materialFields } from '../src/model/blueprint.js';
import { RenderService, PreviewError, closePreview } from '../src/preview3/service.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-x12p-'));
const lum = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];

test('satin 0..1 sets roughness and a clear coat (explicit fields win); painted_white is a cool white with a satin coat', () => {
  const m0 = libMaterial('painted_white', { satin: 0 }), m1 = libMaterial('painted_white', { satin: 1 });
  assert.ok(m0.rough > m1.rough + 0.3 && m1.clearcoat.factor > m0.clearcoat.factor + 0.5 && m1.clearcoat.rough < m0.clearcoat.rough, JSON.stringify([m0, m1]));
  assert.equal(libMaterial('painted_white', { satin: 1, rough: 0.5 }).rough, 0.5);
  const inl = materialFields('x', { x: { color: '#cccccc', metal: 0.1, satin: 0.5 } });
  assert.equal(inl.material.rough, 0.42);
  assert.deepEqual(inl.material.clearcoat, { factor: 0.5, rough: 0.19 });
  assert.throws(() => libMaterial('painted_white', { satin: 2 }), /satin must be 0\.\.1/);
  const c = MATERIAL_LIBRARY.painted_white.color, r = parseInt(c.slice(1, 3), 16), b = parseInt(c.slice(5, 7), 16);
  assert.ok(b > r && r > 200, `cool white ${c}`);
});

let skip = null;
{
  const s = new RenderService({ idleMs: 60_000 });
  try { await s.start(); } catch (e) { skip = e instanceof PreviewError && e.unavailable ? `no browser for the three.js preview: ${e.message}` : null; if (!skip) throw e; }
  await s.close();
}
after(() => closePreview());

const view = { yaw: 30, pitch: 28, perspective: true, fov: 35 };
async function shot(e, name, mass) {
  e.run('model_form', { name, form: { masses: [mass] } });
  return decodePNG(Buffer.from((await e.run('model_preview', { name, views: [view], size: 384, look: 'showroom', set: 'void' })).image));
}
/** Facet regions (flood fill within 1.2 levels, > 60 px) -> the border-weighted mean step between neighbouring regions. */
function facetStep(img) {
  const W = img.width, H = img.height, L = new Float32Array(W * H), lab = new Int32Array(W * H).fill(-1), regs = [];
  for (let i = 0; i < W * H; i++) L[i] = lum(img.data, i * 4);
  for (let i = 0; i < W * H; i++) {
    if (lab[i] >= 0 || L[i] <= 30) continue;
    const id = regs.length, q = [i]; lab[i] = id; let s = 0, n = 0;
    while (q.length) { const j = q.pop(); s += L[j]; n++; const x = j % W; for (const k of [x > 0 ? j - 1 : -1, x < W - 1 ? j + 1 : -1, j - W, j + W]) if (k >= 0 && k < W * H && lab[k] < 0 && L[k] > 30 && Math.abs(L[k] - L[j]) < 1.2) { lab[k] = id; q.push(k); } }
    regs.push({ m: s / n, n });
  }
  const pairs = new Map();
  for (let i = 0; i < W * H; i++) { const a = lab[i]; if (a < 0) continue; for (const k of [i + 1, i + W]) { const b = k < W * H ? lab[k] : -1; if (b < 0 || b === a) continue; const key = Math.min(a, b) * 1e6 + Math.max(a, b); pairs.set(key, (pairs.get(key) || 0) + 1); } }
  let ws = 0, wn = 0;
  for (const [key, cnt] of pairs) { const a = Math.floor(key / 1e6), b = key % 1e6; if (cnt >= 6 && regs[a].n > 60 && regs[b].n > 60) { ws += Math.abs(regs[a].m - regs[b].m) * cnt; wn += cnt; } }
  return ws / Math.max(1, wn);
}

test('facet steps on a faceted block against a mid-grey card: painted_white steps more than satin_white; facet_tone 0.6 more than 0', { skip: skip || false }, async () => {
  const e = new Engine({ home: tmp() });
  const card = await shot(e, 'card', { id: 'c', box: { at: [0, 0.01, 0], size: [1, 0.02, 1] }, material: { color: '#808080', metal: 0, rough: 0.6 } });
  const cl = []; for (let i = 0; i < card.data.length; i += 4) { const l = lum(card.data, i); if (l > 40) cl.push(l); } cl.sort((a, b) => a - b);
  const C = cl[cl.length >> 1];
  const blk = (lib, tone) => ({ id: 'm', box: { at: [0, 0.6, 0], size: [2.4, 1.2, 1.6] }, facet: { size: 0.45, seed: 4, bump: 0.05 }, ...(tone ? { facet_tone: tone } : {}), material: { lib, wear: 0, edges: 0, cavity: 0 } });
  const st = {};
  for (const [k, lib, tone] of [['sw0', 'satin_white', 0], ['pw0', 'painted_white', 0], ['pw3', 'painted_white', 0.3], ['pw6', 'painted_white', 0.6]]) st[k] = facetStep(await shot(e, k, blk(lib, tone))) / C;
  const msg = `facet step / card: ${Object.entries(st).map(([k, v]) => `${k} ${v.toFixed(3)}`).join(', ')} (card ${C.toFixed(0)})`;
  assert.ok(st.pw0 > st.sw0 * 1.15, msg);
  assert.ok(st.pw6 > st.pw0 * 1.08, msg);
  assert.ok(st.pw0 > 0.07, msg);
});
