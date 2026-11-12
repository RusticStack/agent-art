// A1 round 2 (review fixes): the multi-number solver and verified fix routes, all-or-nothing vary, hand
// edits that are never lost silently, the size-free design descriptor, critique by construction in every
// use class, language form, definition checks, one-reply errors, the form kit (shells, insets, collars,
// passthrough, mirror, anchors), sub-assemblies, built checks, testFamily and the project-style seam.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { solve, measure } from '../src/archetype/solver.js';
import { designModel } from '../src/archetype/design.js';
import { defineArchetype, getArchetype } from '../src/archetype/index.js';
import { Forms } from '../src/archetype/forms.js';
import { modelDescriptor, NEAR } from '../src/archetype/ops.js';
import { designDistance } from '../src/archetype/descriptor.js';
import { styleFor } from '../src/archetype/style.js';
import { PRESET_NAMES } from '../src/projectstyle.js';
import { testFamily } from '../src/archetype/testkit.js';

const engine = () => new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'aa-arch2-')) });
const errOf = (f) => { try { f(); } catch (e) { return e.message; } return ''; };

// ---------- 1. solver: several numbers at once; fixes that are verified ----------
// the reply's parts: {assembly: 'name, name (xN), ..'} -> every part name
const partNames = (r) => Object.values(r.parts).flatMap((v) => v.split(', ').map((x) => x.replace(/ \(x\d+\)$/, '')));

test('solver: a constraint no single number can meet is met by moving two together', () => {
  const params = { a: { min: 0, max: 1 }, b: { min: 0, max: 2 } };
  const layout = (P) => ({ anchors: { p: [0, 0, 0], q: [P.a, P.b, 0] } });
  const C = [{ id: 'far', kind: 'reach', a: 'p', b: 'q', min: 2.1, free: ['a', 'b'] }];
  const r = solve({ params, P0: { a: 0.2, b: 0.2 }, fixed: new Set(), constraints: C, layout });
  assert.deepEqual(r.failures, []);
  assert.ok(Math.hypot(r.P.a, r.P.b) >= 2.1 - 1e-6);
  assert.deepEqual(r.moved.map((m) => m.param).sort(), ['a', 'b']);
});

test('fix routes: six boxes at 0.7 m offers the height that works, and the route really works', () => {
  const err = errOf(() => designModel({ archetype: 'equipment_rack', choices: { height: 0.7, modules: ['box', 'box', 'box', 'box', 'box', 'box'] }, seed: 1, name: 'r' }));
  assert.match(err, /bay_fit cannot be met/);
  const h = Number(err.match(/height (\d\.\d+) m \(yours: 0\.7 m\)/)?.[1]);
  assert.ok(h > 1.1 && h < 1.5, err);
  const ok = designModel({ archetype: 'equipment_rack', choices: { height: h, modules: ['box', 'box', 'box', 'box', 'box', 'box'] }, seed: 1, name: 'r' });
  assert.equal(ok.report.params.height, h);
  // the agent set no number: the seed's numbers are re-drawn or moved, never an error telling them to leave numbers out
  const free = designModel({ archetype: 'equipment_rack', choices: { modules: ['box', 'box', 'box', 'box', 'box', 'box'] }, seed: 1, name: 'r' });
  assert.ok(free.report.params.height >= 1.1);
  for (let s = 1; s <= 30; s++) {
    const e2 = errOf(() => designModel({ archetype: 'handheld', choices: { grip: 'pistol', cell: 'under' }, seed: s, name: 'h' }));
    assert.equal(e2, '', `seed ${s}: ${e2}`);
  }
});

test('the agent\'s own numbers are never moved; moves of the seed\'s numbers are listed in adjusted', () => {
  for (let s = 1; s <= 10; s++) {
    const r = designModel({ archetype: 'handheld', choices: { length: 0.2, grip: 'pistol' }, seed: s, name: 'h' });
    assert.equal(r.report.params.length, 0.2);
    assert.ok(!r.report.moved.some((m) => m.param === 'length'));
  }
});

