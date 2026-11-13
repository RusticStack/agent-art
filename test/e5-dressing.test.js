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
import { dressKit, soloKit } from '../src/scene/critique/dress.js';
import { nearestOnPolyline } from '../src/scene/geom.js';
import { helpText } from '../src/docs.js';
import { buildModel } from '../src/model3d.js';
import { texResolver } from '../src/modelops.js';
import { placeContext } from '../src/scene/critique/context.js';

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
  assert.equal(m.archetype.tag, 'lamp');
  // the tag, not the name, says what a placed design is to the place critique
  e.run('asset_design', { name: 'zz_glowpost', archetype: 'street_lamp', choices: { type: 'post_top' }, seed: 1 });
  e.run('asset_design', { name: 'zz_kiosk_like', archetype: 'kiosk', choices: { type: 'vending' }, seed: 1 });
  e.run('model_create', { name: 'deck', style: 'smooth', parts: [{ type: 'box', w: 20, h: 0.4, d: 20, color: '#d8d4ca' }] });
  e.run('model_create', { name: 'sq', style: 'smooth', scene: { ground: 'deck' }, parts: [{ type: 'model', model: 'deck', name: 'deck' }, { type: 'model', model: 'zz_glowpost', name: 'a1', at: [4, 0, 4] }, { type: 'model', model: 'zz_kiosk_like', name: 'a2', at: [-4, 0, -4] }] });
  const built = buildModel(e.models.get('sq'), { getModel: (n) => e.models.get(n), tex: texResolver(e), instances: true });
  const P = placeContext(built.scene, e.models.get('sq'), null);
  assert.equal(P.objs.find((x) => x.name === 'a1').sc?.[0], 'lamp');
  assert.equal(P.objs.find((x) => x.name === 'a2').sc ?? null, null, 'a vending unit is no kiosk (its name says kiosk)');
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
  assert.match(errOf(() => e.run('asset_dress', { name: 'deck' })), /not a place/);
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

test('a one-model place: the printed lamp and bench fixes use the set-dressing families of the library', () => {
  assert.deepEqual(soloKit([{ name: 'b', archetype: 'bench' }, { name: 'a', archetype: 'bench' }, { name: 'pl', archetype: 'street_lamp', scene: true }]), { lamp: null, bench: 'a' });
  const e = engine();
  const plaza = JSON.parse(fs.readFileSync(new URL('../docs/plans/evidence/E3/defs/plaza.json', import.meta.url), 'utf8'));
  const deck = plaza.parts.find((p) => p.name === 'deck'), paving = plaza.parts.find((p) => p.name === 'paving');
  e.run('asset_design', { name: 'kit_lamp', archetype: 'street_lamp', choices: { type: 'single_arm', height: 5 }, seed: 1 });
  e.run('asset_design', { name: 'kit_bench', archetype: 'bench', choices: { type: 'straight' }, seed: 1 });
  e.run('model_create', { name: 'bare', style: 'smooth', class: 'structure', scene: { intent: 'plaza' }, parts: [deck, paving] });
  const all = [];
  let r = e.run('asset_critique', { name: 'bare' });
  all.push(...(r.findings || []));
  while (r.more) { r = e.run('asset_critique', { name: 'bare', offset: all.length }); all.push(...r.findings); }
  const adds = all.filter((f) => f.fix).flatMap((f) => f.fix.add);
  assert.ok(adds.some((p) => p.type === 'model' && p.model === 'kit_lamp' && p.facing), JSON.stringify(adds.map((p) => p.model ?? p.type)));
  assert.ok(!adds.some((p) => p.type === 'light' || p.type === 'cylinder'), 'no post-plus-light stand-in when a lamp family exists');
});

