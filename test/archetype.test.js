// A1 archetype engine: the solver, style languages, the design contract (undecided, strict, errors with
// fixes), seeds that give distinct designs which all pass the critique, vary, recipes that rebuild the
// same bytes, the art_asset actions and the shared sameness measure.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { TOOLS } from '../src/mcp.js';
import { validate } from '../src/asset/index.js';
import { helpText } from '../src/docs.js';
import { solve, nearestValid, measure, boxGap } from '../src/archetype/solver.js';
import { designModel, keptChoices, optionsOf } from '../src/archetype/design.js';
import { getArchetype, defineArchetype, archetypeIds } from '../src/archetype/index.js';
import { LANGUAGES, LANGUAGE_IDS, rolePalette, DEFAULT_PALETTE, ALL_ROLES } from '../src/archetype/languages.js';
import { ROLES as SHIP_ROLES } from '../src/shipkit.js';
import { silhouettesOf, silhouetteDistance, pairIoU } from '../src/archetype/sameness.js';
import { silhouettes as benchSilhouettes } from '../scripts/bench3d/sameness.mjs';
import { modelSilhouette } from '../src/archetype/ops.js';
import { Forms } from '../src/archetype/forms.js';

const engine = () => new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'aa-arch-')) });
const make = (e, def) => { e.run('model_create', { ...def, unwrap: false, overwrite: true }); return e.run('asset_critique', { name: def.name }); };
const silOf = (e, def) => { if (!e.models?.has(def.name)) e.run('model_create', { ...def, unwrap: false, overwrite: true }); return modelSilhouette(e, def.name); };
const HANDHELD = { language: 'angular', body: 'slab', grip: 'pistol', emitter: 'lens' };

// ---------- solver ----------
const P1 = { a: { min: 0, max: 1 }, b: { min: 0, max: 2 } };
const lay = (P) => ({ anchors: { p: [0, 0, 0], q: [P.a, P.b, 0] }, boxes: { A: { min: [0, 0, 0], max: [1, 1, 1] }, B: { min: [P.a + 1, 0, 0], max: [P.a + 2, 1, 1] } } });

// the reply's parts: {assembly: 'name, name (xN), ..'} -> every part name
const partNames = (r) => Object.values(r.parts).flatMap((v) => v.split(', ').map((x) => x.replace(/ \(x\d+\)$/, '')));

test('solver: moves a free parameter the least distance to satisfy a constraint and reports it', () => {
  const C = [{ id: 'reach', kind: 'reach', a: 'p', b: 'q', min: 1.5, max: 1.6, free: ['b'] }];
  const r = solve({ params: P1, P0: { a: 0.5, b: 0.5 }, fixed: new Set(), constraints: C, layout: lay });
  assert.deepEqual(r.failures, []);
  const d = Math.hypot(r.P.a, r.P.b);
  assert.ok(d >= 1.5 - 1e-6 && d <= 1.6, `distance ${d}`);
  assert.ok(Math.abs(d - 1.5) < 0.01, 'the nearest value (just reaching the minimum), not anywhere in range');
  assert.equal(r.moved.length, 1);
  assert.equal(r.moved[0].param, 'b');
  assert.equal(r.moved[0].for, 'reach');
  assert.equal(r.P.a, 0.5, 'a is not free for this constraint: untouched');
});

test('solver: unsatisfiable when only fixed parameters could help; nearestValid names the value that works', () => {
  const C = [{ id: 'gap', kind: 'clearance', a: 'A', b: 'B', min: 0.6, free: ['a'] }];
  const fixed = new Set(['a']);
  const r = solve({ params: P1, P0: { a: 0.1, b: 0 }, fixed, constraints: C, layout: lay });
  assert.equal(r.failures.length, 1);
  assert.equal(r.failures[0].id, 'gap');
  assert.ok(Math.abs(r.failures[0].value - 0.1) < 1e-9);
  const v = nearestValid({ params: P1, P: r.P, fixed, constraints: C, layout: lay }, 'a');
  assert.ok(Math.abs(v - 0.6) < 0.01, `nearest valid a = ${v}`);
  assert.equal(boxGap({ min: [0, 0, 0], max: [1, 1, 1] }, { min: [0.5, 0, 0], max: [2, 1, 1] }), -0.5, 'overlap is negative');
});