// ---------- 2-3. vary all or nothing; hand edits never lost silently ----------
test('hand edits: design refuses to overwrite them and names them; replace:true drops them and says so', () => {
  const e = engine();
  e.run('asset_design', { name: 'scan', archetype: 'handheld', choices: { language: 'angular', body: 'slab', grip: 'pistol', emitter: 'lens' }, seed: 3 });
  // no edits: designing the same name again replaces quietly
  e.run('asset_design', { name: 'scan', archetype: 'handheld', choices: { language: 'angular', body: 'slab', grip: 'pistol', emitter: 'lens' }, seed: 4 });
  const at = e.models.get('scan').parts.find((p) => p.name === 'emitter').at;
  e.run('model_update', { name: 'scan', set: { emitter: { at: [at[0], at[1] + 0.01, at[2]] } } });
  assert.throws(() => e.run('asset_design', { name: 'scan', archetype: 'handheld', seed: 5 }), /"scan" has hand edits since it was designed \(emitter changed \(at\)\); designing again would lose them\. Pick another name, or replace:true/);
  const r = e.run('asset_design', { name: 'scan', archetype: 'handheld', seed: 5, replace: true });
  assert.match(String(r.replaced), /hand edits dropped: emitter changed \(at\)/);
});

test('vary: says when the source has hand edits, carries colour edits, and is all or nothing', () => {
  const e = engine();
  e.run('asset_design', { name: 'scan', archetype: 'handheld', choices: { language: 'sleek', body: 'wedge', grip: 'pistol', emitter: 'dish' }, seed: 4 });
  e.run('model_update', { name: 'scan', set: { body: { color: '#e5622b' } } });
  const v = e.run('asset_vary', { name: 'scan', keep: ['language', 'body'], count: 2 });
  assert.match(v.source_edits, /carried to the siblings: body color/);
  for (const s of v.siblings) assert.equal(e.models.get(s.model).parts.find((p) => p.name === 'body').color, '#e5622b');
  // a recipe that cannot be met for any seed: nothing is written, the reply says so
  const m = e.models.get('scan');
  m.archetype = { ...m.archetype, id: 'equipment_rack', choices: { height: 0.7, modules: ['box', 'box', 'box', 'box', 'box', 'box'] }, resolved: { slots: { modules: ['box', 'box', 'box', 'box', 'box', 'box'] }, params: { height: 0.7 } } };
  const before = [...e.models.keys()].sort();
  assert.throws(() => e.run('asset_vary', { name: 'scan', keep: ['height', 'modules'], count: 2 }), /nothing was written/);
  assert.deepEqual([...e.models.keys()].sort(), before);
});

test('vary (round 3): the seed search does not depend on count; replace:true puts back the siblings it overwrote when a write fails', () => {
  const e = engine();
  e.run('asset_design', { name: 'kit', archetype: 'power_cell', choices: { language: 'angular' }, seed: 2 });
  const two = e.run('asset_vary', { name: 'kit', keep: ['language'], count: 2 }).siblings.map((s) => s.seed);
  const eight = e.run('asset_vary', { name: 'kit', keep: ['language'], count: 8, replace: true }).siblings.map((s) => s.seed);
  assert.deepEqual(eight.slice(0, 2), two, 'count 2 finds the same first siblings as count 8');
  const before = JSON.stringify(e.models.get('kit_v1').parts);
  const run = e.run.bind(e);
  e.run = (op, a, src) => { if (op === 'asset_critique' && a.name === 'kit_v2') throw new Error('disk full'); return run(op, a, src); };
  assert.throws(() => e.run('asset_vary', { name: 'kit', keep: ['language'], count: 2, seed: 50, replace: true }), /failed \(disk full\).*restored \(kit_v1, kit_v2\)/);
  e.run = run;
  assert.equal(JSON.stringify(e.models.get('kit_v1').parts), before, 'kit_v1 is back as it was');
});

