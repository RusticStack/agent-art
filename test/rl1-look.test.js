// RL1: render look. Facet-readable looks (showroom, bay), the light rig, sets (hangar_floor, studio, pad, void),
// facet_tone in vertex colour, the model's presentation in the glb extras. Neutral made-up shapes only.
// The browser tests skip without Playwright / Chromium, like preview3-env.test.js.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Engine } from '../src/engine.js';
import { decodePNG } from '../src/png.js';
import { parseGLB } from '../src/gltfcheck.js';
import { RenderService, PreviewError, setPreviewService, closePreview } from '../src/preview3/service.js';
import { LOOK_NAMES, resolveEnvironment } from '../src/preview3/envpresets.js';
import { resolveSet, resolveLights, defaultMarkings, MAX_LIGHTS } from '../src/preview3/stagepresets.js';
import { withStage, stageJob, stageReply, checkPresentation } from '../src/preview3/stage.js';
import { withLook } from '../src/preview3/options.js';
import { normFacetTone } from '../src/model/facettone.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-rl1-'));
after(() => closePreview());

/** A neutral faceted probe: a nine-sided pod, a bevelled plate, a fin (one mesh: no named parts). */
const PROBE = [
  { type: 'cylinder', r: 0.6, h: 2.4, segments: 9, flat: true, rotate: [90, 0, 0], at: [0, 0.7, 0], color: '#e8eaec', material: { metal: 0.2, rough: 0.4 } },
  { type: 'box', w: 3, h: 0.12, d: 1, at: [0, 0.6, -0.3], color: '#e8eaec', bevel: 0.03 },
];
const probe = (e, name = 'probe', extra = {}) => e.run('model_create', { name, style: 'smooth', unwrap: false, parts: PROBE, ...extra });
const VIEW = [{ yaw: 35, pitch: 22, perspective: true, fov: 30 }];

test('the Node copy of the stage presets is byte-identical to the runtime package\'s', () => {
  const a = fs.readFileSync(path.join(ROOT, 'packages', 'three', 'src', 'stagepresets.js'), 'utf8');
  const b = fs.readFileSync(path.join(ROOT, 'src', 'preview3', 'stagepresets.js'), 'utf8');
  assert.equal(b, a, 'copy packages/three/src/stagepresets.js to src/preview3/stagepresets.js');
});

test('facet-readable looks: showroom and bay join the looks; ACES below clipping, a side key, softbox panels; old looks unchanged', () => {
  assert.deepEqual(LOOK_NAMES, ['studio', 'hangar', 'dusk', 'showroom', 'bay']);
  for (const n of ['showroom', 'bay']) {
    const p = resolveEnvironment(n);
    assert.equal(p.tone, 'aces');
    assert.ok(p.exposure < 1, `${n} exposure ${p.exposure}`);
    assert.ok(p.softbox.panels >= 10, `${n} panels`);
    assert.ok(p.ambient.intensity <= 0.2, `${n}: a weak fill keeps facet contrast`);
  }
  assert.equal(resolveEnvironment('hangar').softbox.panels, undefined);
  assert.equal(resolveEnvironment('noon').softbox.panels, 0);
  assert.equal(resolveEnvironment({ preset: 'hangar', softbox: { panels: 6 } }).softbox.panels, 6);
});

test('sets: kinds, defaults, overrides, markings; errors name the fields', () => {
  assert.equal(resolveSet(undefined), null);
  assert.equal(resolveSet(false), null);
  const h = resolveSet('hangar_floor');
  assert.equal(h.kind, 'hangar_floor');
  assert.equal(h.markings, null);   // the kind's defaults, fitted to the footprint
  assert.equal(defaultMarkings('hangar_floor', [2, 3]).length, 3);
  const s = resolveSet({ kind: 'studio', color: '#202225', shadow: false });
  assert.deepEqual([s.color, s.shadow, s.markings.length], ['#202225', false, 0]);
  const m = resolveSet({ kind: 'pad', markings: [{ kind: 'line', from: [-2, 1], to: [2, 1], w: 0.2 }, { kind: 'ring', r: 3 }] });
  assert.deepEqual(m.markings.map((x) => x.kind), ['line', 'ring']);
  assert.equal(resolveSet({ kind: 'pad', markings: false }).markings.length, 0);
  assert.equal(resolveSet(resolveSet('hangar_floor')).markings, null, 'a resolved set resolves to itself');
  assert.throws(() => resolveSet('hangar'), /set kind must be one of hangar_floor, studio, pad, void/);
  assert.throws(() => resolveSet({ kind: 'studio', colour: '#000000' }), /set has no "colour"; fields: kind, color/);
  assert.throws(() => resolveSet({ kind: 'pad', markings: [{ kind: 'line', from: [0, 0] }] }), /markings\[0\]\.to must be \[x, z\]/);
});