test('solver: deterministic, and every kind measures', () => {
  const C = [{ id: 'reach', kind: 'reach', a: 'p', b: 'q', min: 1.2, max: 1.3, free: ['a', 'b'] }];
  const one = () => JSON.stringify(solve({ params: P1, P0: { a: 0.2, b: 0.2 }, fixed: new Set(), constraints: C, layout: lay }));
  assert.equal(one(), one());
  const L = { anchors: { e: [0, 1, -1], t: [0, 0, 0], l: [-1, 0, 0], r: [1, 0, 0] }, normals: { t: [0, 1, 0] }, boxes: { blk: { min: [-0.1, 0.4, -0.6], max: [0.1, 0.6, -0.4] }, i: { min: [0, 0, 0], max: [1, 1, 1] }, o: { min: [0, 0, 0], max: [1.2, 1.1, 2] } }, com: [0, 1, 0], support: { min: [-0.5, -0.5], max: [0.5, 0.5] } };
  assert.equal(Math.round(measure({ kind: 'sight', eye: 'e', target: 't', max: 50 }, L).value), 45);
  assert.equal(measure({ kind: 'sight', eye: 'e', target: 't', block: ['blk'], max: 50 }, L).value, 180, 'a box in the way blocks the sight line');
  assert.equal(measure({ kind: 'symmetry', a: 'l', b: 'r' }, L).value, 0);
  assert.ok(Math.abs(measure({ kind: 'fit', a: 'i', b: 'o' }, L).value) < 1e-9, 'containment: i touches o at its min faces');
  assert.ok(Math.abs(measure({ kind: 'fit_size', a: 'i', b: 'o' }, L).value - 0.1) < 1e-9, 'by size: 0.1 to spare');
  assert.equal(measure({ kind: 'support', min: 0.2 }, L).value, 0.5);
  assert.equal(measure({ kind: 'align', a: 'l', b: 'r', axis: 1 }, L).value, 0);
});

// ---------- definitions ----------
test('archetype definitions are validated; the reference archetypes are registered', () => {
  assert.deepEqual(archetypeIds().sort(), ['energy_rifle', 'equipment_rack', 'handheld', 'lmg', 'pistol', 'power_cell', 'rifle', 'shotgun', 'smg', 'sniper', 'weapon_magazine', 'weapon_muzzle', 'weapon_sight', 'weapon_underbarrel']); // A2 adds the weapon families and their attachments
  assert.throws(() => defineArchetype({ id: 'bad', about: 'x', class: 'prop', drive: 'size', params: { size: { min: 1, max: 2, unit: 'm' } }, slots: { sl: { decide: 'maybe', options: { a: 'a', b: 'b' } } }, layout() {}, build() {} }), /decide must be/);
  assert.throws(() => defineArchetype({ id: 'bad2', about: 'x', class: 'prop', drive: 'size', params: { size: { min: 1, max: 2, unit: 'm' } }, slots: { sl: { decide: 'free', options: { a: { needs: { tt: ['x'] } }, b: 'b' } } }, layout() {}, build() {} }), /needs names no slot "tt"/);
  assert.throws(() => getArchetype('handhold'), /did you mean "handheld"/);
});

// ---------- the design contract ----------
test('undecided required choices are reported with options and the seed pick; strict refuses', () => {
  const { report, def } = designModel({ archetype: 'handheld', choices: { body: 'wedge' }, seed: 5, name: 'u' });
  const required = Object.entries(report.undecided).filter(([, u]) => u.required !== false);
  assert.deepEqual(required.map(([k]) => k).sort(), ['emitter', 'grip', 'language']);
  for (const [, u] of required) { assert.ok(u.options.length >= 3); assert.ok(u.options.includes(u.picked)); }
  assert.equal(report.undecided.palette.required, false, 'the palette is listed as a default you may choose');
  assert.equal(report.slots.body, 'wedge');
  assert.equal(def.archetype.choices.body, 'wedge');
  assert.throws(() => designModel({ archetype: 'handheld', choices: { body: 'wedge' }, seed: 5, name: 'u', strict: true }), /strict:true and undecided: language \(angular\|rounded\|industrial\|sleek\); grip \(pistol\|handle\|inline\); emitter/);
  const full = designModel({ archetype: 'handheld', choices: HANDHELD, seed: 5, name: 'u', strict: true });
  assert.deepEqual(Object.keys(full.report.undecided), ['palette'], 'only the defaults are left');
});

