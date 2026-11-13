// Y7 item 2: grime amounts with a usable middle. Every style at amount 0.25 / 0.5 / 0.75 gives light / medium / heavy
// soiling (mean darkening and coverage measured on a rendered mid-grey and white panel), irregular at every amount and
// never black; presets used / worn / filthy and a clean end; the reply names the style drawn. Neutral slabs only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { decodePNG, encodePNG } from '../src/png.js';
import { checkGrime, applyGrimePreset, grimeTarget, GRIME_PRESETS } from '../src/model/grimestyle.js';
import { RenderService, PreviewError, closePreview } from '../src/preview3/service.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-y7g-'));
const EV = process.env.Y7_EVIDENCE || null;
const lum = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];

test('Y7 #2 grime preset and calibrate are checked; a preset fills the sibling wear fields, clean zeroes them', () => {
  assert.deepEqual(checkGrime({ preset: 'worn' }, 'm'), { amount: 0.5, style: 'cloud', contrast: 1, coverage: 0.3, dir: 'down', collect: ['creases'], preset: 'worn' });
  assert.equal(checkGrime({ preset: 'used', amount: 0.4 }, 'm').amount, 0.4);
  assert.throws(() => checkGrime({ preset: 'rusty' }, 'm'), /grime\.preset must be "clean"\|"used"\|"worn"\|"filthy"/);
  assert.throws(() => checkGrime({ calibrate: 1 }, 'm'), /grime\.calibrate must be true or false/);
  assert.equal(checkGrime({ style: 'patchy', calibrate: false }, 'm').calibrate, false);
  const w = applyGrimePreset({ color: '#808080', grime: { preset: 'worn' }, edges: 0.1 });
  assert.deepEqual([w.edges, w.cavity, w.scuffs], [0.1, GRIME_PRESETS.worn.cavity, GRIME_PRESETS.worn.scuffs], 'a field given beside the preset wins');
  const c = applyGrimePreset({ lib: 'x', wear: 0.4, edges: 0.3, cavity: 0.2, grime: { preset: 'clean' } });
  assert.deepEqual([c.wear, c.edges, c.cavity, c.scuffs, c.streaks, c.grime], [0, 0, 0, 0, 0, 0]);
  const t = [0.25, 0.5, 0.75].map((a) => grimeTarget(a).mean);
  assert.ok(t[0] > 0.03 && t[0] < 0.07 && t[1] > 0.09 && t[1] < 0.15 && t[2] > 0.18 && t[2] < 0.26, `targets ${t.map((x) => x.toFixed(3))}`);
});

let skip = null;
{
  const s = new RenderService({ idleMs: 60_000 });
  try { await s.start(); } catch (e) { skip = e instanceof PreviewError && e.unavailable ? `no browser for the three.js preview: ${e.message}` : null; if (!skip) throw e; }
  await s.close();
}
after(() => closePreview());

const S = 384, top = { yaw: 0, pitch: 90, perspective: false };
const slab = (color, wear) => ({ id: 's', box: { at: [0, 0.1, 0], size: [3, 0.2, 3] }, material: { color, metal: 0, rough: 0.7 }, ...(wear ? { wear } : {}) });
async function render(e, name, mass) {
  const r = e.run('model_form', { name, form: { masses: [mass] } });
  return { reply: r, img: decodePNG(Buffer.from((await e.run('model_preview', { name, views: [top], size: S, look: 'studio', set: 'void' })).image)) };
}
/** Darkening against the clean render over the panel: {mean, coverage (share darker than 4 %), peak, cv (of 6 x 6 block means)}. */
function measure(img, clean) {
  const W = img.width, B = 6, x0 = Math.round(W * 0.2), x1 = Math.round(W * 0.8), bs = (x1 - x0) / B, blocks = new Float64Array(B * B), bn = new Float64Array(B * B);
  let s = 0, n = 0, cov = 0, peak = 0;
  for (let y = x0; y < x1; y++) for (let x = x0; x < x1; x++) {
    const c = lum(clean.data, (y * W + x) * 4);
    if (c < 30) continue;
    const d = Math.max(0, 1 - lum(img.data, (y * W + x) * 4) / c), b = Math.min(B - 1, Math.floor((y - x0) / bs)) * B + Math.min(B - 1, Math.floor((x - x0) / bs));
    s += d; n++; if (d > 0.04) cov++; if (d > peak) peak = d; blocks[b] += d; bn[b]++;
  }
  const bm = [...blocks].map((v, i) => v / Math.max(1, bn[i])), m = bm.reduce((a, b) => a + b, 0) / bm.length, sd = Math.sqrt(bm.reduce((a, b) => a + (b - m) ** 2, 0) / bm.length);
  return { mean: s / n, coverage: cov / n, peak, cv: m > 0 ? sd / m : 0 };
}

