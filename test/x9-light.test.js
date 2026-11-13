// X9: light and surface. Cast shadows one direction and dark, a key : fill contrast on the looks, shadow strength and
// softness per light. Neutral made-up shapes only (a box on a tile, on a studio floor). Browser tests skip without
// Playwright / Chromium, like rl1-look.test.js.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { decodePNG } from '../src/png.js';
import { RenderService, PreviewError, setPreviewService, closePreview } from '../src/preview3/service.js';
import { lightBalance, resolveEnvironment, LOOK_NAMES } from '../src/preview3/envpresets.js';
import { resolveLights } from '../src/preview3/stagepresets.js';
import { withKeyLight } from '../src/preview3/keylight.js';
import { withStage, stageReply } from '../src/preview3/stage.js';
import { withLook } from '../src/preview3/options.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-x9-'));
after(() => closePreview());

test('contrast: 1 (or none) keeps every intensity; above 1 the fill drops, the key rises, a lit ground keeps its level', () => {
  const p = resolveEnvironment({ preset: 'showroom', contrast: 1 });
  assert.deepEqual([lightBalance(p).sun, lightBalance(p).ambient, lightBalance(p).ibl], [1, 1, 1]);
  assert.deepEqual([lightBalance({ ...p, contrast: undefined }).sun, lightBalance({ ...p, contrast: undefined }).ambient], [1, 1]);
  const b = lightBalance({ ...p, contrast: 3 });
  assert.ok(b.ambient < 0.4 && b.ibl < 0.6 && b.rim < 0.6 && b.sun > 1 && b.softbox > 1.5, JSON.stringify(b));
  assert.ok(b.ratio > b.ratio_before * 1.8, `key : fill ${b.ratio_before} -> ${b.ratio}`);
  // every look now defaults to contrast 2.2; the time-of-day presets keep none (as authored)
  for (const l of LOOK_NAMES) assert.equal(resolveEnvironment(l).contrast, 2.2, l);
  assert.equal(resolveEnvironment('noon').contrast, undefined);
  assert.throws(() => resolveEnvironment({ preset: 'studio', contrast: 'high' }), /contrast must be a number/);
  assert.equal(resolveEnvironment({ preset: 'studio', shadow: { strength: 0.4 }, softbox: { strip: 6 } }).shadow.strength, 0.4);
});

test('light shadow: true | {strength, soft}; a resolved light resolves to itself; sun:false is kept', () => {
  const [k] = resolveLights([{ kind: 'directional', azimuth: 200, elevation: 35, shadow: { strength: 0.6, soft: 1.5 } }]);
  assert.equal(k.shadow, true); assert.equal(k.strength, 0.6); assert.equal(k.softness, 1.5);
  assert.deepEqual(resolveLights([k]), [k]);
  assert.throws(() => resolveLights([{ shadow: { dark: 1 } }]), /light\[0\]\.shadow has no "dark"; fields: strength, soft/);
  assert.throws(() => resolveLights([{ shadow: 'yes' }]), /shadow must be true, false or \{strength:0\.\.1, soft:0\.\.20\}/);
  assert.equal(resolveLights([{ shadow: true, sun: false }])[0].sun, false);
});

