// A2 weapon families: the weapon form tier (cut-ins, rails, barrels, eased profiles), manufacturer lines,
// sockets and moving parts on every family, attachments in their sockets, the design preview image, the
// options detail extra, the weapons help section, project lines, and testFamily on every weapon family.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { designModel } from '../src/archetype/design.js';
import { getArchetype } from '../src/archetype/index.js';
import { Forms } from '../src/archetype/forms.js';
import { easeProfile, cutOutline } from '../src/archetype/formsweapon.js';
import { LINES, checkLine, lineSpec } from '../src/archetype/lines.js';
import { modelDescriptor } from '../src/archetype/ops.js';
import { designDistance } from '../src/archetype/descriptor.js';
import { testFamily } from '../src/archetype/testkit.js';
import { PRESET_NAMES, normProjectStyle } from '../src/projectstyle.js';
import { ASSET_TOOL } from '../src/asset/index.js';
import { WEAPONS_SECTION } from '../src/archetype/help.js';
import { helpText } from '../src/docs.js';

const engine = () => new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'aa-weap-')) });
const errOf = (f) => { try { f(); } catch (e) { return e.message; } return ''; };
const FAMILIES = ['pistol', 'smg', 'rifle', 'shotgun', 'sniper', 'lmg', 'energy_rifle'];

// ---------- the form tier ----------
test('form kit: a cut-in is a real recess (a robust subtract with the dark role inside); rails, barrels, outlines', () => {
  const F = new Forms({ language: 'angular', cls: 'fp_weapon' });
  F.block('body', { w: 0.04, h: 0.04, d: 0.12, at: [0, 0, 0] });
  assert.equal(F.cutFace('body', { face: 'right', c: [0.02, 0.02, 0], size: [0.04, 0.012], depth: 0.004, shape: 'hex', name: 'cut_a' }), 'cut_a');
  const cut = F.parts.find((p) => p.name === 'cut_a');
  assert.equal(cut.boolean, 'subtract');
  assert.equal(cut.target, 'body');
  assert.equal(cut.boolean_method, 'robust');
  assert.equal(cut.color, F.paint('recess').color, 'the recess shows the dark role inside');
  // a cutter starts outside the face (a flare crossing it, never a ring on it)
  const e = engine();
  const { parts } = F;
  const r = e.run('model_create', { name: 'k', style: 'smooth', parts, unwrap: false });
  assert.ok(r.parts.find((p) => p.i === 0).boolean_result.after > r.parts.find((p) => p.i === 0).boolean_result.before, 'the cut changed the body');
  const c = e.run('asset_critique', { name: 'k', class: 'fp_weapon' });
  assert.ok(!c.issues.some((i) => i.id === 'open_mesh'), JSON.stringify(c.issues.map((i) => i.message)));
  // rails: one part with teeth, slots listed (where a mount can clamp)
  const rail = F.rail('rail_top', { face: 'top', at: [0, 0.04, -0.05], len: 0.1, w: 0.016, h: 0.005 });
  assert.ok(rail.slots.length >= 8 && rail.top > 0.04);
  assert.equal(F.parts.filter((p) => p.name === 'rail_top').length, 1, 'one rail is one part');
  // barrels: tip, radius along the barrel (rings sit on it), the collar end
  const b = F.barrel('barrel', { from: [0, 0.02, 0.06], len: 0.2, r: 0.008, style: 'stepped' });
  assert.ok(b.rAt(0.07) > b.rAt(0.25) && Math.abs(b.tip - 0.26) < 1e-9 && b.collar_end > 0.06);
  // outlines: a fixed point count per shape (cutter sections stay point for point)
  for (const sh of ['rect', 'slot', 'round', 'hex', 'tri', 'chevron']) assert.equal(cutOutline(sh, 0.01, 0.004).length, cutOutline(sh, 0.02, 0.01).length, sh);
});

