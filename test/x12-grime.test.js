// X12 item 1: grime that does not repeat (large tile, marks at random, per-face scatter), collects where dirt gathers,
// and has the same dot size on blueprint parts and form masses. Neutral made-up shapes only (slabs, blocks).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { decodePNG } from '../src/png.js';
import { checkGrime } from '../src/model/grimestyle.js';
import { grimeField2, collectScore, collectLevel } from '../src/model/grimescatter.js';
import { RenderService, PreviewError, closePreview } from '../src/preview3/service.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-x12g-'));
const lum = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];

test('grime collect and scatter are checked; scatter:false is kept', () => {
  assert.deepEqual(checkGrime({ style: 'speckle', collect: 'low' }, 'm').collect, ['low']);
  assert.deepEqual(checkGrime({ style: 'speckle', collect: ['edges', 'rear'] }, 'm').collect, ['edges', 'rear']);
  assert.equal(checkGrime({ style: 'patchy', scatter: false }, 'm').scatter, false);
  assert.throws(() => checkGrime({ collect: 'top' }, 'm'), /grime\.collect must be "edges"\|"creases"\|"low"\|"rear"/);
  assert.throws(() => checkGrime({ scatter: 'no' }, 'm'), /grime\.scatter must be true or false/);
  // scores: a low face collects more under "low", a back face under "rear", a crease face under "creases"
  const box = { y0: 0, y1: 3, z0: -1, z1: 1 };
  assert.equal(collectLevel(collectScore(['low'], null, [0, 0.2, 0], [1, 0, 0], box)), 2);
  assert.equal(collectLevel(collectScore(['low'], null, [0, 2.8, 0], [1, 0, 0], box)), 0);
  assert.equal(collectLevel(collectScore(['rear'], null, [0, 1, -0.9], [0, 0, -1], box)), 2);
  assert.equal(collectLevel(collectScore(['creases'], { kind: 'cavity' }, [0, 1, 0], [0, 1, 0], box)), 2);
});

test('grime field: marks sized in metres (same share at 512 and 1024 texels), no grid at the old 0.3 m cluster cell', () => {
  const share = (f) => f.filter((v) => v > 0.3).length / f.length;
  for (const style of ['speckle', 'patchy', 'streak']) {
    const a = share(grimeField2({ style, coverage: 0.4 }, 512, 5, 3)), b = share(grimeField2({ style, coverage: 0.4 }, 1024, 5, 3));
    assert.ok(a > 0.003 && Math.abs(a - b) / b < 0.35, `${style}: marked share ${a.toFixed(4)} at 512 vs ${b.toFixed(4)} at 1024 texels`);
  }
  // autocorrelation of the speckle tile at 0.3 m (X9 placed one cluster per 0.3 m cell)
  const N = 512, f = grimeField2({ style: 'speckle', coverage: 0.5 }, N, 9, 3), L = Math.round((0.3 * N) / 3);
  let m = 0; for (const v of f) m += v; m /= f.length;
  const ac = (L) => { let c = 0, v0 = 0; for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const p = f[y * N + x] - m, q = f[y * N + ((x + L) % N)] - m; c += p * q; v0 += p * p; } return c / v0; };
  const peak = ac(L) - (ac(L - 6) + ac(L + 6)) / 2;   // a grid lifts the lag of its cell above its neighbours
  assert.ok(peak < 0.03, `speckle autocorrelation at 0.3 m ${ac(L).toFixed(3)}, above its neighbours by ${peak.toFixed(3)}`);
  assert.deepEqual(grimeField2({ style: 'patchy', coverage: 0.4 }, 128, 3, 2), grimeField2({ style: 'patchy', coverage: 0.4 }, 128, 3, 2));
});

let skip = null;
{
  const s = new RenderService({ idleMs: 60_000 });
  try { await s.start(); } catch (e) { skip = e instanceof PreviewError && e.unavailable ? `no browser for the three.js preview: ${e.message}` : null; if (!skip) throw e; }
  await s.close();
}
after(() => closePreview());

const S = 512;
async function render(e, name, mass, view, look = 'studio') {
  e.run('model_form', { name, form: { masses: [mass] } });
  return decodePNG(Buffer.from((await e.run('model_preview', { name, views: [view], size: S, look, set: 'void' })).image));
}
/** Darkness against the clean render, per pixel (NaN off the model). */
const dark = (img, clean) => { const a = new Float32Array(img.width * img.height); for (let i = 0; i < a.length; i++) { const c = lum(clean.data, i * 4); a[i] = c > 60 ? Math.max(0, 1 - lum(img.data, i * 4) / c) : NaN; } return a; };
/** Normalised autocorrelation along x at lag L over the middle 60 % of the image. */
function acorr(a, W, L) {
  const x0 = Math.round(W * 0.2), x1 = Math.round(W * 0.8);
  let s = 0, n = 0; for (let y = x0; y < x1; y++) for (let x = x0; x < x1; x++) { const v = a[y * W + x]; if (!Number.isNaN(v)) { s += v; n++; } }
  const m = s / n; let c = 0, v0 = 0;
  for (let y = x0; y < x1; y++) for (let x = x0; x < x1 - L; x++) { const p = a[y * W + x], q = a[y * W + x + L]; if (Number.isNaN(p) || Number.isNaN(q)) continue; c += (p - m) * (q - m); v0 += (p - m) ** 2; }
  return c / v0;
}