test('light rig: directional by azimuth / elevation or dir, point and spot at a position; at most eight; names unique', () => {
  const L = resolveLights([{ azimuth: 110, elevation: 12, color: '#9fb6e0', intensity: 0.9 }, { dir: [0, 1, 0] }, { at: [0, 1, 0], color: '#ff9a40', intensity: 30, range: 2 }]);
  assert.deepEqual(L.map((l) => [l.name, l.kind]), [['key', 'directional'], ['fill', 'directional'], ['rim', 'point']]);
  assert.equal(L[1].elevation, 90);
  assert.deepEqual(resolveLights(L), L, 'resolved lights resolve to themselves');
  assert.throws(() => resolveLights({ kind: 'spot' }), /needs at:\[x,y,z\]/);
  assert.throws(() => resolveLights(Array.from({ length: MAX_LIGHTS + 1 }, () => ({}))), /at most 8/);
  assert.throws(() => resolveLights([{ name: 'a' }, { name: 'a' }]), /two lights are named "a"/);
  assert.throws(() => resolveLights({ azimuth: 10, power: 3 }), /light\[0\] has no "power"/);
});

test('withStage: a look brings its set and lights; set:false / light:false drop them; a set alone brings its look; the model presentation is the default', () => {
  const a = withStage({ name: 'x', look: 'bay' });
  assert.equal(a.set.kind, 'hangar_floor');
  assert.equal(a.light[0].name, 'bounce');
  assert.deepEqual(withLook(a).env, { preset: 'bay' });
  const b = withStage({ name: 'x', look: 'bay', set: false, light: false });
  assert.equal(b.set, undefined); assert.equal(b.light, undefined);
  assert.equal(withStage({ name: 'x', set: 'studio' }).look, 'showroom');
  assert.equal(withStage({ name: 'x', set: 'pad', env: 'noon' }).look, undefined, 'env given: no look added');
  assert.deepEqual(withStage({ name: 'x' }), { name: 'x' }, 'nothing asked: unchanged');
  assert.equal(withStage({ name: 'x', look: 'hangar' }).set, undefined, 'the V3c looks bring no set (renders unchanged)');
  const p = withStage({ name: 'x' }, { presentation: { look: 'showroom', set: { kind: 'studio', shadow: false } } });
  assert.equal(p.look, 'showroom'); assert.equal(p.set.shadow, false);
  assert.equal(withStage({ name: 'x', look: 'studio' }, { presentation: { look: 'bay' } }).look, 'studio', 'the call wins');
  assert.deepEqual(Object.keys(stageJob(a)), ['set', 'lights']);
  assert.match(stageReply(a, { kind: 'hangar_floor', floor_y: 0, radius: 12, markings: 3 }).set, /hangar_floor: floor at y 0 m, radius 12 m, 3 markings, takes the shadow, contact 0.55 \(not in the bounds or compare\)/);
  assert.throws(() => checkPresentation({ look: 'night' }), /presentation.look must be one of studio, hangar, dusk, showroom, bay/);
  assert.throws(() => checkPresentation({ looks: 'bay' }), /presentation has no "looks"/);
});