test('easeProfile: every inner corner of a receiver profile turns at most 22 degrees per step', () => {
  const P = (z, y) => ({ p: [z, y], k: 'lang' });
  const poly = [P(0, 0), P(0.3, 0), P(0.3, -0.05), P(0.2, -0.05), P(0.15, -0.03), P(0, -0.03)];
  const out = easeProfile(poly, 0.008, 22);
  const turn = (a, b, c) => { const u = [b[0] - a[0], b[1] - a[1]], v = [c[0] - b[0], c[1] - b[1]]; return Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / (Math.hypot(...u) * Math.hypot(...v))))) * 180 / Math.PI; };
  for (let i = 0; i < out.length; i++) {
    const z = out[i].p[0];
    if (z === 0 || z === 0.3) continue; // the ends keep the language's end corner
    assert.ok(turn(out[(i + out.length - 1) % out.length].p, out[i].p, out[(i + 1) % out.length].p) <= 22.5, `corner ${i} at z ${z}`);
  }
});

// ---------- lines ----------
test('lines: built-in lines are original data, checked; a named line sets the language and its signature; did you mean', () => {
  assert.deepEqual(Object.keys(LINES), ['vanguard', 'meridian', 'forgeworks', 'halcyon']);
  for (const [n, v] of Object.entries(LINES)) assert.deepEqual(checkLine(n, v), []);
  assert.match(checkLine('mine', { language: 'angulr' }).join(';'), /did you mean "angular"/);
  assert.equal(lineSpec('forgeworks').language, 'industrial');
  const d = designModel({ archetype: 'rifle', choices: { line: 'forgeworks' }, seed: 3, name: 'r' });
  assert.equal(d.report.language, 'industrial');
  assert.match(errOf(() => designModel({ archetype: 'rifle', choices: { line: 'vangard' }, seed: 1, name: 'r' })), /unknown line "vangard".*did you mean "vanguard"/);
});

test('lines: two lines read apart at a glance (design distance), and seeds change the silhouette within a line', () => {
  const e = engine();
  const mk = (name, line, seed) => { e.run('asset_design', { name, archetype: 'rifle', choices: { line }, seed }); return modelDescriptor(e, name); };
  const a = mk('a', 'vanguard', 2), b = mk('b', 'halcyon', 2), a2 = mk('a2', 'vanguard', 5);
  assert.ok(designDistance(a, b).distance > 0.1, `vanguard vs halcyon ${designDistance(a, b).distance}`);
  assert.ok(designDistance(a, a2).distance > 0.05, `two vanguard seeds ${designDistance(a, a2).distance}`);
});

test('project lines: style.lines are validated (did you mean) and a design in the project can name one', () => {
  assert.match(errOf(() => normProjectStyle({ lines: { mine: { languag: 'industrial' } } })), /unknown key "languag" \(did you mean "language"\?\)/);
  assert.match(errOf(() => normProjectStyle({ lines: { vanguard: { language: 'angular' } } })), /built-in line/);
  const s = normProjectStyle({ preset: 'military_matte', lines: { ironhide: { language: 'industrial', cut: 'tri', rail: 'segment', accent: 'mag' } } });
  assert.equal(s.lines.ironhide.cut, 'tri');
  assert.equal(normProjectStyle('military_matte').lines, undefined, 'a preset stores no lines');
  const e = engine();
  e.run('project_create', { name: 'p', style: 'military_matte' });
  e.run('project_update', { name: 'p', style: { lines: { ironhide: { language: 'industrial', cut: 'tri', rail: 'segment', accent: 'mag' } } } });
  const r = e.run('asset_design', { name: 'w', archetype: 'smg', choices: { line: 'ironhide' }, seed: 1, project: 'p' });
  assert.match(r.language, /industrial/);
});