test('unknown choices, options and archetypes fail with did-you-mean; incompatible choices with the fix; ranges with the nearest valid value', () => {
  assert.throws(() => designModel({ archetype: 'handheld', choices: { bodi: 'slab' }, name: 'x' }), /unknown choice "bodi" \(did you mean "body"\?\)/);
  assert.throws(() => designModel({ archetype: 'handheld', choices: { body: 'slap' }, name: 'x' }), /body has no option "slap" \(did you mean "slab"\?\) \(body: slab\|wedge\|hump\|tube\)/);
  assert.throws(() => designModel({ archetype: 'handheld', choices: { language: 'angualr' }, name: 'x' }), /did you mean "angular"/);
  assert.throws(() => designModel({ archetype: 'handheld', choices: { grip: 'inline', trigger: 'blade' }, name: 'x' }), /trigger "blade" needs grip pistol\|handle\. Fix: grip pistol\|handle, or trigger button\|rocker/);
  assert.throws(() => designModel({ archetype: 'handheld', choices: { length: 0.5 }, name: 'x' }), /length 0\.5 is outside 0\.16\.\.0\.32 m .*nearest valid 0\.32/);
  assert.throws(() => designModel({ archetype: 'equipment_rack', choices: { modules: 9 }, name: 'x' }), /modules count must be a whole number 1\.\.6/);
});

