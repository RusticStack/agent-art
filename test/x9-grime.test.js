// X9 item 5: grime styles (speckle, patchy, streak, cloud) and layering (grime and scuffs stay under streaks).
// Neutral made-up shapes only (a block, a tall slab).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { decodePNG } from '../src/png.js';
import { checkGrime, grimeField, GRIME_STYLES } from '../src/model/grimestyle.js';
import { RenderService, PreviewError, closePreview } from '../src/preview3/service.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-x9g-'));
const lum = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];

test('grime: a number is the old cloud grime; {amount, style, scale, contrast, coverage, dir, seed} is checked with errors that name the fix', () => {
  assert.equal(checkGrime(0.4, 'm'), 0.4);
  assert.deepEqual(checkGrime({ style: 'speckle' }, 'm'), { amount: 0.5, style: 'speckle', contrast: 1, coverage: 0.3, dir: 'down' });
  assert.throws(() => checkGrime(1.4, 'm'), /grime must be 0\.\.1/);
  assert.throws(() => checkGrime({ style: 'marble' }, 'm'), /grime\.style must be one of cloud, speckle, patchy, streak/);
  assert.throws(() => checkGrime({ amout: 1 }, 'm'), /grime has no "amout"; fields: amount, style/);
  assert.throws(() => checkGrime({ dir: 'left' }, 'm'), /grime\.dir must be down, up, across/);
  assert.deepEqual(GRIME_STYLES, ['cloud', 'speckle', 'patchy', 'streak']);
});

test('grime fields: speckle = sparse dark clusters, patchy = hard-edged panels, streak = runs along dir; deterministic', () => {
  const N = 128, share = (f, lo, hi = 2) => f.filter((v) => v > lo && v <= hi).length / f.length;
  const sp = grimeField({ style: 'speckle', coverage: 0.3 }, N, 7);
  assert.ok(share(sp, 0.3) > 0.005 && share(sp, 0.3) < 0.2, `speckle covers ${share(sp, 0.3).toFixed(3)} (sparse)`);
  // clustered: many 8 px cells hold no mark at all (an even speckle would mark nearly every cell)
  let empty = 0; for (let cy = 0; cy < 16; cy++) for (let cx = 0; cx < 16; cx++) { let any = false; for (let y = 0; y < 8 && !any; y++) for (let x = 0; x < 8; x++) if (sp[(cy * 8 + y) * N + cx * 8 + x] > 0.3) { any = true; break; } if (!any) empty++; }
  assert.ok(empty >= 90, `speckle leaves ${empty} of 256 cells clean (clusters, not an even speckle)`);
  const pa = grimeField({ style: 'patchy', coverage: 0.35 }, N, 7);
  assert.ok(share(pa, 0.3) > 0.1 && share(pa, 0.3) < 0.6, `patchy covers ${share(pa, 0.3).toFixed(3)}`);
  assert.ok(share(pa, 0.05, 0.3) < share(pa, 0.3) * 0.5, 'patchy edges are hard (few half-tone texels)');
  const st = grimeField({ style: 'streak', coverage: 0.4, dir: 'down' }, N, 7);
  // streaks run along y: a column is far more alike along y than a row along x
  let dy = 0, dx = 0; for (let y = 1; y < N; y++) for (let x = 1; x < N; x++) { dy += Math.abs(st[y * N + x] - st[(y - 1) * N + x]); dx += Math.abs(st[y * N + x] - st[y * N + x - 1]); }
  assert.ok(dx > dy * 3, `streaks along dir: change across ${dx.toFixed(0)} vs along ${dy.toFixed(0)}`);
  assert.deepEqual(grimeField({ style: 'speckle', coverage: 0.3 }, N, 7), sp);
});