// ---------- 4. sameness measures design, not size ----------
test('design distance: the same design at two sizes is the same; other stacks and other seeds differ', () => {
  const e = engine();
  const d = (name, archetype, choices, seed) => { e.run('asset_design', { name, archetype, choices, seed }); return modelDescriptor(e, name); };
  const H = { language: 'angular', body: 'wedge', grip: 'pistol', emitter: 'lens', screen: 'top', trigger: 'blade', cell: 'none' };
  const small = d('s1', 'handheld', { ...H, length: 0.22 }, 3), big = d('s2', 'handheld', { ...H, length: 0.32 }, 3);
  assert.ok(designDistance(small, big).distance < NEAR, `two sizes ${designDistance(small, big).distance}`);
  const S = { language: 'industrial', frame: 'posts', base: 'casters', top: 'cap', modules: ['box', 'drawer', 'drawer', 'panel'], handles: 'bar', latches: 'none' };
  const lo = d('k1', 'equipment_rack', { ...S, height: 1.2 }, 5), hi = d('k2', 'equipment_rack', { ...S, height: 1.5 }, 5);
  assert.ok(designDistance(lo, hi).distance < NEAR, `a rack at two heights ${designDistance(lo, hi).distance}`);
  const R = { language: 'angular', frame: 'shell', base: 'feet', top: 'cap', height: 1.2, width: 0.5, depth: 0.4 };
  const a = d('r1', 'equipment_rack', { ...R, modules: ['box', 'box'] }, 3), b = d('r2', 'equipment_rack', { ...R, modules: ['screen', 'shelf', 'drawer', 'panel'] }, 3);
  assert.ok(designDistance(a, b).distance > NEAR, `different stacks ${designDistance(a, b).distance}`);
  // seeds: ten seeds are ten designs; a mutation that ignored the seed would give distance 0 and fail this
  const seeds = Array.from({ length: 10 }, (_, i) => d(`h${i}`, 'handheld', { language: 'angular' }, i + 1));
  let min = Infinity;
  for (let i = 0; i < seeds.length; i++) for (let j = i + 1; j < seeds.length; j++) min = Math.min(min, designDistance(seeds[i], seeds[j]).distance);
  assert.ok(min > NEAR, `closest pair of seeds ${min}`);
  const same = d('h0b', 'handheld', { language: 'angular' }, 1);
  assert.ok(designDistance(seeds[0], same).distance < 1e-9, 'the same seed twice is distance 0 (what a seed-ignoring mutation gives)');
});

// ---------- 6-7. critique by construction, languages change form: testFamily ----------
for (const id of ['power_cell', 'handheld', 'equipment_rack']) {
  test(`testFamily ${id}: every language and use class passes the critique, built checks hold, languages change form`, () => {
    // (round 3: inside every G1 preset the whole style check passes, detail density (noise) included: one part
    // per physical form, the fit leaves out small details and swaps seed picks for calmer ones)
    const r = testFamily(engine(), id, { seeds: id === 'power_cell' ? 4 : 2, presets: PRESET_NAMES });
    assert.deepEqual(r.failures, []);
    assert.ok(r.designs >= 40 && r.critiques === r.designs * getArchetype(id).classes.length, `${r.designs} designs`);
    assert.ok(getArchetype('handheld').classes.includes('fp_weapon'));
  });
}

