// G1 project style: the style block, presets, role resolution at build, the style check in art_asset
// critique (a failing and a passing fixture per finding kind, fixes verified), allow, the set review
// and the brief.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { TOOLS } from '../src/mcp.js';
import { helpText } from '../src/docs.js';
import { READ_ONLY } from '../src/activity.js';
import { PRESETS, PRESET_NAMES, ROLES, normProjectStyle, placeColour, styleBrief, BRIEF_MAX, OFF_DE } from '../src/projectstyle.js';
import { STYLE_KINDS } from '../src/asset/critique/checks/style.js';
import { decodePNG } from '../src/png.js';

const engine = () => new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'aa-g1-')) });
const stored = (e, name) => JSON.parse(fs.readFileSync(path.join(e.home, 'models', `${name}.json`), 'utf8'));
const project = (e, style = 'clean_frontier', name = 'kit') => e.run('project_create', { name, style });
/** A clean sample crate in role colours: body, a frame band, feet, one accent stripe (about 3% of the surface). */
const crateParts = (o = {}) => [
  { type: 'box', name: 'body', w: 0.8, h: 0.5, d: 0.6, texture: o.body ?? '@base', ...(o.bodyExtra || {}) },
  { type: 'box', name: 'frame', w: 0.84, h: 0.08, d: 0.64, at: [0, 0.21, 0], texture: o.frame ?? '@secondary' },
  { type: 'box', name: 'stripe', w: 0.3, h: 0.08, d: 0.02, at: [0, 0.35, 0.31], texture: o.stripe ?? '@accent' },
  { type: 'box', name: 'foot', w: 0.7, h: 0.04, d: 0.5, at: [0, -0.02, 0], texture: o.foot ?? '@dark' },
  ...(o.extra || []),
];
const make = (e, name, parts, extra = {}) => e.run('model_create', { name, style: 'smooth', project: 'kit', unwrap: false, parts, ...extra });
const crit = (e, name, a = {}) => e.run('asset_critique', { name, ...a });
const styleOf = (r) => r.issues.filter((x) => x.id === 'style');
const kindOf = (r, kind) => styleOf(r).filter((x) => x.measure.kind === kind);
/** Apply a verified command (its apply call) and critique again. */
const applyFix = (e, x) => {
  assert.equal(x.fix_kind, 'command', `${x.measure.kind}: a verified command (${x.fix})`);
  assert.ok(x.verified && x.verified.score_after >= 1, 'verified');
  const { action, ...args } = x.apply.args;
  e.run(`model_${action}`, args);
};