// ---------- sockets and moving parts ----------
test('every family: the documented sockets with a look and an up, moving parts with a pivot and a recorded travel', () => {
  for (const id of FAMILIES) {
    const ex = getArchetype(id).example;
    const d = designModel({ archetype: id, choices: { ...ex, sight: id === 'pistol' ? 'iron' : 'holo', underbarrel: undefined }, seed: 1, name: id });
    const S = d.def.sockets;
    for (const k of ['muzzle', 'sight', 'optic_rail', 'grip_r', 'grip_l', 'eject']) {
      assert.ok(S[k], `${id}: socket ${k}`);
      assert.equal(S[k].look.length, 3, `${id}.${k} look`);
      assert.ok(Math.abs(Math.hypot(...S[k].look) - 1) < 1e-3, `${id}.${k} look is a unit vector`);
    }
    assert.deepEqual(S.muzzle.look, [0, 0, 1], `${id}: the muzzle faces +z`);
    if (id !== 'pistol' && d.report.slots.stock !== 'none') assert.deepEqual(S.stock_shoulder.look, [0, 0, -1], `${id}: the butt faces -z`);
    const rig = d.def.archetype.rig;
    assert.ok(rig.moves.length >= 2, `${id}: moving parts`);
    for (const m of rig.moves) {
      assert.ok(d.def.parts.some((p) => p.name === m.part || (m.parts && new RegExp(`^${m.parts.replace('*', '.*')}$`).test(p.name))), `${id}: ${m.part} exists`);
      assert.ok(m.axis?.length === 3 && (m.travel > 0 || Math.abs(m.deg) > 0), `${id}: ${m.part} has an axis and a travel or angle`);
    }
    for (const n of ['trigger']) assert.ok(d.def.parts.find((p) => p.name === n).pivot, `${id}: ${n} is its own part with a pivot`);
  }
});

test('attachments: plug into their sockets, take the host language, and swap by slot', () => {
  const a = designModel({ archetype: 'rifle', choices: { language: 'rounded', sight: 'scope', muzzle: 'can', underbarrel: 'bipod', magazine: 'box', layout: 'conventional', feed: 'ballistic' }, seed: 2, name: 'r' });
  const b = designModel({ archetype: 'rifle', choices: { language: 'rounded', sight: 'reflex', muzzle: 'brake', underbarrel: 'grip', magazine: 'box', layout: 'conventional', feed: 'ballistic' }, seed: 2, name: 'r' });
  const names = (d) => d.def.parts.map((p) => p.name);
  assert.ok(names(a).includes('sight_tube') && names(b).includes('sight_hood'), 'the sight swapped');
  assert.ok(names(b).includes('underbarrel_grip') && !names(a).includes('underbarrel_grip'), 'the underbarrel swapped');
  assert.equal(a.def.archetype.resolved.subs.sight.id, 'weapon_sight');
  assert.equal(a.def.archetype.resolved.subs.sight.language ?? a.report.language, a.report.language);
  // the host (receiver, stock) is the same design: only the slot changed
  const host = (d) => JSON.stringify(d.def.parts.filter((p) => /^(upper|lower|stock|grip|barrel)$/.test(p.name)));
  assert.equal(host(a), host(b));
});

// ---------- tool surface ----------
test('design preview:true returns an image (a 3/4 and a first-person view); options detail is a checked extra', async () => {
  const e = engine();
  const call = (op, a) => e.run(op, a);
  const r = await ASSET_TOOL.run(call, { action: 'design', name: 'g', archetype: 'pistol', choices: { language: 'sleek' }, seed: 1, preview: true });
  assert.ok(r.image && r.image.length > 1000, 'an image');
  assert.equal(r.views.length, 2);
  assert.equal(r.preview_views, undefined);
  assert.ok(!('detail' in ASSET_TOOL.inputSchema.properties), 'detail is out of the schema');
  const o = await ASSET_TOOL.run(call, { action: 'options', archetype: 'rifle', detail: true });
  assert.ok(JSON.stringify(o).length > JSON.stringify(await ASSET_TOOL.run(call, { action: 'options', archetype: 'rifle' })).length);
  assert.throws(() => ASSET_TOOL.run(call, { action: 'options', detial: true }), /unknown argument "detial"/);
});