// ---------- 8. definitions are checked whole, at registration ----------
test('defineArchetype: units, drive fractions, constraint functions, classes, anchors and the example are checked at once', () => {
  const base = () => ({
    id: 'bad_one', about: 'x', class: 'prop', drive: 'size',
    params: { size: { min: 0.5, max: 1, unit: 'm' }, t: { min: 0.1, max: 0.2, unit: 'x size' } },
    slots: { arm: { decide: 'free', options: { p: 'p', q: 'q' } } },
    layout: (P) => ({ anchors: { top: [0, P.size, 0] }, boxes: {} }),
    build: (F, P) => { F.block('b', { w: P.size, h: P.size, d: P.size, at: [0, 0, 0] }); },
  });
  const all = errOf(() => defineArchetype({ ...base(), class: 'propp', params: { size: { min: 0.5, max: 1, unit: 'm' }, t: { min: 1, max: 2, unit: 'cm' }, u: { min: 0, max: 1, unit: 'x length' } }, constraints: [{ id: 'v', kind: 'value', about: 'v', free: ['size'] }, { id: 'n', kind: 'reach', free: ['size'] }] }));
  assert.match(all, /^archetype bad_one \(definition\): /);
  assert.match(all, /class "propp" is unknown \(did you mean "prop"\?\)/);
  assert.match(all, /param t: unit "cm" .*\(write metres: unit "m"\)/);
  assert.match(all, /param u: unit "x length" .*must name the driving dimension "size"/);
  assert.match(all, /constraint v: kind value needs value\(layout, params\)/);
  assert.match(all, /constraint n: about/);
  const anchor = errOf(() => defineArchetype({ ...base(), id: 'bad_two', constraints: [{ id: 'r', kind: 'reach', about: 'reach', a: 'top', b: 'nowhere', min: 0, free: ['size'] }] }));
  assert.match(anchor, /archetype bad_two \(definition\): dry run .*layout has no anchor "nowhere"/);
  const example = errOf(() => defineArchetype({ ...base(), id: 'bad_three', build: (F, P, ch) => { if (ch.arm === 'q') throw new Error('boom'); F.block('b', { w: 1, h: 1, d: 1, at: [0, 0, 0] }); }, example: { arm: 'q' } }));
  assert.match(example, /archetype bad_three \(definition\): dry run \(the example.*boom/);
  // the example must pass the critique: at registration when an engine is given, else before its first design
  const floating = { ...base(), id: 'bad_four', build: (F, P) => { F.block('b', { w: P.size, h: 0.1, d: 0.3, at: [0, 0, 0] }); F.block('c', { w: 0.1, h: 0.1, d: 0.1, at: [0, 0.4, 0] }); } };
  const e = engine();
  e.run('asset_options', {});
  assert.throws(() => defineArchetype(floating, { engine: e }), /archetype bad_four \(definition\): the example fails the critique as prop .*"c" floats/);
  assert.throws(() => getArchetype('bad_four'), /unknown archetype/, 'a rejected definition is not registered');
  defineArchetype({ ...floating, id: 'bad_five' });
  assert.throws(() => e.run('asset_design', { name: 'x', archetype: 'bad_five' }), /archetype bad_five \(definition\): the example fails the critique/);
});

// ---------- 9. one reply for every problem; names in any case; what the seed drew ----------
test('every problem in one reply; languages in any case; the reply says the size the seed drew and the defaults', () => {
  const err = errOf(() => designModel({ archetype: 'handheld', choices: { bodi: 'slab', grip: 'pistl', length: 9 }, name: 'x' }));
  assert.match(err, /unknown choice "bodi"/); assert.match(err, /grip has no option "pistl"/); assert.match(err, /length 9 is outside/);
  assert.equal(designModel({ archetype: 'handheld', choices: { language: 'Angular' }, seed: 1, name: 'x' }).report.language, 'angular');
  const e = engine();
  const r = e.run('asset_design', { name: 'rk', archetype: 'equipment_rack', choices: { language: 'industrial', frame: 'posts', base: 'feet' }, seed: 2 });
  assert.match(r.size, /^height \d\.\d+ m \(the seed drew it\)$/);
  assert.match(r.undecided.palette, /^default the neutral default/);
  assert.match(r.undecided.modules, /^default /);
  // a short stack gets a frame sized to it (no tall empty bay)
  for (let s = 1; s <= 6; s++) {
    const one = designModel({ archetype: 'equipment_rack', choices: { modules: ['drawer'], top: 'cap' }, seed: s, name: 'one' });
    const top = one.def.parts.find((p) => p.name === 'module1'), post = one.def.parts.find((p) => p.name === 'post_fl');
    const bay = post.at[1] + (post.d ?? post.h) - (top.at[1] + top.h); // boxes stand on their at; the posts stop under the top rail ring
    assert.ok(bay < 0.13, `seed ${s}: open bay ${bay} m`);
  }
});

// ---------- 10-13, 15. the form kit ----------
test('form kit: lofted shells with seams, recessed insets with chamfered rims, collars, oval grips, passthrough, mirror, anchors', () => {
  const r = designModel({ archetype: 'handheld', choices: { language: 'angular', body: 'hump', grip: 'pistol', emitter: 'lens', screen: 'top', vents: ['slats'] }, seed: 2, name: 'h' });
  const parts = r.def.parts;
  // round 3: one physical form is one part: the housing is ONE loft v2 through its stations (no slices)
  const body = parts.find((p) => p.name === 'body');
  assert.ok(body.type === 'loft' && body.sections.length >= 6 && body.resample === false, 'the housing is one loft');
  assert.ok(!parts.some((p) => /^body_\d/.test(p.name)), 'no body slices');
  assert.ok(body.sections[0].points.length > 29 && !parts.some((p) => p.name.endsWith('_lower')), 'a clamshell seam: a groove round the one body part');
  assert.ok(parts.some((p) => (p.insets || []).some((s) => s.chamfer > 0)), 'recessed insets with a chamfered rim');
  const grip = parts.find((p) => p.name === 'grip');
  assert.ok(grip && grip.type === 'loft' && grip.sections.every((q) => q.shape === 'ellipse'), 'an oval grip, one part');
  const gw = grip.sections.map((q) => q.h); // (front to back: the flare's width across is kept on the flat underside)
  assert.ok(gw[gw.length - 1] > 1.05 * gw[Math.floor(gw.length / 2)], 'the grip flares into the body (the language join on the same part, no collar part)');
  assert.ok(!parts.some((p) => /collar|pommel/.test(p.name)), 'no separate collar or pommel');
  const F = new Forms({ language: 'industrial', cls: 'prop' });
  F.block('base', { w: 0.2, h: 0.1, d: 0.2, at: [0, 0, 0] });
  const t = F.part({ type: 'tube', name: 'pipe', path: [[0.05, 0.1, 0], [0.05, 0.2, 0]], r: 0.01 }, { kind: 'metal' });
  assert.equal(F.parts.find((p) => p.name === t).color, '@metal');
  F.part({ type: 'box', name: 'knob', w: 0.02, h: 0.02, d: 0.02, at: { anchor: 'base.top', offset: [0.05, 0, 0] } });
  assert.deepEqual(F.parts.find((p) => p.name === 'knob').at, [0.05, 0.1, 0]);
  F.mirror('knob');
  assert.equal(F.parts.find((p) => p.name === 'knob').mirror, 'x');
  assert.equal(F.at({ anchor: 'ship.nose' }), null, 'an anchor the kit does not know is left to the ship pass');
});

// ---------- 14, 16. built checks; sub-assemblies ----------
test('sub-assemblies: the cell is a power_cell on a typed socket; constraints across the boundary hold on the built parts', () => {
  const e = engine();
  const r = e.run('asset_design', { name: 'h', archetype: 'handheld', choices: { grip: 'pistol', cell: 'under' }, seed: 1 });
  assert.ok(partNames(r).includes('cell_body'));
  const m = e.models.get('h');
  assert.equal(m.archetype.resolved.subs.cell.id, 'power_cell');
  assert.equal(m.sockets.cell.type, 'cell');
  assert.equal(m.sockets.cell.up.length, 3);
  assert.match(r.checks, /finger_room 0\.\d+ m, cell_fit -?\d.*\(measured on the built parts\)/);
  assert.ok(!partNames(r).some((p) => /^cell_pin/.test(p)), 'the plugged-in contacts are hidden');
});

// ---------- 18. the project-style seam (G1, src/projectstyle.js) ----------
test('project style: the project language is the default, roles stay "@role" (re-skinnable), project bevel and materials, the style check passes', () => {
  const e = engine();
  e.run('project_create', { name: 'fleet', style: 'industrial_utility' });
  const s = styleFor(e.projects.get('fleet'));
  assert.equal(s.language, 'industrial'); assert.equal(s.bevel.name, 'chamfer');
  const r = e.run('asset_design', { name: 'p', archetype: 'handheld', project: 'fleet', seed: 2 });
  assert.match(r.language, /^industrial \(the project style\)/);
  const m = e.models.get('p');
  assert.deepEqual(m.archetype.style, { project: 'fleet', revision: e.projects.get('fleet').style.revision });
  assert.equal(m.livery, undefined, 'no livery: the project colours the roles at build');
  assert.ok(m.parts.every((p) => typeof p.color !== 'string' || p.color.startsWith('@')), 'every colour is an @role');
  assert.ok(m.parts.filter((p) => p.bevel?.segments).every((p) => p.bevel.segments <= 2), 'within one step of the project bevel (chamfer)');
  assert.ok(m.parts.some((p) => p.material && typeof p.material === 'object' && Number.isFinite(p.material.rough)), 'materials from the project material set');
  for (const cls of ['hero_prop', 'fp_weapon']) { const c = e.run('asset_critique', { name: 'p', class: cls }); assert.deepEqual(c.issues.map((i) => i.message), [], `${cls}: the whole critique passes, the style check's detail density included`); }
  // an explicit language wins for form; the colours stay the project's
  const own = e.run('asset_design', { name: 'q', archetype: 'handheld', project: 'fleet', choices: { language: 'sleek' }, seed: 2 });
  assert.equal(own.language, 'sleek');
  assert.ok(e.models.get('q').parts.every((p) => typeof p.color !== 'string' || p.color.startsWith('@')));
  // a new project style re-skins the stored design: nothing in it changes, the build reads the new roles
  e.run('project_update', { name: 'fleet', style: 'military_matte' });
  assert.equal(e.run('asset_critique', { name: 'q', class: 'hero_prop', checks: ['style'] }).metrics.style.preset, 'military_matte');
  assert.throws(() => e.run('asset_design', { name: 'z', archetype: 'handheld', project: 'nope' }), /no project "nope"/);
});

// ---------- A1 round 3 ----------
test('one part per physical form: update set body recolours the whole housing; a 6-module rack lists its parts by assembly', () => {
  const e = engine();
  const r = e.run('asset_design', { name: 'h', archetype: 'handheld', choices: { language: 'angular', body: 'slab', grip: 'pistol', emitter: 'lens' }, seed: 2 });
  assert.equal(r.parts.body, 'body', 'the housing is one part (the clamshell seam is a groove in it)');
  e.run('model_update', { name: 'h', set: { body: { color: '#ff0000' } } });
  const m = e.models.get('h');
  assert.equal(m.parts.find((p) => p.name === 'body').color, '#ff0000');
  assert.deepEqual(m.parts.filter((p) => /^body/.test(p.name)).map((p) => p.name), ['body'], 'nothing else of the housing keeps the old colour');
  assert.ok(!m.parts.some((p) => /^grip_(collar|pommel)$|^handle_post/.test(p.name)), 'grip, collar and pommel are one part');
  const rack = e.run('asset_design', { name: 'r', archetype: 'equipment_rack', choices: { language: 'industrial', frame: 'cage', base: 'feet', top: 'handles', modules: ['box', 'drawer', 'drawer', 'panel', 'screen', 'shelf'], handles: 'bar', latches: 'clamp' }, seed: 3 });
  for (let i = 1; i <= 6; i++) assert.ok(rack.parts[`module${i}`], `module${i} is a group`);
  assert.ok(/carry_l/.test(rack.parts.carry) && !/post/.test(rack.parts.carry), 'a carry handle is one part (its posts are the same sweep)');
  assert.equal(rack.parts.rail.split(', ')[0], 'rail_top', 'the top rails are one ring');
  assert.ok(JSON.stringify(rack.parts).length < 2500, `parts ${JSON.stringify(rack.parts).length} chars`);
  assert.ok(JSON.stringify(rack).length < 3000, `reply ${JSON.stringify(rack).length} chars`);
});

test('loft resample:false (opt-in): sections taken point for point; a count mismatch is refused; options mark sub-assemblies', () => {
  const e = engine();
  const sq = (s) => [[0, s], [-s, s], [-s, -s], [s, -s], [s, s]];
  const r = e.run('model_create', { name: 'lf', style: 'smooth', class: 'prop', parts: [{ type: 'loft', name: 'l', length: 0.2, sections: [{ at: 0, points: sq(0.05) }, { at: 1, points: sq(0.03) }], resample: false, rings: 1 }] });
  assert.ok(r.triangles > 0 && r.triangles <= 2 * 5 * 2 + 2 * 5, `point for point: ${r.triangles} triangles (5 points a ring)`);
  assert.throws(() => e.run('model_create', { name: 'lg', style: 'smooth', class: 'prop', parts: [{ type: 'loft', name: 'l', length: 0.2, sections: [{ at: 0, points: sq(0.05) }, { at: 1, points: [[0, 0.03], [-0.03, 0.03], [-0.03, -0.03], [0.03, -0.03], [0.03, 0], [0.03, 0.03]] }], resample: false }] }), /resample:false needs every section to have the same point count/);
  const menu = e.run('asset_options', {});
  assert.match(menu.archetypes.find((a) => a.id === 'power_cell').sub_assembly, /plugs into a cell socket \(handheld cell\); designable alone too/);
  assert.equal(menu.archetypes.find((a) => a.id === 'handheld').sub_assembly, undefined);
  for (const id of ['handheld', 'equipment_rack']) assert.ok(JSON.stringify(e.run('asset_options', { archetype: id })).length < 2500, `options ${id} under 2500 characters`);
  // nothing lost: detail:true says what each number and constraint means
  const full = e.run('asset_options', { archetype: 'handheld', detail: true });
  assert.match(full.numbers.grip_at, /where the hand sits/);
  assert.ok(full.constraints.includes('finger_room: the fingers clear an under-slung cell'));
  assert.match(e.run('asset_options', { archetype: 'handheld' }).detail, /detail:true/);
});

test('style fit: a calm swap only ever replaces a seed pick, and the styled design passes the whole critique', () => {
  const e = engine();
  e.run('project_create', { name: 'calm', style: 'clean_frontier' });
  let swaps = 0;
  for (let s = 1; s <= 4; s++) {
    const r = e.run('asset_design', { name: `c${s}`, archetype: 'equipment_rack', project: 'calm', choices: { language: 'angular' }, seed: s });
    if (/swapped/.test(r.fit || '')) swaps++;
    assert.equal(r.critique.verdict, 'pass', `seed ${s}: ${r.critique.first}`);
  }
  // the agent's own feet are never swapped
  const own = e.run('asset_design', { name: 'own', archetype: 'equipment_rack', project: 'calm', choices: { language: 'angular', base: 'feet' }, seed: 2 });
  assert.equal(e.models.get('own').archetype.resolved.slots.base, 'feet');
  assert.ok(!/base .* swapped/.test(own.fit || ''));
  assert.ok(swaps >= 0);
});

test('a styled design that still fails its detail limit (the agent\'s own choices) gets a next step that works', () => {
  const e = engine();
  e.run('project_create', { name: 'tight', style: { preset: 'clean_frontier', density: { hero_prop: { small: 1 }, fp_weapon: { small: 1 } } } });
  const r = e.run('asset_design', { name: 't', archetype: 'handheld', project: 'tight', choices: { language: 'angular', body: 'slab', grip: 'pistol', emitter: 'lens', screen: 'rear', trigger: 'blade', cell: 'none', lights: 0, vents: 0, length: 0.32, emitter_len: 0.12, emitter_size: 0.4 }, seed: 2 });
  assert.equal(r.critique.verdict, 'fail', 'a limit of 1 small detail per m2 and the agent\'s own small parts');
  const m = /art_model \{action:"update", name:"t", remove:(\[[^\]]*\])\} removes/.exec(r.next);
  assert.ok(m, r.next);
  e.run('model_update', { name: 't', remove: JSON.parse(m[1]) });
  for (const cls of ['hero_prop', 'fp_weapon']) assert.equal(e.run('asset_critique', { name: 't', class: cls }).verdict, 'pass', `${cls} passes after the printed step`);
});