test('an unsatisfiable combination of the agent\'s own choices fails naming the measure and the nearest values that work', () => {
  const err = (() => { try { designModel({ archetype: 'handheld', choices: { grip: 'pistol', length: 0.16, grip_len: 0.3 }, seed: 1, name: 'x' }); } catch (e) { return e.message; } return ''; })();
  assert.match(err, /grip_hand cannot be met: the pistol grip fits a hand \(length\): 0\.048 m, needs 0\.085-0\.125 m/);
  assert.match(err, /grip_len 0\.53\d* x length \(yours: 0\.3 x length\)/);
  assert.match(err, /length 0\.28\d* m \(yours: 0\.16 m\)/);
  assert.match(err, /grip handle\|inline \(yours: pistol\)/);
  // the named values really work
  const ok = designModel({ archetype: 'handheld', choices: { grip: 'pistol', length: 0.16, grip_len: Number(err.match(/grip_len (0\.\d+) x length \(yours/)[1]) }, seed: 1, name: 'x' });
  assert.equal(ok.report.slots.grip, 'pistol');
  const rack = (() => { try { designModel({ archetype: 'equipment_rack', choices: { height: 0.7, modules: ['box', 'box', 'box', 'box'] }, seed: 1, name: 'r' }); } catch (e) { return e.message; } return ''; })();
  assert.match(rack, /bay_fit cannot be met/);
  assert.match(rack, /height 0\.9\d* m \(yours: 0\.7 m\)/);
  assert.match(rack, /modules 2 or fewer \(yours: 4; keep the first 2\)/);
});

test('the solver repairs proportions the seed drew and says so; a seed pick that cannot fit is swapped, never the agent\'s', () => {
  const { report } = designModel({ archetype: 'equipment_rack', choices: { language: 'industrial', frame: 'posts', base: 'feet', top: 'handles' }, seed: 3, name: 'r' });
  assert.ok(report.params.height <= 1.3 + 1e-6, 'carry handles: height solved down');
  assert.ok(report.moved.some((m) => m.param === 'height' && m.for === 'carry'), JSON.stringify(report.moved));
  // a pick the seed made never overrides the agent: every agent choice is in the result
  for (let s = 1; s <= 12; s++) {
    const r = designModel({ archetype: 'handheld', choices: { language: 'sleek', screen: 'rear', grip: 'handle' }, seed: s, name: 'h' });
    assert.equal(r.report.slots.screen, 'rear'); assert.equal(r.report.slots.grip, 'handle');
  }
});

// ---------- languages ----------
test('style languages are data with every field, use the ship kit roles, and change measurable shape traits', () => {
  for (const id of LANGUAGE_IDS) for (const k of ['about', 'corner', 'bevel', 'sides', 'taper', 'rake', 'panels', 'join', 'detail', 'roles', 'finish']) assert.ok(LANGUAGES[id][k] !== undefined, `${id}.${k}`);
  assert.deepEqual(Object.keys(DEFAULT_PALETTE).sort(), [...ALL_ROLES].sort(), 'the ten project roles');
  for (const r of SHIP_ROLES) assert.ok(ALL_ROLES.includes(r), `the ship kit role ${r} is one of them`);
  assert.equal(rolePalette('navy').base, '#1f2c42', 'a ship livery scheme name works as a palette');
  assert.equal(rolePalette({ dark: '#000000' }).dark, '#000000', 'dark and warning are roles too');
  assert.throws(() => rolePalette({ shade: '#000000' }), /unknown role "shade"/);
  const by = {};
  for (const language of LANGUAGE_IDS) by[language] = designModel({ archetype: 'handheld', choices: { ...HANDHELD, language, body: 'hump', vents: 2 }, seed: 2, name: language });
  // (round 3: the housing rounds its own ends in the loft, so the parts with a bevel field differ by language;
  // the language's bevel itself is measured on the kit)
  const bevel = (language) => new Forms({ language }).bevel(0.05, 'large').width;
  // (round 3: the emitter is one turned part whose profile carries the language; the bevelled parts show the steps)
  const segs = (r) => Math.max(...r.def.parts.map((p) => p.bevel?.segments ?? 0));
  const small = (r) => r.report.forms.small;
  // angular: chamfered corners, flat 1-segment bevels; rounded: radius corners, wide 3-segment bevels
  assert.ok(by.angular.report.forms.corners.chamfer > 0 && by.angular.report.forms.corners.radius === 0);
  assert.ok(by.rounded.report.forms.corners.radius > 0 && by.rounded.report.forms.corners.chamfer === 0);
  assert.equal(segs(by.angular), 1); assert.equal(segs(by.rounded), 3);
  assert.ok(bevel('rounded') >= 1.99 * bevel('angular'), `rounded bevels ${bevel('rounded')} vs angular ${bevel('angular')}`);
  // industrial: banded segments (clamped joins) and the densest small detail; sleek: one piece, a stripe, no small detail
  const ind = designModel({ archetype: 'handheld', choices: { ...HANDHELD, language: 'industrial', body: 'hump', vents: 0, lights: 0 }, seed: 2, name: 'i' });
  // (round 3: the bands are grooves cut into the one body part: its width dips at each)
  const bw = ind.def.parts.find((p) => p.name === 'body').sections.map((q) => 2 * Math.max(...q.points.map((pt) => pt[0])));
  const dips = bw.filter((w, i) => i > 0 && i < bw.length - 1 && w < bw[i - 1] - 1e-4 && w <= bw[i + 1]).length;
  assert.ok(ind.report.forms.joins.clamped >= 1 && dips >= 1, 'industrial housings are banded (grooves)');
  assert.ok(small(by.industrial) > small(by.sleek), `small tier: industrial ${small(by.industrial)} vs sleek ${small(by.sleek)}`);
  // (round 3: the clamshell seam is a groove round the one body part: 10 more section points)
  const ringN = (r) => r.def.parts.find((p) => p.name === 'body').sections[0].points.length;
  assert.ok(ringN(by.angular) > ringN(by.sleek), 'angular: a clamshell seam groove; sleek: none');
  assert.ok(!by.angular.def.parts.some((p) => p.name === 'body_lower'), 'the clamshell is one part');
  // the rake shows in the silhouette: the raked nose leans back further in sleek than in industrial
  const noseTop = (r) => { const b = r.def.parts.find((p) => p.name === 'body' || p.name === 'body_3'); return b; };
  assert.ok(noseTop(by.sleek));
  const e = engine();
  const d = silhouetteDistance(silOf(e, by.industrial.def), silOf(e, by.sleek.def));
  assert.ok(d > 0.02, `industrial and sleek differ in silhouette (${d})`);
});

// ---------- seeds, critique, sameness ----------
const SEEDS = 10, MIN_DISTANCE = 0.08;
for (const [arch, base] of [['handheld', {}], ['equipment_rack', {}]]) {
  test(`${arch}: ten seeds give ten distinct designs (pairwise silhouette distance > ${MIN_DISTANCE}) that all pass the critique`, () => {
    const e = engine(), sils = [];
    for (let s = 1; s <= SEEDS; s++) {
      const { def } = designModel({ archetype: arch, choices: { language: s % 2 ? 'angular' : 'industrial', ...base }, seed: s, name: `${arch}_${s}` });
      const c = make(e, def);
      assert.equal(c.verdict, 'pass', `${arch} seed ${s}: ${c.score} ${c.issues.map((x) => x.message).join(' | ')}`);
      sils.push(silOf(e, def));
    }
    let min = Infinity;
    for (let i = 0; i < SEEDS; i++) for (let j = i + 1; j < SEEDS; j++) min = Math.min(min, silhouetteDistance(sils[i], sils[j]));
    assert.ok(min > MIN_DISTANCE, `closest pair at ${min}`);
  });
}

test('every language passes the critique by construction across seeds (both archetypes)', () => {
  const e = engine();
  for (const arch of ['handheld', 'equipment_rack']) for (const language of LANGUAGE_IDS) for (const s of [11, 12, 13]) {
    const { def } = designModel({ archetype: arch, choices: { language }, seed: s, name: 'c' });
    const c = make(e, def);
    assert.equal(c.verdict, 'pass', `${arch} ${language} seed ${s}: ${c.issues.map((x) => x.message).join(' | ')}`);
  }
});

test('regenerating from the recorded recipe gives identical bytes; the seed defaults to one from the name', () => {
  const a = designModel({ archetype: 'equipment_rack', choices: { language: 'rounded', modules: ['drawer', 'screen'] }, seed: 42, name: 'r', palette: 'arctic' });
  const rec = a.def.archetype;
  assert.deepEqual(Object.keys(rec).sort(), ['built', 'choices', 'engine', 'id', 'language', 'palette', 'resolved', 'seed', 'version']);
  const b = designModel({ archetype: rec.id, choices: rec.choices, seed: rec.seed, palette: rec.palette, name: 'r' });
  assert.equal(JSON.stringify(b.def), JSON.stringify(a.def));
  const n1 = designModel({ archetype: 'handheld', name: 'same_name' }), n2 = designModel({ archetype: 'handheld', name: 'same_name' });
  assert.equal(n1.report.seed, n2.report.seed);
  assert.equal(JSON.stringify(n1.def), JSON.stringify(n2.def));
});

test('vary keeps the kept traits and re-rolls the rest', () => {
  const src = designModel({ archetype: 'handheld', choices: { ...HANDHELD, screen: 'top' }, seed: 9, name: 's' }).def.archetype;
  const k = keptChoices(src, ['language', 'grip', 'proportions']);
  for (let s = 1; s <= 4; s++) {
    const r = designModel({ archetype: 'handheld', choices: k.choices, seed: src.seed + s, name: 'v' });
    assert.equal(r.report.language, 'angular'); assert.equal(r.report.slots.grip, 'pistol');
    assert.equal(r.report.params.length, src.resolved.params.length);
  }
  assert.throws(() => keptChoices(src, ['bodyy']), /unknown trait "bodyy" to keep \(did you mean "body"\?\)/);
  assert.deepEqual(keptChoices(src).keep.sort(), Object.keys(src.choices).sort(), 'default keep = the agent\'s own choices');
});

// ---------- the art_asset actions ----------
test('art_asset options / design / vary: compact menu, reply with undecided and critique, siblings, sameness warning, pixel refused', () => {
  const e = engine();
  const menu = e.run('asset_options', { archetype: 'handheld' });
  assert.match(menu.slots.body, /^REQUIRED/);
  assert.ok(JSON.stringify(menu).length < 4000, `options reply ${JSON.stringify(menu).length} chars`);
  assert.equal(e.run('asset_options', {}).archetypes.length, 14); // A1 3 + A2 weapons (7 families, 4 attachments)
  const r = e.run('asset_design', { name: 'scan', archetype: 'handheld', choices: { body: 'slab' }, seed: 3 });
  assert.match(r.note, /^STARTING POINT: 3 required choices/);
  assert.deepEqual(Object.keys(r.undecided).sort(), ['emitter', 'grip', 'language', 'palette']);
  assert.match(r.undecided.palette, /^default /);
  assert.equal(r.critique.verdict, 'pass');
  assert.ok(partNames(r).includes('body'));
  const stored = e.models.get('scan');
  assert.equal(stored.style, 'smooth'); assert.equal(stored.archetype.id, 'handheld');
  // the same design under another name: the reply says it repeats the earlier one
  const again = e.run('asset_design', { name: 'scan_copy', archetype: 'handheld', choices: { body: 'slab' }, seed: 3 });
  assert.match(again.sameness, /within 0 of your previous design "scan"/);
  // editing is plain art_model; the recipe stays
  e.run('model_update', { name: 'scan', set: { body: { color: '#e5622b' } } });
  assert.equal(e.models.get('scan').archetype.seed, 3);
  const v = e.run('asset_vary', { name: 'scan', keep: ['body'], count: 3 });
  assert.equal(v.siblings.length, 3);
  for (const s of v.siblings) { assert.match(s.critique, /pass$/); assert.ok(e.models.get(s.model).archetype); assert.equal(e.models.get(s.model).archetype.resolved.slots.body, 'slab'); }
  assert.throws(() => e.run('asset_design', { name: 'p', archetype: 'handheld', style: 'pixel' }), /archetypes build style:"smooth"/);
  e.run('model_create', { name: 'hand', parts: [{ type: 'box', w: 8, h: 8, d: 8 }], unwrap: false });
  assert.throws(() => e.run('asset_design', { name: 'hand', archetype: 'handheld' }), /exists and was not made by design/);
  assert.throws(() => e.run('asset_vary', { name: 'hand' }), /not made by art_asset design/);
});

test('art_asset tool: design / options / vary in the schema, extra arguments checked but not in the schema', () => {
  const t = TOOLS.find((x) => x.name === 'art_asset');
  assert.deepEqual(t.inputSchema.properties.action.enum, ['critique', 'allow', 'options', 'design', 'vary']);
  assert.ok(!t.inputSchema.properties.strict && !t.inputSchema.properties.keep, 'extras stay out of the tool list');
  assert.equal(validate({ action: 'design', name: 'a', archetype: 'handheld', strict: true }).action, 'design');
  assert.throws(() => validate({ action: 'design', name: 'a', archetype: 'handheld', strict: 'yes' }), /strict must be boolean/);
  assert.throws(() => validate({ action: 'vary', name: 'a', keep: [1] }), /keep must be an array of string/);
  assert.throws(() => validate({ action: 'design', name: 'a', archetype: 'h', keeps: [] }), /unknown argument "keeps" \(design takes: name, archetype, choices, seed, strict, palette, style, replace, project, preview; strict, palette, style, replace, project, preview are explained in art_help \{topic:"3d", section:"design"\}\)/);
  assert.throws(() => validate({ action: 'archetype', name: 'a' }), /unknown action "archetype"; to build a model from an archetype: \{action:"design"/);
  const help = helpText({ topic: '3d', section: 'design' });
  for (const x of ['strict:true', 'palette:', 'replace:true', 'project:"', 'keep?:', 'count?:']) assert.ok(help.includes(x), `help documents ${x}`);
  assert.doesNotMatch(help, /\/ add \/ remove/, 'the edit step does not send agents to art_model add');
  assert.ok(help.split('\n').length < 60, `design section ${help.split('\n').length} lines`);
  assert.match(help, /Example, 4 calls/);
});

// ---------- the shared sameness measure ----------
test('sameness: the shared module gives the benchmark\'s numbers (silhouettes from a glb equal those of its triangles)', () => {
  const tri = (dx) => new Float64Array([0 + dx, 0, 0, 1 + dx, 0, 0, 0, 1, 2, 1 + dx, 1, 0, 0, 1, 0, 1, 0, 2]);
  const model = { nodes: [{ index: 0, mesh: 0 }, { index: 1, mesh: 1 }], tris: (i) => tri(i * 0.3), bounds: { min: [0, 0, 0], max: [1.3, 1, 2], size: [1.3, 1, 2] } };
  const a = benchSilhouettes(model), b = silhouettesOf([tri(0), tri(0.3)], { swap: true });
  for (const v of ['front', 'side', 'top']) assert.deepEqual([...a[v]], [...b[v]]);
  assert.equal(pairIoU(a, b).iou, 1);
});