test('facet_tone: vertex colour on flat facets (COLOR_0), deterministic, rig nodes too; 0 adds nothing', () => {
  assert.equal(normFacetTone(0), null);
  assert.throws(() => normFacetTone(0.7), /facet_tone.amount must be 0..0.6/);   // X5: the range was raised from 0..0.3
  assert.throws(() => normFacetTone({ amount: 0.1, colour: 1 }), /facet_tone.colour is not a field/);
  const e = new Engine({ home: tmp() });
  const attrs = (name) => {
    const r = e.run('model_export', { name });
    const g = parseGLB(fs.readFileSync(r.file));
    return { g, keys: g.json.meshes.flatMap((m) => m.primitives.map((p) => Object.keys(p.attributes))), bytes: fs.readFileSync(r.file) };
  };
  probe(e, 'plain');
  probe(e, 'toned', { facet_tone: 0.12 });
  probe(e, 'toned2', { facet_tone: 0.12 });
  assert.ok(attrs('plain').keys.every((k) => !k.includes('COLOR_0')));
  const t = attrs('toned');
  assert.ok(t.keys.every((k) => k.includes('COLOR_0')), JSON.stringify(t.keys));
  // values: a spread around 1 within the amount
  const colours = (g) => { const p0 = g.json.meshes[0].primitives[0], acc = g.json.accessors[p0.attributes.COLOR_0], bv = g.json.bufferViews[acc.bufferView]; const off = g.bin.byteOffset + (bv.byteOffset || 0) + (acc.byteOffset || 0); return Array.from(new Float32Array(g.bin.buffer.slice(off, off + acc.count * 12))); };
  const f = colours(t.g), lo = Math.min(...f), hi = Math.max(...f);
  assert.ok(lo >= 0.88 - 1e-6 && hi <= 1.12 + 1e-6 && hi - lo > 0.05, `tone ${lo}..${hi}`);
  assert.deepEqual(colours(attrs('toned2').g), f, 'same input, same tones');
  // named parts (a rig): every node mesh carries it
  e.run('model_create', { name: 'rigged', style: 'smooth', unwrap: false, facet_tone: 0.1, parts: PROBE.map((p, i) => ({ ...p, name: `p${i}` })) });
  assert.ok(attrs('rigged').keys.every((k) => k.includes('COLOR_0')));
});

test('presentation: stored on the model, checked on create, written to asset.extras, the preview default', () => {
  const e = new Engine({ home: tmp() });
  assert.throws(() => probe(e, 'bad', { presentation: { look: 'bay', set: 'floor' } }), /set kind must be one of/);
  probe(e, 'shown', { presentation: { look: 'bay', light: [{ name: 'warm', at: [0, 1, 0], color: '#ff9a40', intensity: 20, range: 2 }] } });
  const r = e.run('model_export', { name: 'shown' });
  const g = parseGLB(fs.readFileSync(r.file));
  const pres = g.json.asset.extras.presentation;
  assert.equal(pres.look, 'bay');
  assert.equal(pres.light[0].name, 'warm');
  assert.equal(pres.light[0].range, 2);
});

// ---------- with a browser ----------
let skip = null;
{
  const s = new RenderService({ idleMs: 60_000 });
  try { await s.start(); } catch (e) { skip = e instanceof PreviewError && e.unavailable ? `no browser for the three.js preview: ${e.message}` : null; if (!skip) throw e; }
  await s.close();
}
const lumOf = (img, x0, y0, x1, y1) => { let s = 0, n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * img.width + x) * 4; s += 0.2126 * img.data[i] + 0.7152 * img.data[i + 1] + 0.0722 * img.data[i + 2]; n++; } return s / n; };