test('fit is containment: an inner box that fits by size but pokes out fails; fit_size keeps the size-only measure', () => {
  const O = { min: [0, 0, 0], max: [1, 1, 1] }, I = { min: [0.7, 0.2, 0.2], max: [1.2, 0.6, 0.6] };
  const L = { boxes: { i: I, o: O } };
  assert.equal(Math.round(measure({ id: 'f', kind: 'fit', a: 'i', b: 'o' }, L, {}).value * 1000) / 1000, -0.2, 'pokes out 0.2 on x');
  assert.equal(Math.round(measure({ id: 's', kind: 'fit_size', a: 'i', b: 'o' }, L, {}).value * 1000) / 1000, 0.5, 'by size it fits');
  // the solver moves a free number until the box is inside (and reports the nearest fix when it cannot)
  const lay = (P) => ({ boxes: { i: { min: [P.x, 0.2, 0.2], max: [P.x + 0.3, 0.6, 0.6] }, o: O } });
  const r = solve({ params: { x: { min: 0, max: 1 } }, P0: { x: 0.9 }, fixed: new Set(), constraints: [{ id: 'in', kind: 'fit', about: 'in', a: 'i', b: 'o', min: 0, free: ['x'] }], layout: lay });
  assert.deepEqual(r.failures, []);
  assert.ok(r.P.x <= 0.7 + 1e-6, `moved inside: x ${r.P.x}`);
  const no = solve({ params: { x: { min: 0.8, max: 1 } }, P0: { x: 0.9 }, fixed: new Set(), constraints: [{ id: 'in', kind: 'fit', about: 'in', a: 'i', b: 'o', min: 0, free: ['x'] }], layout: lay });
  assert.equal(no.failures[0].id, 'in');
});