test('Y7 #2 rendered: every style at 0.25 / 0.5 / 0.75 is light / medium / heavy on a mid-grey and a white panel, irregular, never black; calibrate:false is the old curve', { skip: skip || false, timeout: 400_000 }, async () => {
  const e = new Engine({ home: tmp() }), rows = [], fails = [];
  const BAND = { 0.25: [0.012, 0.08], 0.5: [0.07, 0.18], 0.75: [0.14, 0.32] };
  const strip = [];
  for (const [cn, color] of [['grey', '#808080'], ['white', '#f2f2f2']]) {
    const clean = (await render(e, `c_${cn}`, slab(color, null))).img;
    for (const style of ['cloud', 'speckle', 'patchy', 'streak']) {
      const M = [];
      for (const amount of [0.25, 0.5, 0.75]) {
        const { img, reply } = await render(e, `g_${cn}`, slab(color, { grime: { amount, style } }));
        const m = measure(img, clean);
        M.push(m);
        rows.push(`${cn} ${style} ${amount}: mean darkening ${(100 * m.mean).toFixed(1)} %, coverage ${(100 * m.coverage).toFixed(0)} %, darkest ${(100 * m.peak).toFixed(0)} %, block cv ${m.cv.toFixed(2)}`);
        const [lo, hi] = BAND[amount];
        if (!(m.mean >= lo && m.mean <= hi)) fails.push(`${cn} ${style} ${amount}: mean ${m.mean.toFixed(3)} outside ${lo}..${hi}`);
        if (!(m.peak < 0.85)) fails.push(`${cn} ${style} ${amount}: darkest texel ${m.peak.toFixed(2)} (near black)`);
        if (!(m.cv > 0.12)) fails.push(`${cn} ${style} ${amount}: block cv ${m.cv.toFixed(2)} (even, not irregular)`);
        if (cn === 'grey') { strip.push(img); assert.match(JSON.stringify(reply), new RegExp(`grime ${style} ${amount} on \\d+ faces.*; grime ${style}: mean darkening \\d+ %, covers \\d+ %`)); }
      }
      if (!(M[0].mean < M[1].mean && M[1].mean < M[2].mean)) fails.push(`${cn} ${style}: mean not rising ${M.map((m) => m.mean.toFixed(3))}`);
      if (!(M[0].coverage < M[1].coverage && M[1].coverage <= M[2].coverage + 0.02)) fails.push(`${cn} ${style}: coverage not rising ${M.map((m) => m.coverage.toFixed(2))}`);
    }
    if (cn === 'grey') {
      const old = measure((await render(e, 'old', slab(color, { grime: { amount: 0.6, style: 'cloud', calibrate: false } }))).img, clean);
      rows.push(`grey cloud 0.6 calibrate:false: mean darkening ${(100 * old.mean).toFixed(1)} %`);
      if (!(old.mean < 0.07)) fails.push(`the old cloud curve at 0.6 is faint: ${old.mean.toFixed(3)}`);
    }
  }
  if (EV) {   // a sheet: rows = cloud, speckle, patchy, streak; columns = 0.25, 0.5, 0.75
    const w = strip[0].width, h = strip[0].height, W = w * 3, H = h * 4, d = new Uint8ClampedArray(W * H * 4);
    strip.forEach((im, k) => { const ox = (k % 3) * w, oy = Math.floor(k / 3) * h; for (let y = 0; y < h; y++) d.set(im.data.subarray(y * w * 4, (y + 1) * w * 4), ((oy + y) * W + ox) * 4); });
    fs.writeFileSync(path.join(EV, 'grime-amounts-grey.png'), encodePNG(W, H, d));
  }
  console.log(rows.join('\n'));
  assert.deepEqual(fails, []);
});