// ---------- E5 fix round ----------
const E3PLAZA = () => { const { action: _a, ...d } = JSON.parse(fs.readFileSync(new URL('../docs/plans/evidence/E3/defs/plaza.json', import.meta.url), 'utf8')); return d; };
const RVPLAZA = { name: 'rv_plaza', style: 'smooth', class: 'structure', scene: { intent: 'plaza' }, parts: [
  { type: 'platform', name: 'deck', shape: 'rounded_rect', w: 34, d: 28, corner_radius: 5, thickness: 0.8, depth: 6, railing: 'outer', gaps: [[80, 100], [260, 280]] },
  { type: 'paving', name: 'paving', shape: 'rounded_rect', w: 34, d: 28, corner_radius: 5, pattern: 'grid', pitch: 1.5, border: 0.4 },
  { type: 'fountain', name: 'fountain', r: 2.8, tiers: 2, jets: 4, at: [0, 0.03, 0] },
  { type: 'planter_bed', name: 'bed_w', shape: 'rounded_rect', w: 3, d: 8, corner_radius: 0.6, at: [-11, 0.03, 0] },
  { type: 'planter_bed', name: 'bed_e', shape: 'rounded_rect', w: 3, d: 8, corner_radius: 0.6, at: [11, 0.03, 0] },
  { type: 'tree', name: 'tree_w', kind: 'blossom', h: 4, seed: 2, at: [-11, 0.5, -2.5] },
  { type: 'tree', name: 'tree_e', kind: 'blossom', h: 4, seed: 3, at: [11, 0.5, 2.5] },
] };
/** The same place as one model of parts and as a scene that places it as its ground. */
function bothWays(e, def) {
  e.run('model_create', { ...def, name: 'g_one', overwrite: true });
  e.run('model_create', { ...def, name: 'g_model', scene: undefined, overwrite: true });
  e.run('model_create', { name: 'g_scene', style: 'smooth', scene: { ground: 'deck', intent: def.scene?.intent ?? 'plaza', seed: 1 }, parts: [{ type: 'model', model: 'g_model', name: 'deck' }], overwrite: true });
}
const score = (e, n) => e.run('asset_critique', { name: n }).score;
const findingsOf = (e, n) => { let p = e.run('asset_critique', { name: n }); const all = [...p.findings]; while (p.more) { p = e.run('asset_critique', { name: n, offset: all.length }); all.push(...p.findings); } return all; };

test('fix 1: what stands inside a placed ground model counts; the same place as a scene and as one model scores within a few points, before and after dressing', () => {
  for (const def of [E3PLAZA(), RVPLAZA]) {
    const e = engine();
    bothWays(e, def);
    const s0 = e.run('asset_critique', { name: 'g_scene' }), o0 = e.run('asset_critique', { name: 'g_one' });
    assert.ok(s0.measures.landmarks >= 1, `the fountain inside the ground model is the landmark (${def.name})`);
    assert.ok(Math.abs(s0.score - o0.score) <= 6, `${def.name} bare: scene ${s0.score} vs one model ${o0.score}`);
    const ds = e.run('asset_dress', { name: 'g_scene', set: 'plaza' }), dm = e.run('asset_dress', { name: 'g_one', set: 'plaza' });
    const s1 = score(e, 'g_scene'), o1 = score(e, 'g_one');
    // (Z3, limit P2: both forms now read ONE floor, the walk areas their parts mark, and big placed things dress the
    // floor under them, not their whole box; the tolerance is back from 8 to 6. The eye cameras still stand elsewhere.)
    const fs1 = e.run('asset_critique', { name: 'g_scene' }).measures.floor_m2, fo1 = e.run('asset_critique', { name: 'g_one' }).measures.floor_m2;
    assert.ok(Math.abs(fs1 - fo1) <= 0.02 * fo1, `${def.name}: one floor measure, scene ${fs1} m2 vs one model ${fo1} m2`);
    assert.ok(Math.abs(s1 - o1) <= 6, `${def.name} dressed: scene ${s1} vs one model ${o1} (${ds.score}, ${dm.score})`);
  }
});

test('fix 2: seating is composed (backed by a bed, a tree or the edge, or a ring round the landmark), grouped with a bin or a light, lights mixed by role', () => {
  const e = engine();
  bothWays(e, RVPLAZA);
  e.run('asset_dress', { name: 'g_scene', set: 'plaza' });
  const groups = e.models.get('g_scene').parts.filter((p) => p.type === 'group');
  const of = (k) => groups.filter((g) => g.name.startsWith(`plaza_${k}`)).flatMap((g) => g.parts.map((p) => [p.at[0], p.at[2]]));
  const benches = of('benches'), ends = [...of('bins'), ...of('lamp_posts'), ...of('path_lights')];
  assert.ok(benches.length >= 6, `${benches.length} benches`);
  const anchored = ([x, z]) => Math.hypot(x, z) <= 7.5 || (Math.abs(Math.abs(x) - 11) <= 3.2 && Math.abs(z) <= 5.5) || Math.abs(x) >= 13.5 || Math.abs(z) >= 10.5;
  for (const b of benches) assert.ok(anchored(b), `bench at ${b} stands free in the paving`);
  const grouped = benches.filter(([x, z]) => ends.some(([a, c]) => Math.hypot(a - x, c - z) <= 4.5)).length;
  assert.ok(grouped >= benches.length * 0.6, `${grouped} of ${benches.length} benches in a group with a bin or light`);
  const kinds = ['lamps', 'lamp_posts', 'bollard_lights', 'path_lights', 'uplights'].filter((k) => of(k).length);
  assert.ok(kinds.length >= 3, kinds.join(', '));
});