test('sub-assemblies claim their footprint before the host builds: a host detail never shares the plane with the sub', () => {
  const pad = {
    id: 'r3_pad', version: 1, about: 'a keypad module', class: 'prop', drive: 'width',
    slots: { keys: { decide: 'free', about: 'keys', options: { one: 'one key', two: 'two keys' } } },
    params: { width: { min: 0.06, max: 0.08, unit: 'm', about: 'width' } },
    plug: { type: 'pad', anchor: 'plug', look: [0, 0, -1], up: [0, 1, 0] },
    layout: (P) => ({ anchors: { plug: [0, 0, 0] }, boxes: { body: { min: [-P.width / 2, 0, 0], max: [P.width / 2, P.width, 0.008] } }, normals: {}, com: [0, P.width / 2, 0.004], support: { min: [-P.width / 2, 0], max: [P.width / 2, 0.008] } }),
    build: (F, P) => { F.block('frame', { w: P.width, h: P.width, d: 0.008, at: [0, 0, 0.004], kind: 'frame' }); },
  };
  const host = {
    id: 'r3_panel', version: 1, about: 'a panel with a pad and a label', class: 'prop', drive: 'height',
    slots: { input: { decide: 'free', about: 'input', options: { pad: { about: 'pad', sub: { archetype: 'r3_pad', socket: 'kp', drive: () => ({ width: 0.07 }) } }, none: 'nothing' } } },
    params: { height: { min: 0.3, max: 0.3, unit: 'm', about: 'height' } },
    layout: () => ({ anchors: {}, boxes: {}, sockets: { kp: { at: [0, 0.1, 0.03], look: [0, 0, 1], up: [0, 1, 0], accepts: 'pad' } }, normals: {}, com: [0, 0.15, 0.015], support: { min: [-0.1, 0], max: [0.1, 0.03] } }),
    // the label is asked for right where the pad plugs in
    build: (F, P) => { F.block('panel', { w: 0.2, h: P.height, d: 0.03, at: [0, 0, 0.015], kind: 'shell', tier: 'large' }); F.plate('label', { face: 'front', c: [0, 0.135, 0.03], size: [0.05, 0.03], t: 0.003, kind: 'marking' }); },
    example: { input: 'pad' },
  };
  defineArchetype(pad); defineArchetype(host);
  const { def } = designModel({ archetype: 'r3_panel', choices: { input: 'pad' }, seed: 1, name: 'pn' });
  const label = def.parts.find((p) => p.name === 'label'), frame = def.parts.find((p) => p.name === 'input_frame');
  assert.ok(frame, 'the sub is adopted');
  if (label) assert.ok(label.at[0] + 0.025 <= -0.035 + 1e-6 || label.at[0] - 0.025 >= 0.035 - 1e-6, `the label moved off the pad (x ${label.at[0]})`);
  assert.equal(def.parts[0].name, 'panel', 'the host parts come first in the list');
});