test('rendered grime on a 20 m faceted slab: the X9 tile repeats (a strong autocorrelation peak at its period); the scattered grime has none there or at its own tile', { skip: skip || false }, async () => {
  const e = new Engine({ home: tmp() }), top = { yaw: 0, pitch: 90, perspective: false };
  const slab = (grime) => ({ id: 's', box: { at: [0, 0.3, 0], size: [20, 0.6, 20] }, facet: { size: 3, seed: 3 }, material: { lib: 'satin_white' }, wear: grime ? { grime, scale: 1.2 } : {} });
  const clean = await render(e, 'c', slab(null), top);
  const old = dark(await render(e, 'o', slab({ style: 'patchy', amount: 0.8, scatter: false }), top), clean);
  const now = dark(await render(e, 'n', slab({ style: 'patchy', amount: 0.8 }), top), clean);
  // the old tile's period in pixels: the highest autocorrelation between 8 and 40 px (0.5 m is about 13 px here)
  let P = 8, best = -1; for (let L = 8; L <= 40; L++) { const r = acorr(old, S, L); if (r > best) { best = r; P = L; } }
  const pxPerM = P / 0.5, tile = Math.round(3 * pxPerM);
  const nowP = acorr(now, S, P), nowT = acorr(now, S, tile);
  assert.ok(best > 0.3, `X9 tile repeats: autocorrelation ${best.toFixed(2)} at ${P} px`);
  assert.ok(nowP < 0.15 && nowT < 0.15, `scattered: ${nowP.toFixed(2)} at ${P} px, ${nowT.toFixed(2)} at the 3 m tile (${tile} px)`);
});

test('speckle dots: a blueprint part and a form mass show about the same dark-mark share; collect:"low" darkens the low faces of a tall faceted block', { skip: skip || false }, async () => {
  const e = new Engine({ home: tmp() }), v = { yaw: 25, pitch: 25, perspective: true, fov: 35 };
  const g = { style: 'speckle', amount: 1, coverage: 0.7, contrast: 1.5 };
  const blk = (grime) => ({ id: 'b', box: { at: [0, 0.45, 0], size: [1.8, 0.9, 1] }, material: { lib: 'satin_white' }, ...(grime ? { wear: { grime } } : {}) });
  const C = await render(e, 'c', blk(null), v, 'showroom'), F = await render(e, 'f', blk(g), v, 'showroom');
  e.run('model_blueprint', { name: 'bp', blueprint: { units: 'm', materials: { paint: { lib: 'satin_white', grime: g } }, views: { side: { paths: [{ id: 'a', pts: [[0, 0], [1.8, 0], [1.8, 0.9], [0, 0.9]], op: 'add', depth: [-0.5, 0.5], material: 'paint' }] } } } });
  e.run('model_build_layers', { name: 'bp' });
  e.run('model_blueprint', { name: 'bpc', blueprint: { units: 'm', materials: { paint: { lib: 'satin_white' } }, views: { side: { paths: [{ id: 'a', pts: [[0, 0], [1.8, 0], [1.8, 0.9], [0, 0.9]], op: 'add', depth: [-0.5, 0.5], material: 'paint' }] } } } });
  e.run('model_build_layers', { name: 'bpc' });
  const prev = async (name) => decodePNG(Buffer.from((await e.run('model_preview', { name, views: [v], size: S, look: 'showroom', set: 'void' })).image));
  const B = await prev('bp'), BC = await prev('bpc');
  // dots = connected pixels darker than 30 % against the clean render: their count and mean size (px)
  const dots = (img, clean) => {
    const a = dark(img, clean), seen = new Uint8Array(a.length), sizes = [];
    for (let i = 0; i < a.length; i++) {
      if (seen[i] || !(a[i] > 0.3)) continue;
      let n = 0; const st = [i]; seen[i] = 1;
      while (st.length) { const j = st.pop(); n++; for (const k of [j - 1, j + 1, j - S, j + S]) if (k >= 0 && k < a.length && !seen[k] && a[k] > 0.3) { seen[k] = 1; st.push(k); } }
      if (n <= 400) sizes.push(n);
    }
    return { n: sizes.length, mean: sizes.reduce((x, y) => x + y, 0) / Math.max(1, sizes.length) };
  };
  const df = dots(F, C), db = dots(B, BC);
  assert.ok(df.n >= 10 && db.n >= 10 && db.mean / df.mean > 0.5 && db.mean / df.mean < 2, `speckle dots: form ${df.n} of ${df.mean.toFixed(1)} px, blueprint ${db.n} of ${db.mean.toFixed(1)} px`);
  // collect low: a 1 x 3 x 1 m block faceted at 0.4 m, seen from the front; the lower third darker than the upper third
  const tall = (grime) => ({ id: 't', box: { at: [0, 1.5, 0], size: [1, 3, 1] }, facet: { size: 0.4, seed: 2 }, material: { lib: 'satin_white' }, ...(grime ? { wear: { grime } } : {}) });
  const front = { yaw: 0, pitch: 0, perspective: false };
  const TC = await render(e, 'tc', tall(null), front), TL = dark(await render(e, 'tl', tall({ style: 'speckle', amount: 1, coverage: 0.35, collect: 'low' }), front), TC);
  const band = (y0, y1) => { let s = 0, n = 0; for (let y = Math.round(S * y0); y < Math.round(S * y1); y++) for (let x = 0; x < S; x++) { const q = TL[y * S + x]; if (!Number.isNaN(q)) { s += q > 0.12 ? 1 : 0; n++; } } return s / Math.max(1, n); };   // the share of marked pixels
  const ys = []; for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if (!Number.isNaN(TL[y * S + x])) { ys.push(y); break; }
  const y0 = ys[0] / S, y1 = ys[ys.length - 1] / S, h = (y1 - y0) / 3;
  const up = band(y0, y0 + h), low = band(y1 - h, y1);
  assert.ok(low > up * 1.5, `collect low: marked share of the lower third ${low.toFixed(4)} vs upper ${up.toFixed(4)}`);
});