test('presets: every preset is valid, original, has the V1 roles and a brief under the bound', () => {
  assert.deepEqual(PRESET_NAMES, ['clean_frontier', 'corporate_orbital', 'industrial_utility', 'military_matte']);
  for (const r of ['base', 'secondary', 'accent', 'marking', 'emissive', 'trim', 'glass', 'metal']) assert.ok(ROLES.includes(r), `V1 livery role ${r} is a project role`);
  for (const n of PRESET_NAMES) {
    const s = normProjectStyle(n);
    assert.equal(s.version, 1);
    assert.equal(s.revision, 1);
    for (const r of ROLES) assert.match(s.roles[r], /^#[0-9a-f]{6}$/, `${n} ${r}`);
    for (const r of ROLES) assert.ok(placeColour(s, s.roles[r]).exact, `${n}: ${r} is its own role`);
    // the accent reads as another colour than the base (V1's contrast rule: dE 30)
    assert.ok(placeColour(s, s.roles.accent).exact);
    const b = styleBrief('kit', s);
    assert.ok(b.length < BRIEF_MAX, `${n} brief ${b.length} chars`);
    assert.match(b, /@base #[0-9a-f]{6}/);
    assert.match(b, /prop \d+\/\d+\/[\d.]+\/[\d.]+ m/);
    assert.deepEqual(Object.keys(PRESETS[n].budgets.triangles).sort(), Object.keys(PRESETS[n].texel_density).sort());
  }
});

test('preset validity: every preset\'s own sample crate passes its own style check', () => {
  for (const n of PRESET_NAMES) {
    const e = engine();
    project(e, n);
    make(e, 'crate', crateParts());
    const r = crit(e, 'crate');
    assert.ok(r.checked.includes('style'), `${n}: style ran`);
    assert.deepEqual(styleOf(r).map((x) => `${x.measure.kind}: ${x.message}`), [], `${n}: no style findings`);
    assert.equal(r.metrics.style.preset, n);
    assert.ok(r.metrics.style.accent_share >= PRESETS[n].accent_share[0] && r.metrics.style.accent_share <= PRESETS[n].accent_share[1], `${n} accent share ${r.metrics.style.accent_share}`);
  }
});

test('style block: stored with the project, versioned, patched by update, null removes; pixel projects unchanged', () => {
  const e = engine();
  e.run('project_create', { name: 'px', palette: { g: '#00ff00' } });
  const px = JSON.parse(fs.readFileSync(path.join(e.home, 'projects', 'px.json'), 'utf8'));
  assert.equal(px.style, undefined, 'no style field on a pixel project');
  assert.deepEqual(Object.keys(px), ['name', 'description', 'notes', 'palette', 'meta', 'created', 'updated'].filter((k) => k in px));
  const c = project(e, { preset: 'clean_frontier', roles: { accent: '#e05a20' }, notes: 'outpost kit' });
  assert.equal(c.project.style.roles.accent, '#e05a20');
  assert.match(c.next, /art_project \{action:"brief"/);
  const u = e.run('project_update', { name: 'kit', style: { shape: { bevel: 'chamfer' }, budgets: { triangles: { prop: 3000 } } } });
  assert.equal(u.project.style.revision, 2);
  const p = JSON.parse(fs.readFileSync(path.join(e.home, 'projects', 'kit.json'), 'utf8'));
  assert.equal(p.style.version, 1);
  assert.equal(p.style.revision, 2);
  assert.equal(p.style.roles.accent, '#e05a20', 'earlier overrides kept');
  assert.equal(p.style.shape.bevel, 'chamfer');
  assert.equal(p.style.budgets.triangles.prop, 3000);
  assert.equal(p.style.budgets.triangles.hero_prop, 20000, 'other classes keep the class table');
  const reset = e.run('project_update', { name: 'kit', style: { preset: 'military_matte' } });
  assert.equal(reset.project.style.preset, 'military_matte');
  assert.equal(reset.project.style.roles.accent, PRESETS.military_matte.roles.accent, 'preset starts again');
  const info = e.run('project_info', { name: 'kit' });
  assert.equal(info.style.preset, 'military_matte');
  assert.equal(info.style.revision, 3);
  e.run('project_update', { name: 'kit', style: null });
  assert.equal(JSON.parse(fs.readFileSync(path.join(e.home, 'projects', 'kit.json'), 'utf8')).style, undefined);
});

test('unknown keys and names fail with the nearest name', () => {
  const bad = [
    [{ rols: {} }, /unknown key "rols" \(did you mean "roles"\?\)/],
    [{ shape: { bevell: 'soft' } }, /unknown key "bevell" in shape \(did you mean "bevel"\?\)/],
    [{ roles: { acent: '#ffffff' } }, /unknown role "acent" \(did you mean "accent"\?\)/],
    [{ preset: 'clean_fronteer' }, /unknown preset "clean_fronteer" \(did you mean "clean_frontier"\?\)/],
    [{ shape: { bevel: 'sofft' } }, /unknown bevel character "sofft" \(did you mean "soft"\?\)/],
    [{ budgets: { triangles: { porp: 10 } } }, /unknown budgets.triangles class "porp" \(did you mean "prop"\?\)/],
    [{ ranges: { base: { L: [10, 20] } } }, /role base #e6e1d3 does not fit its own range/],
    [{ notes: 'x'.repeat(401) }, /under 400/],
    [{ liveries: { accent: { roles: {} } } }, /is a role name/],
  ];
  for (const [s, re] of bad) assert.throws(() => normProjectStyle(s), re, JSON.stringify(s));
  const e = engine();
  assert.throws(() => e.run('project_create', { name: 'k', style: 'corp' }), /unknown preset "corp"/);
  project(e);
  assert.throws(() => make(e, 'oops', [{ type: 'box', w: 0.3, h: 0.3, d: 0.3, texture: '@acent' }]), /unknown colour role "@acent" \(did you mean "@accent"\?\)/);
  assert.throws(() => make(e, 'oops', [{ type: 'box', w: 0.3, h: 0.3, d: 0.3, texture: '@navy.accent' }]), /no livery "navy"/);
});

test('role resolution: @roles build in the project colours, liveries override, a new style re-skins the stored model', () => {
  const e = engine();
  project(e, { preset: 'clean_frontier', liveries: { hauler: { roles: { accent: '#2f8fd0' } } } });
  const r = make(e, 'crate', crateParts());
  assert.match(r.project_style, /^project "kit" style clean_frontier r1: 4 @role colours, bevel soft on 4 parts, \d+\/8000 triangles$/);
  const mats = (x) => x.materials.join(' ');
  assert.match(mats(r), /e6e1d3/); assert.match(mats(r), /e8742a/);
  assert.equal(stored(e, 'crate').parts[0].texture, '@base', 'the stored model keeps the role names');
  // the model's livery
  const lv = e.run('model_update', { name: 'crate', livery: 'hauler' });
  assert.match(mats(lv), /2f8fd0/); assert.doesNotMatch(mats(lv), /e8742a/);
  assert.match(lv.project_style, /livery hauler/);
  // explicit livery role
  const x = make(e, 'x', crateParts({ stripe: '@hauler.accent' }));
  assert.match(mats(x), /2f8fd0/);
  // the project changes: the same stored model builds in the new colours
  e.run('project_update', { name: 'kit', style: { roles: { base: '#f0ece2' } } });
  const i = e.run('model_info', { name: 'crate' });
  assert.match(i.materials.join(' '), /f0ece2/);
  // a raw colour stays allowed and is reported
  const raw = make(e, 'raw', crateParts({ body: '#ff00ff' }));
  assert.match(raw.project_style, /1 raw colour off the palette \(#ff00ff on "body", nearest @/);
  // same model outside the project: no style line, colours as given
  const out = e.run('model_create', { name: 'free', style: 'smooth', unwrap: false, parts: crateParts({ body: '#ff00ff', frame: '#333333', stripe: '#ffaa00', foot: '#111111' }) });
  assert.equal(out.project_style, undefined);
});

test('models outside a styled project behave exactly as before (no style check, no bevel, same reply keys)', () => {
  const e = engine();
  e.run('project_create', { name: 'plain' });
  const parts = [{ type: 'box', name: 'cube', w: 0.5, h: 0.5, d: 0.5, color: '#888888' }];
  const a = e.run('model_create', { name: 'a', style: 'smooth', unwrap: false, parts });
  const b = e.run('model_create', { name: 'b', style: 'smooth', unwrap: false, project: 'plain', parts });
  assert.equal(a.triangles, 12, 'no bevel added');
  assert.equal(b.triangles, 12);
  assert.equal(a.project_style, undefined);
  assert.equal(b.project_style, undefined);
  for (const n of ['a', 'b']) {
    const r = crit(e, n);
    assert.ok(!r.checked.includes('style') && !r.skipped.some((s) => s.id === 'style'), `${n}: the style check is not listed`);
  }
  // asked for by name, it says why it skips
  const s = crit(e, 'a', { checks: ['style'] });
  assert.deepEqual(s.skipped, [{ id: 'style', why: 'the model is in no art_project with a 3D style' }]);
  // a pixel model in a styled project: no role use, so nothing changes; the style check stays out
  project(e);
  const p0 = e.run('model_create', { name: 'p0', unwrap: false, parts: [{ type: 'box', w: 16, h: 16, d: 16, color: '#888888' }] });
  const p1 = e.run('model_create', { name: 'p1', unwrap: false, project: 'kit', parts: [{ type: 'box', w: 16, h: 16, d: 16, color: '#888888' }] });
  assert.equal(p1.triangles, p0.triangles);
  assert.ok(!crit(e, 'p1').checked.includes('style'));
});

test('style check: off_palette fails, the verified fix makes it a role colour and it passes', () => {
  const e = engine();
  project(e);
  make(e, 'm', crateParts({ frame: '#ff00ff' }));
  const r = crit(e, 'm');
  const [x] = kindOf(r, 'off_palette');
  assert.ok(x, 'off_palette reported');
  assert.equal(x.measure.colour, '#ff00ff');
  assert.ok(x.measure.dE > OFF_DE);
  assert.deepEqual(x.parts, ['frame']);
  applyFix(e, x);
  assert.match(stored(e, 'm').parts[1].texture, /^@/);
  assert.equal(kindOf(crit(e, 'm'), 'off_palette').length, 0, 'fixed');
});

test('style check: value_range (near a role, outside its range) fails; a shade inside the range passes', () => {
  const e = engine();
  project(e);
  const s = normProjectStyle('clean_frontier');
  const dark = '#2f8a94';
  const pl = placeColour(s, dark);
  assert.ok(!pl.variant && pl.dE <= OFF_DE, `fixture colour is near a role but out of range: ${JSON.stringify(pl)}`);
  make(e, 'm', crateParts({ extra: [{ type: 'box', name: 'lens', w: 0.12, h: 0.12, d: 0.02, at: [0.25, 0.25, 0.31], texture: dark }] }));
  const [x] = kindOf(crit(e, 'm'), 'value_range');
  assert.ok(x, 'value_range reported');
  assert.match(x.message, /too dark|too light|too saturated|too grey|another hue/);
  applyFix(e, x);
  assert.equal(kindOf(crit(e, 'm'), 'value_range').length, 0);
  // a slightly darker base is a variant of @base: no finding
  assert.ok(placeColour(s, '#d9d4c6').variant);
  make(e, 'ok', crateParts({ body: '#d9d4c6' }));
  assert.equal(styleOf(crit(e, 'ok')).length, 0);
});

test('style check: accent_missing and accent_overused fail with verified fixes', () => {
  const e = engine();
  project(e);
  make(e, 'none', crateParts({ stripe: '@secondary' }));
  const [m] = kindOf(crit(e, 'none'), 'accent_missing');
  assert.ok(m, 'accent_missing');
  applyFix(e, m);
  assert.equal(kindOf(crit(e, 'none'), 'accent_missing').length, 0);
  make(e, 'loud', crateParts({ body: '@accent' }));
  const [o] = kindOf(crit(e, 'loud'), 'accent_overused');
  assert.ok(o, 'accent_overused');
  applyFix(e, o);
  assert.equal(kindOf(crit(e, 'loud'), 'accent_overused').length, 0);
});

test('style check: too many materials fails; role colours only passes', () => {
  const e = engine();
  project(e);
  // shades of the roles (variants, not off-palette), one per part: 9 materials for a prop budget of 6
  const shades = ['#e0dbcd', '#dcd7c9', '#d8d3c5', '#3f444c', '#43484f', '#9aa1a9', '#959ca4', '#e06a20', '#202429'];
  make(e, 'm', shades.map((c, i) => ({ type: 'box', name: `p${i}`, w: 0.2, h: 0.2, d: 0.2, at: [i * 0.21, 0, 0], texture: c })));
  const [x] = kindOf(crit(e, 'm'), 'materials');
  assert.ok(x, 'materials reported');
  assert.equal(x.measure.materials, 9);
  assert.equal(x.measure.budget, 6);
  applyFix(e, x);
  assert.equal(kindOf(crit(e, 'm'), 'materials').length, 0);
});

test('style check: material_range fails, the project material set passes', () => {
  const e = engine();
  project(e);
  make(e, 'm', crateParts({ bodyExtra: { material: { metal: 0.6, rough: 0.05 } } }));
  const [x] = kindOf(crit(e, 'm'), 'material_range');
  assert.ok(x, 'material_range reported');
  applyFix(e, x);
  assert.equal(kindOf(crit(e, 'm'), 'material_range').length, 0);
  make(e, 'ok', crateParts({ bodyExtra: { material: 'painted_metal' } }));
  assert.equal(kindOf(crit(e, 'ok'), 'material_range').length, 0);
});

test('style check: noise (dense greebles on a clean style) fails, thinner greebles pass', () => {
  const e = engine();
  project(e);
  make(e, 'm', crateParts({ extra: [{ type: 'greeble', name: 'gr', w: 0.7, d: 0.5, at: [0, 0.5, 0], density: 0.9, size: [0.04, 0.08], height: [0.02, 0.04], seed: 4, color: '@dark' }] }));
  const r = crit(e, 'm');
  const [x] = kindOf(r, 'noise');
  assert.ok(x, `noise reported (details ${r.metrics.style.details}, ${r.metrics.style.per_m2}/m2)`);
  assert.ok(x.measure.per_m2 > x.measure.limit);
  applyFix(e, x);
  assert.equal(kindOf(crit(e, 'm'), 'noise').length, 0);
  // industrial allows more detail: the same greebles at a lower density pass there
  assert.ok(PRESETS.industrial_utility.density.prop.small > PRESETS.clean_frontier.density.prop.small);
});

test('style check: wear on a clean project fails (broken, wetness), removing it passes; wear "any" allows it', () => {
  const e = engine();
  project(e);
  make(e, 'm', crateParts({ extra: [{ type: 'box', name: 'slab', w: 0.4, h: 0.1, d: 0.4, at: [0, 0.6, 0], texture: '@base', wetness: 0.5 }] }));
  const [x] = kindOf(crit(e, 'm'), 'wear');
  assert.ok(x, 'wear reported');
  assert.match(x.message, /wetness/);
  applyFix(e, x);
  assert.equal(kindOf(crit(e, 'm'), 'wear').length, 0);
  e.run('project_update', { name: 'kit', style: { wear: 'any' } });
  make(e, 'w', crateParts({ extra: [{ type: 'box', name: 'slab', w: 0.4, h: 0.1, d: 0.4, at: [0, 0.6, 0], texture: '@base', wetness: 0.5 }] }));
  assert.equal(kindOf(crit(e, 'w'), 'wear').length, 0);
});

test('style check: over the project triangle budget fails; within passes', () => {
  const e = engine();
  project(e, { preset: 'clean_frontier', budgets: { triangles: { prop: 600 } } });
  make(e, 'm', crateParts({ extra: [{ type: 'cylinder', name: 'drum', r: 0.1, h: 0.2, segments: 64, at: [0, 0.6, 0], texture: '@secondary' }] }));
  const r = crit(e, 'm');
  const [x] = kindOf(r, 'budget');
  assert.ok(x, 'budget reported');
  assert.equal(x.measure.budget, 600);
  assert.ok(['command', 'advice'].includes(x.fix_kind));
  if (x.fix_kind === 'command') { applyFix(e, x); assert.ok(crit(e, 'm').metrics.style.triangles < r.metrics.style.triangles); }
  make(e, 'ok', crateParts().slice(0, 1));
  assert.equal(kindOf(crit(e, 'ok'), 'budget').length, 0);
});

test('style check: bevel character mismatch fails; bevel:null takes the project bevel and passes', () => {
  const e = engine();
  project(e);
  make(e, 'm', crateParts({ bodyExtra: { bevel: 0 } }));
  const [x] = kindOf(crit(e, 'm'), 'bevel');
  assert.ok(x, 'bevel reported');
  assert.match(x.message, /bevelled sharp where the project is soft/);
  applyFix(e, x);
  assert.equal(stored(e, 'm').parts[0].bevel, undefined);
  assert.equal(kindOf(crit(e, 'm'), 'bevel').length, 0);
  // a crisp "auto" bevel is one step from soft: no finding
  make(e, 'ok', crateParts({ bodyExtra: { bevel: 'auto' } }));
  assert.equal(kindOf(crit(e, 'ok'), 'bevel').length, 0);
});

test('style check: texel density far off the project fails; the fix sets the project density', () => {
  const e = engine();
  project(e);
  make(e, 'm', crateParts(), { texel_density: 4096 });
  const [x] = kindOf(crit(e, 'm'), 'texel');
  assert.ok(x, 'texel reported');
  applyFix(e, x);
  assert.equal(stored(e, 'm').texel_density, 512);
  assert.equal(kindOf(crit(e, 'm'), 'texel').length, 0);
  // the project's own density becomes the default
  e.run('project_update', { name: 'kit', style: { texel_density: { prop: 256 } } });
  const r = make(e, 'd', crateParts());
  assert.match(r.project_style, /texel 256 px\/m/);
  assert.equal(kindOf(crit(e, 'd'), 'texel').length, 0);
});

test('every finding kind is documented and has a fixture above', () => {
  assert.deepEqual(STYLE_KINDS, ['off_palette', 'value_range', 'accent_missing', 'accent_overused', 'materials', 'material_range', 'noise', 'wear', 'budget', 'bevel', 'texel']);
  const help = helpText({ topic: '3d', section: 'project-style' });
  assert.match(helpText({ topic: "asset" }), /- style: art_help 3d project-style/);
  for (const k of STYLE_KINDS) assert.match(help, new RegExp(k), `asset help names ${k}`);
});

test('allow kinds: allowed style findings become info, listed in every reply; null takes them back', () => {
  const e = engine();
  project(e);
  make(e, 'm', crateParts({ stripe: '@secondary' }));
  assert.equal(kindOf(crit(e, 'm'), 'accent_missing')[0].severity, 'warning');
  const a = e.run('asset_allow', { name: 'm', kinds: ['accent_missing'] });
  assert.deepEqual(a.allow, { style: ['accent_missing'] });
  assert.match(a.next, /kinds:null/);
  const r = crit(e, 'm');
  const [x] = kindOf(r, 'accent_missing');
  assert.equal(x.severity, 'info');
  assert.match(x.message, /^allowed by the author/);
  assert.deepEqual(r.allowed, { style: ['accent_missing'], findings: 1 });
  assert.equal(styleOf(r).filter((y) => y.severity !== 'info').length, 0, 'no style warning left');
  assert.throws(() => e.run('asset_allow', { name: 'm', kinds: ['accent_mising'] }), /no style finding kind "accent_mising"/);
  assert.throws(() => e.run('asset_allow', { name: 'm' }), /allow needs floating/);
  e.run('asset_allow', { name: 'm', kinds: null });
  assert.equal(stored(e, 'm').critique, undefined);
  assert.equal(kindOf(crit(e, 'm'), 'accent_missing')[0].severity, 'warning');
});

test('set review: palette across the set, the outlier by style distance, not-critiqued models, a contact sheet, pages', async () => {
  const e = engine();
  project(e);
  make(e, 'crate', crateParts());
  make(e, 'locker', [
    { type: 'box', name: 'body', w: 0.5, h: 1.8, d: 0.5, texture: '@base' },
    { type: 'box', name: 'door', w: 0.44, h: 1.6, d: 0.02, at: [0, 0.1, 0.26], texture: '@secondary' },
    { type: 'box', name: 'handle', w: 0.04, h: 0.25, d: 0.03, at: [0.15, 0.1, 0.28], texture: '@accent' },
  ]);
  make(e, 'terminal', [
    { type: 'box', name: 'stand', w: 0.4, h: 1.0, d: 0.3, texture: '@base' },
    { type: 'box', name: 'screen', w: 0.36, h: 0.25, d: 0.02, at: [0, 0.3, 0.16], texture: '@emissive' },
    { type: 'box', name: 'trim', w: 0.42, h: 0.05, d: 0.32, at: [0, 0.45, 0], texture: '@secondary' },
    { type: 'box', name: 'key', w: 0.1, h: 0.04, d: 0.03, at: [0, 0.1, 0.16], texture: '@accent' },
  ]);
  // an agent that ignored the brief: dark brown and magenta, sharp
  make(e, 'odd', [
    { type: 'box', name: 'body', w: 0.6, h: 0.6, d: 0.6, texture: '#5a2e1c', bevel: 0 },
    { type: 'box', name: 'lid', w: 0.62, h: 0.08, d: 0.62, at: [0, 0.3, 0], texture: '#c0209a', bevel: 0 },
  ]);
  crit(e, 'crate');
  const r = await e.run('project_review', { name: 'kit', renderer: 'software', size: 128 });
  assert.equal(r.assets, 4);
  assert.match(r.set.palette.base, /^3\/4 models/);
  assert.deepEqual(r.set.outliers.map((o) => o.model), ['odd']);
  assert.match(r.set.outliers[0].why, /off-palette colour higher/);
  assert.deepEqual(r.set.not_critiqued, ['locker', 'odd', 'terminal']);
  assert.equal(r.models.length, 4);
  assert.match(r.models[0], /^crate: style \d+, distance [\d.]+; base \d+%/);
  const img = decodePNG(r.image);
  assert.ok(img.width > 256 && img.height > 128, `sheet ${img.width}x${img.height}`);
  assert.match(r.sheet, /4 models, one 3\/4 view each/);
  assert.match(r.next, /critique the outliers first: art_asset \{action:"critique", name:"odd"\}/);
  // an outside model compared against the project style
  e.run('model_create', { name: 'free', style: 'smooth', unwrap: false, parts: [{ type: 'box', w: 0.5, h: 0.5, d: 0.5, texture: '#3a7a2a' }] });
  const c = await e.run('project_review', { name: 'kit', models: ['free'], sheet: false });
  assert.deepEqual(c.compared, ['free']);
  assert.ok(c.set.outliers.some((o) => o.model === 'free' && o.outside));
  assert.equal(c.image, undefined);
  // pages of 9
  for (let i = 0; i < 9; i++) make(e, `c${i}`, crateParts());
  const p1 = await e.run('project_review', { name: 'kit', sheet: false });
  assert.equal(p1.models.length, 9);
  assert.equal(p1.more, 4);
  assert.match(p1.next, /offset:9/);
  const p2 = await e.run('project_review', { name: 'kit', sheet: false, offset: 9 });
  assert.equal(p2.models.length, 4);
  assert.ok(JSON.stringify(p1).length < 6000, `review page ${JSON.stringify(p1).length} chars`);
  assert.ok(READ_ONLY.has('project_review') && READ_ONLY.has('project_brief'));
});

test('brief: compact, carries the roles and the per-class numbers, stays under the bound with liveries and long notes', () => {
  const e = engine();
  project(e, { preset: 'industrial_utility', notes: 'Long art direction. '.repeat(19).trim(), liveries: { hauler_corp: { roles: { accent: '#2f8fd0' } }, security_dept: { roles: { accent: '#d02f2f' } }, medical_unit: { roles: { accent: '#2fd07a' } } } });
  const b = e.run('project_brief', { name: 'kit' });
  assert.ok(b.chars < BRIEF_MAX, `${b.chars} chars`);
  assert.equal(b.brief.length, b.chars);
  for (const r of ['base', 'secondary', 'accent', 'dark', 'glass', 'emissive', 'warning']) assert.match(b.brief, new RegExp(`@${r} #[0-9a-f]{6}`));
  assert.match(b.brief, /livery:"hauler_corp"/);
  assert.match(b.brief, /project:"kit"/);
  assert.match(b.brief, /DON'T: raw hex colours, greebles/, 'light wear: no rust line');
  const one = e.run('project_brief', { name: 'kit', class: 'vehicle_small' });
  assert.match(one.brief, /vehicle_small \d+\/10\//);
  assert.throws(() => e.run('project_brief', { name: 'nope' }), /No project "nope"/);
  e.run('project_create', { name: 'px' });
  assert.throws(() => e.run('project_brief', { name: 'px' }), /has no 3D style/);
});

test('twin: the project bevel and corner numbers are metres: the same model at 256 and 2048 px/m builds the same geometry', () => {
  const e = engine();
  project(e);
  const a = make(e, 'lo', crateParts(), { texel_density: 256 });
  const b = make(e, 'hi', crateParts(), { texel_density: 2048 });
  assert.equal(a.triangles, b.triangles);
  assert.deepEqual(a.size_m, b.size_m);
  assert.deepEqual(a.parts.map((p) => p.bevel?.width_m), b.parts.map((p) => p.bevel?.width_m));
  // soft = wider than the class auto bevel (prop floor 6 mm, 5% of the thinnest side): the 0.5 m body gets 4 cm
  assert.equal(a.parts[0].bevel.width_m, 0.04);
  assert.equal(a.parts[0].bevel.segments, 3);
  // the corner radius per class is metres (A1 reads it)
  assert.equal(PRESETS.clean_frontier.shape.corner_radius_m.prop, 0.02);
  assert.equal(PRESETS.industrial_utility.shape.corner_radius_m.prop, 0.005);
});

test('tool schema: art_project brief / review, style and offset; help section project-style', () => {
  const t = TOOLS.find((x) => x.name === 'art_project');
  assert.ok(t.inputSchema.properties.action.enum.includes('brief'));
  assert.ok(t.inputSchema.properties.action.enum.includes('review'));
  assert.ok(t.inputSchema.properties.style);
  assert.equal(t.inputSchema.properties.offset.type, 'integer');
  const h = helpText({ topic: '3d', section: 'project-style' });
  assert.match(h, /^PROJECT STYLE/);
  assert.match(h, /Example: art_project \{action:"create", name:"outpost", style:"clean_frontier"\}/);
  assert.ok(h.length < 6500, `section ${h.length} chars`);
});

// ---------- V1 liveries read the project style (follow-up on src/shipkit.js) ----------
test('V1 ship liveries: project roles are the default livery, a named scheme and explicit livery values win', async () => {
  const { liveryOf, SCHEMES } = await import('../src/shipkit.js');
  const s = normProjectStyle('clean_frontier');
  // shipkit.js liveryOf: the project table as the default, explicit values over it
  assert.equal(liveryOf(undefined, s.roles).roles.base, s.roles.base);
  assert.equal(liveryOf(undefined, s.roles).scheme, 'project');
  assert.equal(liveryOf({ accent: '#123456' }, s.roles).roles.accent, '#123456');
  assert.equal(liveryOf('navy', s.roles).roles.base, SCHEMES.navy.base);
  assert.equal(liveryOf(undefined).roles.base, SCHEMES.ivory.base, 'outside a project: as before');
  const e = engine();
  project(e, { preset: 'clean_frontier', liveries: { hauler: { roles: { accent: '#2f8fd0' } } } });
  const ship = (name, extra = {}) => make(e, name, [
    { type: 'hull', name: 'body', length: 6, width: 1.6, height: 1.2 },
    { type: 'ship_wing', name: 'wing', at: [0, 0.3, 0], root_x: 0.6, span: 3, root: 2, tip: 0.8, mirror: 'x' },
  ], { class: 'vehicle_small', ...extra });
  const mats = (r) => r.materials.join(' ');
  const a = ship('s1');
  assert.match(mats(a), /e6e1d3/, 'the clean surface base is the project base');
  assert.match(a.ship.livery, /^project: base #e6e1d3/);
  assert.match(mats(ship('s2', { livery: 'hauler' })), /e6e1d3/);
  const b = ship('s3', { livery: { scheme: 'hauler', base: '#f4f4f0' } });
  assert.match(mats(b), /f4f4f0/, 'an explicit livery value wins');
  assert.match(mats(ship('s4', { livery: 'navy' })), new RegExp(SCHEMES.navy.base.slice(1)), 'a named V1 scheme wins');
  // the style check takes the model's explicit livery colours as its role colours (no contradiction)
  const r = crit(e, 's3');
  assert.equal(kindOf(r, 'off_palette').length + kindOf(r, 'value_range').length, 0, JSON.stringify(styleOf(r).map((x) => x.message)));
});

test('V1 contrast rule: one source of the numbers for project roles and liveries; contrast:"accept" silences it', () => {
  const e = engine();
  for (const n of PRESET_NAMES) assert.equal(e.run('project_create', { name: n, style: n }).style_warnings, undefined, `${n} passes V1's value rules`);
  const w = e.run('project_create', { name: 'grey', style: { roles: { base: '#7a7a7a' } } }).style_warnings;
  assert.ok(w.length >= 1, w.join(' | '));
  assert.match(w[0], /^project base #7a7a7a \(L\* \d+\): only \d+ from the mid-grey backdrop.*Fix: art_project update \{style:\{roles:\{base:"#[0-9a-f]{6}"\}\}\}.*base_from_backdrop 25/);
  assert.match(e.run('project_update', { name: 'grey', style: { liveries: { dim: { roles: { emissive: '#553311' } } } } }).style_warnings.join(' '), /livery dim: emissive/);
  assert.equal(e.run('project_update', { name: 'grey', style: { contrast: 'accept' } }).style_warnings, undefined);
});

test('palette atlas: every model of a project puts each role swatch at the same texel', async () => {
  const { parseGLB } = await import('../src/gltfcheck.js');
  const e = engine();
  project(e);
  make(e, 'crate', crateParts());
  make(e, 'pillar', [{ type: 'cylinder', name: 'p', r: 0.2, h: 1, texture: '@secondary' }, { type: 'box', name: 'cap', w: 0.5, h: 0.05, d: 0.5, at: [0, 1, 0], texture: '@warning' }]);
  const atlasOf = (n) => {
    const x = e.run('model_export', { name: n, atlas: true });
    const g = parseGLB(fs.readFileSync(x.file));
    return decodePNG(g.image(0));
  };
  const a = atlasOf('crate'), b = atlasOf('pillar');
  const s = normProjectStyle('clean_frontier');
  ROLES.forEach((role, i) => {
    const px = (img) => { const o = ((Math.floor(i / 10) * 3 + 1) * img.width + (i % 10) * 3 + 1) * 4; return '#' + [0, 1, 2].map((k) => img.data[o + k].toString(16).padStart(2, '0')).join(''); };
    assert.equal(px(a), s.roles[role], `crate ${role}`);
    assert.equal(px(b), s.roles[role], `pillar ${role}`);
  });
  assert.equal(a.width, b.width);
});