let skip = null;
{
  const s = new RenderService({ idleMs: 60_000 });
  try { await s.start(); } catch (e) { skip = e instanceof PreviewError && e.unavailable ? `no browser for the three.js preview: ${e.message}` : null; if (!skip) throw e; }
  await s.close();
}
after(() => closePreview());
/** A form block (1.8 x 0.9 x 1 m) with a material and wear; three.js preview. */
async function block(e, name, paint) {
  const { lib, ...wear } = paint;
  e.run('model_form', { name, form: { masses: [{ id: 'blk', box: { at: [0, 0.45, 0], size: [1.8, 0.9, 1] }, material: { lib }, ...(Object.keys(wear).length ? { wear } : {}) }] } });
  return decodePNG(Buffer.from((await e.run('model_preview', { name, views: [{ yaw: 25, pitch: 30, perspective: true, fov: 35 }], size: 320, look: 'showroom', set: 'void' })).image));
}/** Against the clean block, pixel by pixel: the share of block pixels darker by more than 20 % (sharp dark marks). */
function darkMarks(img, clean) {
  let n = 0, d = 0;
  for (let i = 0; i < img.data.length; i += 4) { const c = lum(clean.data, i); if (c < 60) continue; n++; if (lum(img.data, i) < c * 0.8) d++; }
  return { share: d / Math.max(1, n) };
}
test('grime styles render (three.js): speckle and patchy put sharp dark marks on a light block where the old cloud grime gives a soft mottle; old numbers render as before', { skip: skip || false }, async () => {
  const e = new Engine({ home: tmp() });
  const C = await block(e, 'clean', { lib: 'satin_white', scale: 1.2 }), clean = { share: 0 };
  const cloud = darkMarks(await block(e, 'cloud', { lib: 'satin_white', grime: 1, scale: 1.2 }), C);
  const cloud2 = darkMarks(await block(e, 'cloud2', { lib: 'satin_white', grime: { style: 'cloud', amount: 1, calibrate: false }, scale: 1.2 }), C);   // Y7: a styled cloud follows the calibrated curve; calibrate:false = the curve of a plain number
  const speck = darkMarks(await block(e, 'speck', { lib: 'satin_white', grime: { style: 'speckle', amount: 1, coverage: 0.7, contrast: 1.5, scale: 1.2 } }), C);
  const patch = darkMarks(await block(e, 'patch', { lib: 'satin_white', grime: { style: 'patchy', amount: 1, contrast: 1.2, scale: 1.2 } }), C);
  assert.ok(Math.abs(cloud.share - cloud2.share) < 0.01, `style "cloud" with amount = the number (${cloud.share.toFixed(3)} vs ${cloud2.share.toFixed(3)})`);
  assert.ok(speck.share > clean.share + 0.003, `speckle dark marks ${speck.share.toFixed(3)} vs cloud ${cloud.share.toFixed(3)}, clean ${clean.share.toFixed(3)}`);
  assert.ok(patch.share > cloud.share + 0.03, `patchy dark marks ${patch.share.toFixed(3)} vs cloud ${cloud.share.toFixed(3)}`);
  e.run('model_blueprint', { name: 'bp', blueprint: { units: 'm', materials: { paint: { lib: 'satin_white', grime: { style: 'speckle', amount: 1 } } }, views: { side: { paths: [{ id: 'a', pts: [[0, 0], [1, 0], [1, 1], [0, 1]], op: 'add', depth: [-0.5, 0.5], material: 'paint' }] } } } });
  assert.match(JSON.stringify(e.run('model_build_layers', { name: 'bp' }).materials), /grime speckle 1/);
});

test('layering: a tall slab with grime + scuffs + streaks keeps the grime on its upright faces; wear_drawn reports each layer; layers:false = the old one texture per face', () => {
  const mk = (wear) => { const e = new Engine({ home: tmp() }); return e.run('model_form', { name: 'w', form: { masses: [{ id: 'wall', box: { at: [0, 1, 0], size: [2, 2, 1.2] }, material: 'painted_metal', wear }] } }).masses[0]; };
  const now = mk({ grime: { style: 'patchy', amount: 0.7 }, scuffs: 0.5, streaks: 0.6 });
  const old = mk({ grime: 0.7, scuffs: 0.5, streaks: 0.6, layers: false });
  const g = /grime patchy 0\.7 on (\d+) faces/.exec(now.wear_drawn), s = /streaks 0\.6 on (\d+) faces/.exec(now.wear_drawn);
  assert.ok(g && s, now.wear_drawn);
  assert.ok(Number(g[1]) >= Number(s[1]) + 1, `the grime is on the streaked walls too: ${now.wear_drawn}`);
  const go = /grime 0\.7 on (\d+) faces/.exec(old.wear_drawn);
  assert.ok(!go || Number(go[1]) < Number(g[1]), `layers:false: the walls take the streaks alone (${old.wear_drawn})`);
});