test('Y7 #2 presets: used < worn < filthy on a stepped panel; clean is the bare material; the reply names the style drawn per mass', { skip: skip || false, timeout: 300_000 }, async () => {
  const e = new Engine({ home: tmp() });
  // a panel with a raised block: creases and edges for the seam dirt and the scuffed edges
  const form = (wear, lib) => ({ masses: [
    { id: 'panel', box: { at: [0, 0.1, 0], size: [3, 0.2, 3] }, material: lib ? { lib } : { color: '#9aa0a8', metal: 0, rough: 0.6 }, ...(wear ? { wear } : {}) },
    { id: 'block', box: { at: [0, 0.3, 0], size: [1, 0.2, 1] }, material: lib ? { lib } : { color: '#9aa0a8', metal: 0, rough: 0.6 }, ...(wear ? { wear } : {}) },
  ] });
  const shot = async (name, f) => { const reply = e.run('model_form', { name, form: f }); return { reply, img: decodePNG(Buffer.from((await e.run('model_preview', { name, views: [top], size: S, look: 'studio', set: 'void' })).image)) }; };
  const clean = await shot('bare', form(null));
  const means = [];
  const sheet = [];
  for (const preset of ['used', 'worn', 'filthy']) {
    const r = await shot(preset, form({ grime: { preset } }));
    means.push(measure(r.img, clean.img).mean);
    sheet.push(r.img);
    assert.match(JSON.stringify(r.reply), /grime cloud/);
  }
  console.log(`presets used / worn / filthy mean darkening: ${means.map((m) => `${(100 * m).toFixed(1)} %`).join(' / ')}`);
  assert.ok(means[0] > 0.015 && means[0] < means[1] && means[1] < means[2] && means[2] < 0.4, `${means}`);
  // clean: byte-identical to the bare material, also over a library material that carries wear of its own
  const c = await shot('cl', form({ grime: { preset: 'clean' } }));
  assert.deepEqual(Buffer.from(c.img.data), Buffer.from(clean.img.data), 'clean = the bare material');
  if (EV) { const w = sheet[0].width, h = sheet[0].height, W = w * 3, d = new Uint8ClampedArray(W * h * 4); sheet.forEach((im, k) => { for (let y = 0; y < h; y++) d.set(im.data.subarray(y * w * 4, (y + 1) * w * 4), (y * W + k * w) * 4); }); fs.writeFileSync(path.join(EV, 'grime-presets.png'), encodePNG(W, h, d)); }
  // two masses, two styles: each mass's line names its own
  const two = e.run('model_form', { name: 'two', form: { masses: [
    { id: 'a', box: { at: [-2, 0.1, 0], size: [3, 0.2, 3] }, material: { color: '#808080' }, wear: { grime: { amount: 0.5, style: 'cloud' } } },
    { id: 'b', box: { at: [2, 0.1, 0], size: [3, 0.2, 3] }, material: { color: '#808080' }, wear: { grime: { amount: 0.5, style: 'patchy' } } },
  ] } });
  const lines = JSON.stringify(two).match(/grime (cloud|speckle|patchy|streak) 0\.5 on \d+ faces/g) || [];
  assert.deepEqual(lines.map((l) => l.split(' ')[1]).sort(), ['cloud', 'patchy'], JSON.stringify(two).slice(0, 600));
});