test('three preview: bay draws a dark hangar floor (not in the model\'s pixels); the hull stays below clipping with tone steps between facets', { skip: skip || false }, async () => {
  const s = new RenderService(), old = setPreviewService(s);
  try {
    const e = new Engine({ home: tmp() });
    probe(e);
    const a = await e.run('model_preview', { name: 'probe', views: VIEW, size: 192, look: 'bay' });
    const b = await e.run('model_preview', { name: 'probe', views: VIEW, size: 192, look: 'bay', set: 'void' });
    assert.match(a.renderer, /^three \(/);
    assert.match(a.set, /^hangar_floor: floor at y/);
    assert.match(a.light, /^bounce directional/);
    assert.equal(a.views[0].pixels, b.views[0].pixels, 'the set is not counted as model pixels');
    const A = decodePNG(Buffer.from(a.image)), B = decodePNG(Buffer.from(b.image));
    // the bottom corners: floor (hangar_floor) vs nothing (void)
    const fa = lumOf(A, 4, A.height - 40, 40, A.height - 20), fb = lumOf(B, 4, B.height - 40, 40, B.height - 20);
    assert.ok(fa !== fb, 'the floor shows');
    assert.ok(fa < 90, `the floor is dark (${fa.toFixed(1)})`);
    // no clipped white on the hull; at least three distinct facet tones among the brightest pixels
    let clipped = 0; const tones = new Set();
    for (let i = 0; i < A.data.length; i += 4) { const m = Math.min(A.data[i], A.data[i + 1], A.data[i + 2]); if (m >= 254) clipped++; if (m > 120) tones.add(Math.round(m / 12)); }
    assert.ok(clipped < 30, `clipped pixels ${clipped}`);
    assert.ok(tones.size >= 4, `tone steps ${tones.size}`);
  } finally { setPreviewService(old); await s.close(); }
});

/** One bevelled block (1.8 x 0.9 x 1 m) with a material role, built from a blueprint. */
function block(e, name, material) {
  e.run('model_blueprint', { name, blueprint: { units: 'm', materials: { paint: material }, views: { side: { paths: [{ id: 'a', pts: [[0, 0], [1.6, 0], [1.8, 0.4], [1.6, 0.9], [0, 0.9], [-0.15, 0.45]], op: 'add', depth: [-0.5, 0.5], bevel: 0.04, material: 'paint' }] } } } });
  return e.run('model_build_layers', { name });
}
/** Mean absolute luminance difference of two same-size images over pixels where either is opaque (0..255). */
function lumDiff(a, b) {
  let s = 0, n = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    if (a.data[i + 3] < 128 && b.data[i + 3] < 128) continue;
    const la = 0.2126 * a.data[i] + 0.7152 * a.data[i + 1] + 0.0722 * a.data[i + 2], lb = 0.2126 * b.data[i] + 0.7152 * b.data[i + 1] + 0.0722 * b.data[i + 2];
    s += Math.abs(la - lb); n++;
  }
  return { mean: s / Math.max(1, n), n };
}

test('wear (C): grime / dust / flank / scuffs change the rendered block by at least 2 levels on average at about 50 px per metre; amount 0 changes nothing; deterministic', () => {
  const e = new Engine({ home: tmp() });
  const shot = (name) => decodePNG(Buffer.from(e.run('model_preview', { name, renderer: 'software', views: [{ yaw: 20, pitch: 25 }], size: 128 }).image));
  block(e, 'clean', { lib: 'satin_white' });
  block(e, 'zero', { lib: 'satin_white', grime: 0, dust: 0, flank: 0, scuffs: 0 });
  const r = block(e, 'worn', { lib: 'satin_white', grime: 0.6, dust: 0.5, flank: 0.6, scuffs: 0.5, scale: 1.2 });
  block(e, 'worn2', { lib: 'satin_white', grime: 0.6, dust: 0.5, flank: 0.6, scuffs: 0.5, scale: 1.2 });
  assert.match(r.materials.paint, /grime 0.6 dust 0.5 flank 0.6 scuffs 0.5 \(grime scale 1.2 m\)/);
  const clean = shot('clean'), zero = shot('zero'), worn = shot('worn');
  assert.equal(Buffer.compare(Buffer.from(clean.data), Buffer.from(zero.data)), 0, 'amount 0 = the clean image, byte for byte');
  const d = lumDiff(clean, worn);
  assert.ok(d.n > 2000, `the block covers the frame (${d.n} px)`);
  assert.ok(d.mean >= 2, `wear changes the block by ${d.mean.toFixed(2)} levels on average (>= 2)`);
  assert.equal(Buffer.compare(Buffer.from(worn.data), Buffer.from(shot('worn2').data)), 0, 'same seed, same image');
  // X10: the bad scale is refused at store now (it used to pass store and fail at build_layers)
  const bad = e.run('model_blueprint', { name: 'bad', blueprint: { units: 'm', materials: { paint: { lib: 'satin_white', grime: 0.5, scale: 0 } }, views: { side: { paths: [{ id: 'a', pts: [[0, 0], [1, 0], [1, 1]], depth: [-0.5, 0.5], material: 'paint' }] } } } });
  assert.equal(bad.stored, false);
  assert.ok(bad.problems.some((p) => /scale must be metres 0..50/.test(p)), JSON.stringify(bad.problems));
});