test('one key, one shadow: a shadow-casting directional light takes the look\'s sun direction (sun:false or an env sun keeps them apart)', () => {
  const light = [{ kind: 'directional', azimuth: 200, elevation: 35, intensity: 3, shadow: { strength: 0.7 } }];
  const a = withKeyLight(withLook(withStage({ look: 'showroom', light })));
  assert.equal(a.env.sun.azimuth, 200); assert.equal(a.env.sun.elevation, 35); assert.equal(a.env.shadow.strength, 0.7);
  assert.match(stageReply(a).key_sun, /the look's sun follows key \(az 200 el 35\): one shadow direction/);
  const b = withKeyLight(withLook(withStage({ look: 'showroom', light: [{ ...light[0], sun: false }] })));
  assert.equal(b.env.sun, undefined); assert.equal(b.key_sun, undefined);
  const c = withKeyLight(withLook(withStage({ look: 'showroom', light, env: { sun: { azimuth: 10 } } })));
  assert.equal(c.env.sun.azimuth, 10);
  const d = withKeyLight(withLook(withStage({ look: 'showroom', light: [{ kind: 'directional', azimuth: 90 }] })));   // no shadow: nothing moves
  assert.equal(d.env.sun, undefined);
});

// ---------- with a browser ----------
let skip = null;
{
  const s = new RenderService({ idleMs: 60_000 });
  try { await s.start(); } catch (e) { skip = e instanceof PreviewError && e.unavailable ? `no browser for the three.js preview: ${e.message}` : null; if (!skip) throw e; }
  await s.close();
}
const lum = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
const TILE = { type: 'box', w: 1, h: 0.02, d: 1, at: [0, 0.01, 0], color: '#30c030' };
const VIEW = [{ pos: [3.2, 4.2, -3.2], look: [0, 0, 0], fov: 55 }];
/**
 * The shadow pool: the same view with and without a green 1 m box on a green tile (same footprint, same set and contact
 * pool). Over the floor pixels (not green): mean (with / without) where the box darkens the floor, and the lit floor level.
 */
async function pool(e, args) {
  const a = await e.run('model_preview', { name: 'withbox', views: VIEW, size: 160, set: 'studio', ...args });
  const b = await e.run('model_preview', { name: 'nobox', views: VIEW, size: 160, set: 'studio', ...args });
  const A = decodePNG(Buffer.from(a.image)), B = decodePNG(Buffer.from(b.image));
  const rs = [], lit = [];
  for (let i = 0; i < A.data.length; i += 4) {
    if (A.data[i + 1] - Math.max(A.data[i], A.data[i + 2]) > 12) continue;
    const lb = lum(B.data, i); if (lb < 4) continue;
    rs.push(lum(A.data, i) / lb); lit.push(lb);
  }
  const sh = rs.filter((r) => r < 0.92);
  lit.sort((x, y) => x - y);
  return { shadow: sh.length ? sh.reduce((s, r) => s + r, 0) / sh.length : 1, frac: sh.length / rs.length, lit: lit[lit.length >> 1], reply: a };
}
function models(e) {
  e.run('model_create', { name: 'withbox', style: 'smooth', unwrap: false, parts: [TILE, { type: 'box', w: 1, h: 1, d: 1, at: [0, 0.5, 0], color: '#30c030' }] });
  e.run('model_create', { name: 'nobox', style: 'smooth', unwrap: false, parts: [TILE] });
}

test('three preview: under every look a box on a ground sheet casts a dark pool (shadow / lit floor < 0.55); contrast:1 is the old, lighter one at the same floor level', { skip: skip || false }, async () => {
  const s = new RenderService(), old = setPreviewService(s);
  try {
    const e = new Engine({ home: tmp() });
    models(e);
    for (const look of LOOK_NAMES) {
      const now = await pool(e, { look }), before = await pool(e, { look, env: { contrast: 1 } });
      assert.ok(now.frac > 0.01, `${look}: a shadow shows (${now.frac.toFixed(3)} of the floor)`);
      assert.ok(now.shadow < 0.55, `${look}: shadow / lit ${now.shadow.toFixed(3)}`);
      assert.ok(now.shadow < before.shadow - 0.05, `${look}: darker than contrast 1 (${before.shadow.toFixed(3)} -> ${now.shadow.toFixed(3)})`);
      assert.ok(Math.abs(now.lit - before.lit) / before.lit < 0.15, `${look}: lit floor ${before.lit} -> ${now.lit}`);
    }
  } finally { setPreviewService(old); await s.close(); }
});

test('three preview: a shadow key gives one dark shadow (not two faint ones); strength lightens it; the same at two view sizes', { skip: skip || false }, async () => {
  const s = new RenderService(), old = setPreviewService(s);
  try {
    const e = new Engine({ home: tmp() });
    models(e);
    const key = { kind: 'directional', azimuth: 200, elevation: 35, intensity: 3, shadow: true };
    const one = await pool(e, { look: 'showroom', light: [key] });
    const two = await pool(e, { look: 'showroom', light: [{ ...key, sun: false }], env: { contrast: 1 } });
    const half = await pool(e, { look: 'showroom', light: [{ ...key, shadow: { strength: 0.5 } }] });
    assert.match(one.reply.key_sun, /follows key/);
    assert.ok(one.shadow < 0.45, `one key: shadow / lit ${one.shadow.toFixed(3)}`);
    assert.ok(two.shadow > one.shadow + 0.2, `two shadow directions (the old render) are fainter: ${two.shadow.toFixed(3)} vs ${one.shadow.toFixed(3)}`);
    assert.ok(half.shadow > one.shadow + 0.1 && half.shadow < 0.8, `strength 0.5: ${half.shadow.toFixed(3)}`);
    // size: the round-four report saw no shadow in a large fitted view; the pool is the same at 160 and 320 px
    const big = await (async () => { const a = await e.run('model_preview', { name: 'withbox', views: [{ ...VIEW[0], size: [320, 180] }], look: 'showroom', set: 'studio', light: [key] }); const b = await e.run('model_preview', { name: 'nobox', views: [{ ...VIEW[0], size: [320, 180] }], look: 'showroom', set: 'studio', light: [key] }); return [decodePNG(Buffer.from(a.image)), decodePNG(Buffer.from(b.image))]; })();
    let n = 0, s2 = 0;
    for (let i = 0; i < big[0].data.length; i += 4) { if (big[0].data[i + 1] - Math.max(big[0].data[i], big[0].data[i + 2]) > 12) continue; const lb = lum(big[1].data, i); if (lb < 4) continue; const r = lum(big[0].data, i) / lb; if (r < 0.92) { s2 += r; n++; } }
    assert.ok(n > 50 && Math.abs(s2 / n - one.shadow) < 0.1, `320 x 180: shadow / lit ${(s2 / n).toFixed(3)} on ${n} px vs ${one.shadow.toFixed(3)} at 160`);
  } finally { setPreviewService(old); await s.close(); }
});

test('look match: a medium-confidence estimate keeps the key direction; a moved key that darkens what the reference lights is taken back (lit_area before / after)', async () => {
  const { lookFromMeasures, measureImage, matchPreview, litScore } = await import('../src/preview3/lookmatch.js');
  const { encodePNG } = await import('../src/png.js');
  const img = (litLeft) => { const W = 64, d = new Uint8Array(W * W * 4); for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4, inside = x >= 16 && x < 48 && y >= 16 && y < 48, v = !inside ? 40 : (x < 32) === litLeft ? 200 : 90; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255; } return { width: W, height: W, data: d }; };
  const ref = img(true), m = measureImage(ref);
  assert.equal(litScore(ref, img(true), m.mask), 1);
  assert.ok(litScore(ref, img(false), m.mask) < 0.1);
  const base = resolveEnvironment('showroom');
  const med = lookFromMeasures(m, m, base, { yaw: 30, pitch: 20 }, { direction: { azimuth: 80, elevation: 10 }, confidence: 0.42, confidence_level: 'medium', from: 'cast shadow' });
  assert.equal(med.env.sun.azimuth, undefined);
  assert.match(med.notes[0], /confidence 0\.42 \(medium.*key direction is kept.*azimuth:80, elevation:10/);
  // a fake renderer: a sun moved by the match lights the right half (the reference lights the left)
  const render = async (args) => { const e = args.env || {}; const I = img(!(e.sun && e.sun.azimuth !== undefined)); return { renderer: 'three (GPU)', image: encodePNG(I.width, I.height, I.data) }; };
  const r = await matchPreview({ name: 'm', views: [{ yaw: 30, pitch: 20 }], size: 64 }, render, () => ref, base, () => ({ direction: { azimuth: 80, elevation: 10 }, confidence: 0.9, confidence_level: 'high', from: 'cast shadow' }));
  assert.equal(r.look_match.kept, 'after (key kept)');
  assert.equal(r.look_match.settings.sun.azimuth, undefined);
  assert.equal(r.look_match.lit_area.before, 1);
  assert.match(r.look_match.lit_area.note, /moved key lit less of the subject/);
});