test('help: the weapons section is under 2,500 characters with a 4-call example from nothing to a rifle with an optic and a sibling', () => {
  assert.ok(WEAPONS_SECTION.length < 2500, `${WEAPONS_SECTION.length}`);
  assert.equal(helpText({ topic: '3d', section: 'weapons' }).trim().startsWith('WEAPONS FROM ARCHETYPES'), true);
  const calls = WEAPONS_SECTION.split('\n').filter((l) => /^ {2}art_(asset|model) \{/.test(l));
  assert.equal(calls.length, 4);
  // the example runs as written
  const e = engine();
  const parse = (l) => JSON.parse(l.replace(/^ {2}art_\w+ /, '').replace(/([{,]\s*)([a-z_]+):/g, '$1"$2":'));
  for (const l of calls) {
    const a = parse(l), tool = l.trim().split(' ')[0];
    if (tool === 'art_asset') { const { action, ...rest } = a; e.run(`asset_${action}`, rest); } else { const { action, ...rest } = a; e.run(`model_${action}`, { ...rest, renderer: undefined }); }
  }
  assert.ok(e.models.get('ar1') && e.models.get('ar1_v1'));
  assert.equal(e.models.get('ar1').archetype.resolved.slots.sight, 'scope');
});

// ---------- the style check's weapon-aware detail density (A2b) ----------
test('style noise, fp_weapon: read at the hand scale with working parts apart; a hand-made 1.2 m rifle with 40 random greebles still fails', () => {
  const e = engine();
  e.run('project_create', { name: 'p', style: 'clean_frontier' });
  const body = [
    { type: 'box', name: 'receiver', w: 0.05, h: 0.08, d: 0.36, at: [0, 0, 0.18] },
    { type: 'box', name: 'barrel', w: 0.022, h: 0.022, d: 0.56, at: [0, 0.03, 0.64] },
    { type: 'box', name: 'stock', w: 0.04, h: 0.1, d: 0.3, at: [0, -0.02, -0.15] },
    { type: 'box', name: 'trigger', w: 0.006, h: 0.02, d: 0.008, at: [0, -0.02, 0.12], pivot: [0, 0, 0.12] },
  ];
  // 40 greebles scattered over the receiver and barrel tops (a fixed pseudo-random walk: the same bytes every run)
  let s = 7;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const greebles = Array.from({ length: 40 }, (_, i) => ({ type: 'box', name: `g${i}`, w: 0.006 + 0.01 * rnd(), h: 0.004 + 0.006 * rnd(), d: 0.006 + 0.012 * rnd(), at: [(rnd() - 0.5) * 0.03, i % 2 ? 0.08 : 0.041, i % 2 ? 0.02 + 0.32 * rnd() : 0.4 + 0.5 * rnd()] }));
  const noise = (parts) => {
    e.run('model_create', { name: 'm', style: 'smooth', project: 'p', parts, unwrap: false, overwrite: true });
    return e.run('asset_critique', { name: 'm', class: 'fp_weapon' }).issues.find((i) => i.measure?.kind === 'noise');
  };
  assert.equal(noise(body), undefined, 'the plain rifle (one working trigger) is calm');
  const n = noise([...body, ...greebles]);
  assert.ok(n, 'forty greebles on a 1.2 m rifle are noise');
  assert.equal(n.measure.tier, 'small', 'a held weapon is read at the hand scale');
  assert.equal(n.measure.working, 1, 'the trigger (a pivot of its own) is counted apart');
  assert.ok(n.measure.details >= 40);
});

// ---------- critique and style by construction ----------
// (plain: every language passes the fp_weapon critique, built checks hold, languages change form; inside every
// G1 preset the design passes the critique with the style check too: zero findings. One language per family
// here, rotating so the seven families cover all four; the full 12 seeds x 4 languages x (plain + 4 presets)
// sweep is test/weapons-sweep.test.js, run with AA_SLOW=1, and its numbers are in docs/plans/evidence/A2.)
const LANGS = ['angular', 'rounded', 'industrial', 'sleek'];
for (const [k, id] of FAMILIES.entries()) {
  test(`testFamily ${id}: every language passes the fp_weapon critique; inside every preset too (style check included)`, () => {
    const r = testFamily(engine(), id, { seeds: 1 });
    assert.deepEqual(r.failures, []);
    assert.equal(r.designs, 4);
    assert.ok(r.languageDistance.min > (id === 'pistol' ? 0.014 : 0.035),`${id}: the four lines read apart in shape (min ${r.languageDistance.min})`);
    const s = testFamily(engine(), id, { seeds: [2, 2], presets: PRESET_NAMES, languages: [LANGS[k % 4]] });
    assert.deepEqual(s.failures, []);
  });
}