test('panel lines (C): linework contrast draws seams in the host paint, darkened (0.15 = faint); sunk seams get a toned floor', async () => {
  const { normBlueprint, lineParts } = await import('../src/model/blueprint.js');
  const bp = { units: 'm', materials: { paint: '#e0e0e0' }, views: { side: { paths: [
    { id: 'a', pts: [[0, 0], [1, 0], [1, 0.5], [0, 0.5]], op: 'add', depth: [-0.1, 0.1], material: 'paint' },
    { id: 's', pts: [[0.1, 0.24], [0.9, 0.24], [0.9, 0.26], [0.1, 0.26]], op: 'line', material: 'accent' },
  ] } } };
  const N = normBlueprint(bp);
  const raised = lineParts(N, 'side', { contrast: 0.15 }).parts;
  assert.ok(raised.length >= 1 && raised.every((p) => p.color === '#cccccc'), JSON.stringify(raised.map((p) => p.color)));
  const sunk = lineParts(N, 'side', { contrast: 0.15, sink_all: true }).parts;
  assert.equal(sunk.filter((p) => p.boolean === 'subtract').length, sunk.filter((p) => p.color === '#cccccc').length);
  assert.notEqual(lineParts(N, 'side', {}).parts[0].color, '#cccccc', 'no contrast: the line keeps its own material');
  assert.throws(() => lineParts(N, 'side', { contrast: 2 }), /contrast must be 0..1/);
});

test('look match (E): measures a made-up image (backdrop gradient, object, light side, warm highlight, bloom) and turns it into env settings', async () => {
  const { measureImage, lookFromMeasures, histDistance, lookDifference, kelvinOf } = await import('../src/preview3/lookmatch.js');
  // 96 x 96: a vertical backdrop gradient, a disc lit from the right with a warm tint
  const W = 96, H = 96, data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4, t = y / (H - 1), bg = 60 - 30 * t, dx = x - 48, dy = y - 48;
    if (dx * dx + dy * dy < 30 * 30) { const k = 0.35 + 0.6 * ((dx / 30) * 0.5 + 0.5); data.set([255 * k, 205 * k, 160 * k, 255], i); }
    else data.set([bg, bg + 4, bg + 10, 255], i);
  }
  const img = { width: W, height: H, data };
  const m = measureImage(img);
  assert.ok(m.backdrop.gradient > 0.05, 'top lighter than bottom');
  assert.ok(m.object_share > 0.25 && m.object_share < 0.4, `object share ${m.object_share}`);
  assert.ok(m.light_screen.x > 0.8, `lit from the right: ${JSON.stringify(m.light_screen)}`);
  assert.ok(m.highlight.kelvin < 4500, `warm highlight ${m.highlight.kelvin} K`);
  assert.ok(kelvinOf([255, 255, 255]) > 6000);
  const { env, notes } = lookFromMeasures(m, { ...m, exposure: { ...m.exposure, mean: m.exposure.mean / 2 } }, resolveEnvironment('showroom'), { yaw: 0, pitch: 0 });
  assert.ok(env.sun.azimuth > 30 && env.sun.azimuth < 180, `key toward screen right of a camera at yaw 0: ${env.sun.azimuth}`);
  assert.ok(env.exposure > resolveEnvironment('showroom').exposure, 'the reference is brighter: exposure up');
  assert.deepEqual(Object.keys(env.sky), ['zenith', 'horizon', 'ground']);
  assert.match(notes[0], /no camera fit/);
  assert.equal(histDistance(img, img), 0);
  const d = lookDifference(img, img);
  assert.deepEqual([d.histogram, d.region_mean], [0, 0]);
});

