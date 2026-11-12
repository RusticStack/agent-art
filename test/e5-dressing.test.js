// E5 set dressing: the families (testFamily in every language and the four presets, a few seeds here; the full 12-seed
// sweep is in docs/plans/evidence/E5/results.json), the hologram material marker, scene.leaves, art_asset dress (one
// edit, nothing on a path or in a doorway, deterministic, errors with did-you-mean), the critique's constructive fixes
// preferring the set-dressing lamp, and the help section.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { getArchetype } from '../src/archetype/index.js';
import { testFamily } from '../src/archetype/testkit.js';
import { PRESET_NAMES } from '../src/projectstyle.js';
import { dressKit } from '../src/scene/critique/dress.js';
import { nearestOnPolyline } from '../src/scene/geom.js';
import { helpText } from '../src/docs.js';

const engine = () => new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'aa-e5-')) });
const errOf = (f) => { try { f(); } catch (e) { return e.message; } return ''; };
export const E5_FAMILIES = ['bench', 'street_lamp', 'path_light', 'wayfinding', 'kiosk', 'barrier', 'utility', 'shelter', 'decor', 'pad_kit', 'hologram'];

for (const id of E5_FAMILIES) {
  test(`testFamily ${id}: every type in every language and preset passes the critique and the style check`, () => {
    const A = getArchetype(id);
    assert.ok(A.dress, `${id} records its dressing kind`);
    assert.equal(A.slots.type.decide, 'required');
    // (seed k picks type k: the first seeds cover every type)
    const n = Object.keys(A.slots.type.options).length;
    const r = testFamily(engine(), id, { seeds: [1, n], presets: [PRESET_NAMES[(id.length) % PRESET_NAMES.length]] });
    assert.deepEqual(r.failures, []);
    assert.equal(r.designs, n * 4 * 2);
  });
}

test('a design records its dressing kind; lamps carry a light marker and an emissive lens', () => {
  const e = engine();
  e.run('asset_design', { name: 'lamp', archetype: 'street_lamp', choices: { type: 'single_arm', language: 'sleek' }, seed: 2 });
  const m = e.models.get('lamp');
  assert.equal(m.archetype.dress, 'light');
  assert.ok(m.parts.some((p) => p.type === 'light'));
  assert.ok(m.parts.some((p) => p.material?.emissive?.strength >= 2));
  assert.match(errOf(() => e.run('asset_design', { name: 'x', archetype: 'path_light', choices: { type: 'bollard', height: 0.3 } })), /bollard_height cannot be met.*Fix: height/);
});

test('hologram marker: material emissive.holo writes glTF extras.hologram; a wrong content says the list', () => {
  const e = engine();
  e.run('model_create', { name: 'h', style: 'smooth', parts: [{ type: 'box', name: 'scr', w: 1, h: 0.6, d: 0.02, opacity: 0.6, double_sided: true, material: { preset: 'emissive_panel', emissive: { strength: 2, holo: { content: 'rings', seed: 4 } } } }] });
  const r = e.run('model_export', { name: 'h' });
  const buf = fs.readFileSync(r.file), len = buf.readUInt32LE(12), j = JSON.parse(buf.subarray(20, 20 + len).toString());
  const mat = j.materials.find((x) => x.extras?.hologram);
  assert.equal(mat.extras.hologram.content, 'rings');
  assert.equal(mat.extras.hologram.seed, 4);
  assert.equal(mat.alphaMode, 'BLEND');
  assert.match(errOf(() => e.run('model_create', { name: 'h2', style: 'smooth', parts: [{ type: 'box', w: 1, h: 1, d: 1, material: { emissive: { holo: 'logo' } } }] })), /holo\.content must be one of glyphs, bars, rings, map, arrow, ticker/);
});

function place(e, extra = {}) {
  e.run('model_create', { name: 'deck', overwrite: true, style: 'smooth', parts: [{ type: 'box', w: 30, h: 0.4, d: 24, color: '#d8d4ca' }] });
  e.run('model_create', { name: 'pl', overwrite: true, style: 'smooth', scene: { ground: 'deck', seed: 1, paths: [{ name: 'walk', points: [[-15, 0], [15, 0]], width: 3 }], ...extra }, parts: [{ type: 'model', model: 'deck', name: 'deck' }] });
}

test('scene.leaves: stored, checked, written to the export manifest', () => {
  const e = engine();
  place(e, { leaves: { kind: 'petals', density: 1.5 } });
  const r = e.run('model_export', { name: 'pl' });
  const man = JSON.parse(fs.readFileSync(r.file.replace(/\.glb$/, '.scene.json'), 'utf8'));
  assert.deepEqual(man.leaves, { seed: 1, kind: 'petals', density: 1.5 });
  assert.match(errOf(() => place(e, { leaves: { densty: 1 } })), /densty.*did you mean "density"/);
  assert.match(errOf(() => place(e, { leaves: { kind: 'snow' } })), /scene\.leaves\.kind must be auto, petals or leaves/);
});

test('art_asset dress: one edit of groups, off the path and the doorways, deterministic; unknown set has did-you-mean', () => {
  const run = () => {
    const e = engine();
    place(e);
    const d = e.run('asset_dress', { name: 'pl', set: 'street' });
    return { e, d };
  };
  const { e, d } = run();
  assert.ok(d.added.lamp >= 4, JSON.stringify(d));
  assert.ok(d.added.bench >= 1, JSON.stringify(d));
  assert.ok(JSON.stringify(d).length < 2500);
  const def = e.models.get('pl');
  const groups = def.parts.filter((p) => p.type === 'group');
  assert.deepEqual(groups.map((g) => g.name).sort(), d.groups.slice().sort());
  for (const g of groups) for (const p of g.parts) assert.ok(nearestOnPolyline(p.at[0], p.at[2], [[-15, 0], [15, 0]]).d > 1.5 + 0.2, `${p.name} on the path`);
  assert.equal((e.run('model_check', { name: 'pl' }).issues || []).filter((x) => /street_/.test(`${x.a} ${x.b} ${x.name}`)).length, 0);
  assert.equal(JSON.stringify(run().e.models.get('pl').parts), JSON.stringify(def.parts), 'the same call twice gives the same scene');
  assert.match(errOf(() => e.run('asset_dress', { name: 'pl', set: 'plazza' })), /unknown set "plazza" \(did you mean "plaza"\?\)/);
  assert.match(errOf(() => e.run('asset_dress', { name: 'deck' })), /not a scene/);
});

test('constructive fixes prefer a set-dressing lamp from the library', () => {
  const P = { near: [], scat: [] };
  const lib = [{ name: 'old_lamp' }, { name: 'zz_light', archetype: 'street_lamp' }, { name: 'seat_a', archetype: 'bench' }, { name: 'a_bench' }];
  const kit = dressKit(P, lib);
  assert.equal(kit.lamp, 'zz_light');
  assert.equal(kit.bench, 'seat_a');
});

test('help: the dressing section shows a 3-call plaza', () => {
  const text = helpText({ topic: '3d', section: 'dressing' });
  assert.match(text, /Dress a plaza in 3 calls/);
  assert.match(text, /art_asset \{action:"dress"/);
});