test('fix 2g: a huge place is capped by count, and the reply says so', () => {
  const e = engine();
  e.run('model_create', { name: 'g200', style: 'smooth', class: 'structure', parts: [{ type: 'platform', name: 'deck', shape: 'rounded_rect', w: 200, d: 200, corner_radius: 30, thickness: 0.8, depth: 4 }, { type: 'paving', name: 'paving', shape: 'rounded_rect', w: 200, d: 200, corner_radius: 30, pattern: 'grid', pitch: 1.5 }] });
  e.run('model_create', { name: 'huge', style: 'smooth', scene: { ground: 'deck', intent: 'plaza', seed: 1 }, parts: [{ type: 'model', model: 'g200', name: 'deck' }] });
  const d = e.run('asset_dress', { name: 'huge', set: 'plaza' });
  assert.ok((d.added.lamp || 0) <= 24, JSON.stringify(d.added));
  assert.match(d.capped, /24 lamp/);
  assert.ok(JSON.stringify(d).length < 2500);
});

test('fix 4, 5, 8: a second dress replaces its own groups, remove:true takes them out; unknown keys have did-you-mean; pieces get their own seeds', () => {
  const e = engine();
  place(e);
  const d1 = e.run('asset_dress', { name: 'pl', set: 'street' });
  const groups = () => e.models.get('pl').parts.filter((p) => p.type === 'group').map((g) => `${g.name}:${g.parts.length}`).sort();
  const g1 = groups();
  const d2 = e.run('asset_dress', { name: 'pl', set: 'street' });
  assert.deepEqual(groups(), g1, 'never doubles');
  assert.match(d2.replaced, /groups of the earlier dress/);
  assert.deepEqual(d2.added, d1.added);
  const r = e.run('asset_dress', { name: 'pl', set: 'street', remove: true });
  assert.equal(r.removed, g1.length);
  assert.deepEqual(groups(), []);
  assert.match(errOf(() => e.run('asset_dress', { name: 'pl', sett: 'plaza' })), /unknown argument "sett" \(did you mean "set"\?\)/);
  const seeds = new Set(['street_lamp', 'street_bench', 'street_litter_bin'].map((n) => e.models.get(n).archetype.seed));
  assert.equal(seeds.size, 3, 'each piece has its own seed');
});

test('fix 6: a name or tag counts only at a human size: tiny "benches" and benches scaled to 0.01 leave the place undressed and raise a scale finding', () => {
  const e = engine();
  e.run('model_create', { name: 'g30', style: 'smooth', class: 'structure', parts: [{ type: 'platform', name: 'deck', shape: 'rounded_rect', w: 30, d: 24, corner_radius: 4, thickness: 0.8, depth: 4 }] });
  e.run('model_create', { name: 'fake_bench', style: 'smooth', parts: [{ type: 'box', w: 0.02, h: 0.02, d: 0.02 }] });
  e.run('asset_design', { name: 'real_bench', archetype: 'bench', choices: { type: 'straight' }, seed: 1 });
  for (const [n, model, scale] of [['lh1', 'fake_bench', 1], ['lh2', 'real_bench', 0.01]]) {
    e.run('model_create', { name: n, style: 'smooth', scene: { ground: 'deck', intent: 'plaza', seed: 1 }, parts: [{ type: 'model', model: 'g30', name: 'deck' }, ...Array.from({ length: 8 }, (_, i) => ({ type: 'model', model, name: `zz${i}`, scale, at: [i * 2 - 8, 0, 6] }))] });
    const all = findingsOf(e, n);
    assert.ok(all.some((f) => /nothing at human scale|no seating/.test(f.message)), `${n}: ${all.map((f) => f.message.slice(0, 60)).join(' | ')}`);
    assert.ok(all.some((f) => f.check === 'scale'), `${n}: a scale finding`);
  }
});