test('look match (E): with a browser, a reference rendered under another look is matched closer than the starting look', { skip: skip || false }, async () => {
  const s = new RenderService(), old = setPreviewService(s);
  try {
    const e = new Engine({ home: tmp() });
    probe(e);
    const refR = await e.run('model_preview', { name: 'probe', views: VIEW, size: 160, look: 'showroom', set: 'void', env: { sun: { azimuth: 120, elevation: 20, color: '#ffb070' }, exposure: 1.5, sky: { zenith: '#40464e', horizon: '#5a6068', ground: '#30343a' } } });
    const file = path.join(tmp(), 'ref.png');
    fs.writeFileSync(file, Buffer.from(refR.image));
    const r = await e.run('model_preview', { name: 'probe', views: VIEW, size: 160, look: 'showroom', set: 'void', match: file });
    const m = r.look_match;
    assert.ok(m.settings.sun && m.settings.sky && m.settings.exposure, JSON.stringify(m.settings));
    // X5: the looks' neutral shadow fill (was sky blue) moved this ratio from under 0.6 to 0.603; the histogram check below is unchanged
    assert.ok(m.after.region_mean < m.before.region_mean * 0.62, `regions ${m.before.region_mean} -> ${m.after.region_mean}`);
    assert.ok(m.after.histogram < m.before.histogram, `histogram ${m.before.histogram} -> ${m.after.histogram}`);
    assert.match(r.next, /keep the look/);
    const img = decodePNG(Buffer.from(r.image));
    assert.ok(img.width > img.height * 2, 'reference | before | after');
  } finally { setPreviewService(old); await s.close(); }
});

test('material library (B): new materials carry their reflection fields into part materials; build_layers lists what each role applied', async () => {
  const { MATERIAL_LIBRARY, libPart } = await import('../src/model/matlib.js');
  const { materialFields } = await import('../src/model/blueprint.js');
  for (const k of ['satin_white', 'dark_anodised', 'gunmetal', 'gold_metal', 'chrome', 'matte_polymer', 'tinted_glass', 'screen', 'lamp']) assert.ok(MATERIAL_LIBRARY[k], k);
  assert.deepEqual(libPart('satin_white').material.clearcoat, { factor: 0.45, rough: 0.22 });
  assert.equal(libPart('tinted_glass').material.transmission.attenuation.color, '#d9a35a');
  assert.equal(libPart('screen').material.emissive.holo.content, 'glyphs');
  assert.ok(libPart('matte_polymer').material.sheen);
  // the old entries give the same fields as before (no v2 keys)
  assert.deepEqual(libPart('painted_metal'), { color: '#8c949c', material: { metal: 0.3, rough: 0.48 }, wear: { amount: 0.25, seed: 1, edges: 0.45, cavity: 0.35 } });
  assert.deepEqual(materialFields('hull', { hull: { lib: 'emissive' } }), { color: '#5ee4ff', material: { emissive: { color: '#5ee4ff', strength: 5 } } });
  assert.equal(materialFields('hull', { hull: { lib: 'gold_metal', rough: 0.4 } }).material.rough, 0.4);
  assert.throws(() => materialFields('hull', { hull: { lib: 'satin_white', grime: 2 } }), /grime must be 0..1/);
  const e = new Engine({ home: tmp() });
  const oct = (x) => Array.from({ length: 8 }, (_, k) => { const a = (k / 8) * Math.PI * 2; return [+(x + Math.cos(a) * 0.2).toFixed(4), +(Math.sin(a) * 0.2).toFixed(4)]; });
  e.run('model_blueprint', { name: 'm', blueprint: { units: 'm', views: { side: { paths: [
    { id: 'a', pts: oct(0), op: 'add', depth: [-0.05, 0.05], bevel: 0.01, material: 'satin_white' },
    { id: 'b', pts: oct(0.5), op: 'add', depth: [-0.05, 0.05], bevel: 0.01, material: 'tinted_glass' },
    { id: 'c', pts: oct(1), op: 'add', depth: [-0.05, 0.05], bevel: 0.01, material: 'screen' },
  ] } } } });
  const r = e.run('model_build_layers', { name: 'm' });
  assert.match(r.materials.satin_white, /^#e4e6e8 metal 0.05 rough 0.34 clearcoat 0.45; wear 0.2 edges 0.35 cavity 0.3$/);
  assert.match(r.materials.tinted_glass, /transmission 0.82 tint #d9a35a/);
  assert.match(r.materials.screen, /emissive 2.4 \+ glyphs graphic/);
  // the glb carries the extensions
  const g = parseGLB(fs.readFileSync(e.run('model_export', { name: 'm', profile: 'three' }).file));
  const used = new Set(g.json.extensionsUsed || []);
  for (const x of ['KHR_materials_clearcoat', 'KHR_materials_transmission', 'KHR_materials_emissive_strength']) assert.ok(used.has(x), x);
});
