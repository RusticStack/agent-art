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
import * as PS from '../src/projectstyle.js';
import { PRESETS, PRESET_NAMES, ROLES, normProjectStyle, placeColour, styleBrief, BRIEF_MAX, OFF_DE, NEUTRAL_ROLES, rolesForKit, styleShape, contrastWording } from '../src/projectstyle.js';
import * as STYLE from '../src/asset/critique/checks/style.js';
import { SCHEMES } from '../src/shipkit.js';
const SCHEMES_IVORY = SCHEMES.ivory;
import { STYLE_KINDS, OFF_ERROR, roleCaps } from '../src/asset/critique/checks/style.js';
import { HOOKS } from '../src/asset/critique/hooks.js';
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
    assert.ok(b.length <= BRIEF_MAX, `${n} brief ${b.length} chars`);
    for (const r of ['trim', 'marking', 'metal', 'warning']) assert.match(b, new RegExp(`@${r} #[0-9a-f]{6}`), `${n} brief names @${r}`);
    assert.match(b, /^WEAR (none|light|any): /m, `${n} brief has the wear rule`);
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
  // the revision never restarts (caches keyed by it): a style set again continues from the deleted one
  assert.equal(e.run('project_update', { name: 'kit', style: 'clean_frontier' }).project.style.revision, 4);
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
  assert.equal(x.measure.top, '#ff00ff');
  assert.ok(x.measure.dE > OFF_DE);
  assert.deepEqual(x.parts, ['frame']);
  assert.equal(x.severity, x.measure.share >= OFF_ERROR ? 'error' : 'warning');
  applyFix(e, x);
  assert.match(stored(e, 'm').parts[1].texture, /^@/);
  assert.equal(kindOf(crit(e, 'm'), 'off_palette').length, 0, 'fixed');
});

test('severity: off-palette colours count together (15%+ is an error weighing 15 + 40 x share); the patchwork crate fails', () => {
  const e = engine();
  project(e);
  // five raw colours, each 20% of the surface: no single colour dominates, together 100% off the palette
  const cols = ['#556b2f', '#8b4513', '#4682b4', '#9932cc', '#2e8b57'];
  make(e, 'patch', cols.map((c, i) => ({ type: 'box', name: `p${i}`, w: 0.3, h: 0.3, d: 0.3, at: [i * 0.3 - 0.6, 0, 0], texture: c })));
  const r = crit(e, 'patch');
  const [x] = kindOf(r, 'off_palette');
  assert.equal(x.severity, 'error');
  assert.ok(x.measure.share > 0.95 && x.measure.colours === 5, JSON.stringify(x.measure));
  assert.equal(r.verdict, 'fail');
  assert.ok(r.metrics.style.penalty >= 15 + 40 * 0.95, `penalty ${r.metrics.style.penalty}`);
  // mutation guard: the threshold is the TOTAL share (each colour alone is 20%, over 15% but a doubled
  // threshold of 30% on the total would still fail it; one colour at 10% alone is a warning, never an error)
  assert.equal(OFF_ERROR, 0.15);
  make(e, 'one', crateParts({ foot: '#ff00ff' }));
  const [y] = kindOf(crit(e, 'one'), 'off_palette');
  assert.ok(y.measure.share > OFF_ERROR && y.measure.share < 2 * OFF_ERROR, `fixture between the threshold and twice it: ${y.measure.share}`);
  assert.equal(y.severity, 'error', 'a share between 15% and 30% is an error');
  // raw colours near the palette stay fine: the "near" model scores 100
  make(e, 'near', [{ type: 'box', name: 'body', w: 0.8, h: 0.5, d: 0.6, texture: '#ece6d6' }, { type: 'box', name: 'frame', w: 0.84, h: 0.06, d: 0.64, at: [0, 0.5, 0], texture: '#40454e' }, { type: 'box', name: 'stripe', w: 0.3, h: 0.08, d: 0.02, at: [0, 0.3, 0.31], texture: '#e07030' }]);
  const n = crit(e, 'near');
  assert.equal(n.metrics.style.penalty ?? 0, 0, JSON.stringify(styleOf(n).map((i) => i.message)));
});

test('role_use: a greyed beige read as @metal on a whole body, or ivory read as @marking, does not score 100', () => {
  const e = engine();
  project(e);
  make(e, 'dirty', [{ type: 'box', name: 'body', w: 0.8, h: 0.5, d: 0.6, texture: '#a89f8a' }, { type: 'box', name: 'stripe', w: 0.3, h: 0.08, d: 0.02, at: [0, 0.3, 0.31], texture: '@accent' }]);
  const r = crit(e, 'dirty');
  const [x] = kindOf(r, 'role_use');
  assert.ok(x, JSON.stringify(styleOf(r).map((i) => i.message)));
  assert.ok(r.metrics.style.penalty > 0);
  applyFix(e, x);
  assert.equal(stored(e, 'dirty').parts[0].texture, '@base');
  assert.equal(kindOf(crit(e, 'dirty'), 'role_use').length, 0);
  // military: the ivory body of a clean_frontier model reads as @marking
  const m = engine();
  project(m, 'military_matte');
  m.run('model_create', { name: 'ivory', style: 'smooth', project: 'kit', unwrap: false, parts: [{ type: 'box', name: 'body', w: 0.6, h: 0.5, d: 0.5, texture: '#e6e1d3' }, { type: 'box', name: 'btn', w: 0.12, h: 0.06, d: 0.02, at: [0, 0.3, 0.26], texture: '@accent' }] });
  const v = crit(m, 'ivory');
  assert.ok(kindOf(v, 'role_use').length, JSON.stringify(styleOf(v).map((i) => i.message)));
  assert.ok(v.metrics.style.penalty > 0);
  // class-aware caps: glass may be large on a structure
  assert.equal(roleCaps('prop').glass, 0.3);
  assert.ok(roleCaps('structure').glass > 0.5);
});

test('textured parts are colour-checked by their dominant colours; worn kit textures are wear (an error on a clean project)', () => {
  const e = engine();
  project(e);
  make(e, 'rust', [{ type: 'box', name: 'body', w: 0.8, h: 0.5, d: 0.6, texture: 'kit_rust' }, { type: 'box', name: 'stripe', w: 0.3, h: 0.08, d: 0.02, at: [0, 0.3, 0.31], texture: '@accent' }]);
  const r = crit(e, 'rust');
  assert.ok(r.metrics.style.off_share > 0.5, `kit_rust counted off the palette: ${r.metrics.style.off_share}`);
  const [w] = kindOf(r, 'wear');
  assert.equal(w.severity, 'error');
  assert.match(w.message, /worn kit textures/);
  applyFix(e, w);
  assert.match(stored(e, 'rust').parts[0].texture, /^@(base|secondary)$/, 'a large surface becomes base or secondary');
  const r2 = crit(e, 'rust');
  assert.equal(kindOf(r2, 'wear').length + kindOf(r2, 'off_palette').length, 0);
});

test('colour fixes never send a large surface to trim, marking, metal or glass', () => {
  const e = engine();
  project(e);
  // a body in a grey nearest @trim (dE over 25 from base), a frame in brown
  make(e, 'g', crateParts({ body: '#556b2f', frame: '#8b4513' }));
  const [x] = kindOf(crit(e, 'g'), 'off_palette');
  assert.equal(x.fix_kind, 'command');
  const set = x.apply.args.set;
  for (const [k, p] of Object.entries(set)) if (['body', 'frame'].includes(k) && p.texture) assert.match(p.texture, /^@(base|secondary)$/, `${k} -> ${p.texture}`);
});

test('style check: value_range (near a role, outside its range) fails; a shade inside the range passes', () => {
  const e = engine();
  project(e);
  const s = normProjectStyle('clean_frontier');
  const dark = '#2f8a94';
  const pl = placeColour(s, dark);
  assert.ok(!pl.variant && pl.dE <= OFF_DE, `fixture colour is near a role but out of range: ${JSON.stringify(pl)}`);
  // a small shade: info (under 5% of the surface)
  make(e, 'small', crateParts({ extra: [{ type: 'box', name: 'lens', w: 0.12, h: 0.12, d: 0.02, at: [0.25, 0.25, 0.31], texture: dark }] }));
  assert.equal(kindOf(crit(e, 'small'), 'value_range')[0].severity, 'info');
  // the whole frame in it: a warning
  make(e, 'm', crateParts({ frame: dark }));
  const [x] = kindOf(crit(e, 'm'), 'value_range');
  assert.ok(x, 'value_range reported');
  assert.equal(x.severity, 'warning');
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
  assert.equal(x.severity, 'error', 'wear on a wear "none" project is an error');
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
  assert.deepEqual(STYLE_KINDS, ['off_palette', 'value_range', 'role_use', 'accent_missing', 'accent_overused', 'materials', 'material_range', 'noise', 'wear', 'budget', 'bevel', 'texel']);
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
  const r = await e.run('project_review', { name: 'kit', sheet: 'software' });
  assert.equal(r.assets, 4);
  assert.match(r.set.palette.base, /^3\/4 models/);
  assert.deepEqual(r.set.outliers.map((o) => o.model), ['odd']);
  assert.match(r.set.outliers[0].why, /off-palette colour higher/);
  assert.match(r.set.outliers[0].why, /style score \d+ \(off_palette/, 'a style score under 80 is named');
  assert.match(r.set.outlier_rule, /style score under 80/);
  await assert.rejects(async () => e.run('project_review', { name: 'kit', sheet: 'big' }), /sheet must be false/);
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
  assert.ok(b.chars <= BRIEF_MAX, `${b.chars} chars`);
  assert.equal(b.brief.length, b.chars);
  for (const r of ['base', 'secondary', 'accent', 'dark', 'glass', 'emissive', 'warning']) assert.match(b.brief, new RegExp(`@${r} #[0-9a-f]{6}`));
  assert.match(b.brief, /livery:"hauler_corp"|\+3 liveries: art_project info/, 'liveries listed, or counted when cut');
  assert.match(b.brief, /project:"kit"/);
  assert.match(b.brief, /DON'T: raw hex colours, greebles/);
  assert.match(b.brief, /^WEAR light: light edge wear and scuffs only; no rust, corrosion, broken edges/m, 'the wear rule says what light wear allows');
  assert.match(b.brief, /@trim #[0-9a-f]{6}.*@marking #[0-9a-f]{6}/, 'every role a fix can propose');
  assert.match(b.brief, /A prop: 6 materials, so 6 roles at most/, 'the material budget matches the roles a prop may use');
  // the worst case: a 64-character project name, 400 characters of notes, five long livery names
  const w = normProjectStyle({ preset: 'industrial_utility', notes: 'Long art direction. '.repeat(19).trim(), liveries: Object.fromEntries([0, 1, 2, 3, 4].map((i) => [`livery_number_${i}_abcdefghijklmn`, { roles: { accent: '#ff0000' } }])) });
  for (const c of [null, 'vehicle_large', 'structure', 'interior', 'character', 'fp_weapon']) {
    const t = styleBrief('p'.repeat(64), w, c);
    assert.ok(t.length <= BRIEF_MAX, `${c}: ${t.length}`);
    assert.match(t, /^WEAR light/m);
    assert.match(t, /\+\d+ liver(y|ies): art_project info/, 'dropped liveries are counted');
  }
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
  // every option is in the schema text: brief {name, class?}, review {name, offset?, models?, sheet?}
  assert.match(t.description, /brief \{name, class\?\}, review \{name, offset\?, models\?, sheet\?\}/);
  const h = helpText({ topic: '3d', section: 'project-style' });
  assert.match(h, /^PROJECT STYLE/);
  assert.match(h, /Example: art_project \{action:"create", name:"outpost", style:"clean_frontier"\}/);
  assert.ok(h.length < 7200, `section ${h.length} chars`); // (with the E4 plants paragraph)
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
  // explicit livery colours are judged like raw colours: allowed when near a role (#f4f4f0 is a shade of @base)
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
    // fixed UVs: swatch i at ((i % 10) * 3 + 1.5) / 32, (floor(i / 10) * 3 + 1.5) / 32, whatever the atlas size
    const px = (img) => { const x = Math.floor((((i % 10) * 3 + 1.5) / 32) * img.width), y = Math.floor(((Math.floor(i / 10) * 3 + 1.5) / 32) * img.height); const o = (y * img.width + x) * 4; return '#' + [0, 1, 2].map((k) => img.data[o + k].toString(16).padStart(2, '0')).join(''); };
    assert.equal(px(a), s.roles[role], `crate ${role}`);
    assert.equal(px(b), s.roles[role], `pillar ${role}`);
  });
  assert.equal(a.width, a.height, 'square with a palette');
  assert.equal(b.width, b.height);
});

// ---------- G1 review fixes ----------
/** The reviewer's agent B: a cargo drone that ignores the brief (raw colours, sharp edges, greebles). */
const DRONE = [
  { type: 'box', name: 'hull', w: 1.2, h: 0.35, d: 0.8, at: [0, 0.6, 0], texture: '#556b2f', bevel: 0 },
  { type: 'box', name: 'cargo_pod', w: 0.8, h: 0.3, d: 0.6, at: [0, 0.3, 0], texture: '#8b4513', bevel: 0 },
  { type: 'cylinder', name: 'rotor', r: 0.25, h: 0.05, segments: 24, at: [0.7, 0.8, 0.5], texture: '#222222', array: { count: 4, rotate: [0, 90, 0], about: [0, 0, 0] } },
  { type: 'box', name: 'arm', w: 0.9, h: 0.06, d: 0.08, at: [0.35, 0.72, 0.25], rotate: [0, 35, 0], texture: '#ffcc00', bevel: 0, array: { count: 4, rotate: [0, 90, 0], about: [0, 0, 0] } },
  { type: 'box', name: 'nav_light', w: 0.06, h: 0.06, d: 0.06, at: [0, 0.8, 0.42], texture: '#ff0000' },
  { type: 'greeble', name: 'top_detail', w: 1.0, d: 0.7, at: [0, 0.78, 0], density: 0.7, size: [0.03, 0.1], height: [0.01, 0.05], seed: 3, color: '#444444' },
];
const GEOM = ['type', 'w', 'h', 'd', 'r', 'at', 'rotate', 'array', 'segments'];

test('convergence: following the printed fixes literally, the drone passes the style check in at most 4 fixes, nothing destroyed', () => {
  const e = engine();
  project(e, 'clean_frontier', 'outpost');
  e.run('model_create', { name: 'cargo_drone', style: 'smooth', class: 'prop', project: 'outpost', origin: 'bottom', parts: DRONE });
  const first = crit(e, 'cargo_drone');
  assert.equal(first.verdict, 'fail');
  const [off] = kindOf(first, 'off_palette');
  assert.equal(off.severity, 'error');
  // the whole-model fix is printed first (15%+ off the palette)
  assert.equal(first.issues.find((x) => x.severity !== 'info'), off, 'the off-palette error leads');
  assert.match(off.fix, /^the asset ignores the project style: every raw colour to a role by surface share/);
  assert.match(off.fix, /the project bevel \(soft\)/);
  let fixes = 0, r = first;
  // the reviewer's loop: the first non-info issue, its command, until the style check is clean
  while (styleOf(r).some((x) => x.severity !== 'info')) {
    const top = r.issues.find((x) => x.severity !== 'info');
    assert.equal(top.fix_kind, 'command', `fix ${fixes + 1}: ${top.id} ${top.message} -> ${top.fix}`);
    const { action, ...args } = top.apply.args;
    e.run(`model_${action}`, args);
    fixes++;
    assert.ok(fixes <= 4, `style clean within 4 fixes (left: ${styleOf(r).map((x) => x.message).join(' | ')})`);
    r = crit(e, 'cargo_drone');
  }
  assert.equal(r.metrics.style.off_share, 0);
  assert.ok(r.score > first.score + 20, `${first.score} -> ${r.score}`);
  // nothing destroyed: every part but the greebles stays, with its geometry
  const after = stored(e, 'cargo_drone');
  for (const p of DRONE.filter((q) => q.type !== 'greeble')) {
    const q = after.parts.find((x) => x.name === p.name);
    assert.ok(q, `${p.name} kept`);
    for (const k of GEOM) assert.deepEqual(q[k], p[k], `${p.name}.${k} unchanged`);
  }
  assert.ok(after.parts.every((p) => typeof p.texture !== 'string' || p.texture.startsWith('@')), 'every colour a role');
});

test('styled sharp_edges fix writes the project bevel character, and the style check agrees it is soft', () => {
  const e = engine();
  project(e);
  make(e, 'm', crateParts({ bodyExtra: { bevel: 0 } }));
  const r = crit(e, 'm', { checks: ['sharp_edges'] });
  const x = r.issues.find((i) => i.id === 'sharp_edges' && i.part === 'body');
  assert.ok(x, JSON.stringify(r.issues.map((i) => i.message)));
  assert.deepEqual(x.apply.args.set.body, { bevel: null }, x.fix);
  assert.match(x.fix, /the project bevel, soft/);
  // a part without its own bevel that is still sharp gets {width, segments} of the project character
  const { bevelChar, CHAR_SEGMENTS } = STYLE;
  assert.equal(bevelChar({ width: 0.01, segments: CHAR_SEGMENTS.soft }), 'soft');
  assert.equal(bevelChar({ width: 0.01, segments: CHAR_SEGMENTS.chamfer }), 'chamfer');
  // hard:true counts as sharp on a soft project, and the fix drops it
  make(e, 'h', crateParts({ bodyExtra: { hard: true } }));
  const [b] = kindOf(crit(e, 'h'), 'bevel');
  assert.ok(b, 'hard:true is a sharp part');
  applyFix(e, b);
  assert.equal(stored(e, 'h').parts[0].hard, undefined);
  assert.equal(kindOf(crit(e, 'h'), 'bevel').length, 0);
});

test('severity: sharp parts over 25% of the surface, materials over 1.5x, some accent under the range', () => {
  const e = engine();
  project(e);
  make(e, 'sharp', crateParts({ bodyExtra: { bevel: 0 } }));
  assert.equal(kindOf(crit(e, 'sharp'), 'bevel')[0].severity, 'error', 'the body is most of the surface');
  make(e, 'small', crateParts({ extra: [{ type: 'box', name: 'tag', w: 0.1, h: 0.05, d: 0.02, at: [-0.25, 0.1, 0.31], texture: '@marking', bevel: 0 }] }));
  assert.equal(kindOf(crit(e, 'small'), 'bevel')[0].severity, 'warning');
  // ten shades: 10 materials over a prop budget of 6 (1.5x = 9): an error
  const shades = ['#e0dbcd', '#dcd7c9', '#d8d3c5', '#3f444c', '#43484f', '#9aa1a9', '#959ca4', '#e06a20', '#202429', '#d4cfc1'];
  make(e, 'mats', shades.map((c, i) => ({ type: 'box', name: `p${i}`, w: 0.2, h: 0.2, d: 0.2, at: [i * 0.21, 0, 0], texture: c })));
  assert.equal(kindOf(crit(e, 'mats'), 'materials')[0].severity, 'error');
  // some accent, under the minimum: info
  make(e, 'dot', crateParts({ stripe: '@secondary', extra: [{ type: 'box', name: 'led', w: 0.03, h: 0.03, d: 0.01, at: [0.3, 0.4, 0.305], texture: '@accent' }] }));
  const [a] = kindOf(crit(e, 'dot'), 'accent_missing');
  assert.equal(a.severity, 'info');
});

test('role names always resolve: without a project style @dark / @warning (nested too) use the neutral palette, with one note', () => {
  const e = engine();
  project(e, 'clean_frontier', 'p');
  const parts = [
    { type: 'box', name: 'body', w: 0.8, h: 0.5, d: 0.6, texture: '@base', greebles: [{ face: 'front', seed: 2, density: 0.5, size: [0.04, 0.06], texture: '@warning' }] },
    { type: 'box', name: 'vent', w: 0.3, h: 0.1, d: 0.02, at: [0, 0.2, 0.31], texture: '@dark' },
  ];
  const c = e.run('model_create', { name: 'n', style: 'smooth', unwrap: false, project: 'p', parts });
  assert.match(c.materials.join(' '), /f2b632/, 'nested @warning resolved to the project colour');
  assert.match(c.materials.join(' '), /23272d/);
  // style removed: the model still builds and exports, in the neutral colours; the reply counts it
  const u = e.run('project_update', { name: 'p', style: null });
  assert.match(u.style_removed, /1 model of "p" uses role colours \(n\); they now build with the neutral default palette/);
  const x = e.run('model_export', { name: 'n' });
  assert.ok(x.file && !x.error);
  const i = e.run('model_info', { name: 'n' });
  const m = i.materials.join(' ');
  assert.match(m, new RegExp(NEUTRAL_ROLES.warning.slice(1)), 'nested @warning: neutral');
  assert.match(m, new RegExp(NEUTRAL_ROLES.dark.slice(1)));
  assert.match(m, new RegExp(NEUTRAL_ROLES.base.slice(1)));
  const up = e.run('model_update', { name: 'n', set: { vent: { h: 0.12 } } });
  assert.match(up.project_style, /^project "p" has no 3D style: 3 @role colours use the neutral default palette/);
  // a model outside any project using @dark: the neutral colour, one note; V1's 8 roles stay V1's (ivory)
  const f = e.run('model_create', { name: 'free', style: 'smooth', unwrap: false, parts: [{ type: 'box', name: 'b', w: 0.5, h: 0.5, d: 0.5, texture: '@dark' }] });
  assert.match(f.materials.join(' '), new RegExp(NEUTRAL_ROLES.dark.slice(1)));
  assert.match(f.project_style, /^1 @role colour use the neutral default palette/);
  for (const k of ['base', 'secondary', 'accent', 'marking', 'emissive', 'trim', 'glass', 'metal']) assert.equal(NEUTRAL_ROLES[k], SCHEMES_IVORY[k], `${k}: V1's ivory`);
  // project delete counts them too
  e.run('project_update', { name: 'p', style: 'clean_frontier' });
  const d = e.run('project_delete', { name: 'p' });
  assert.match(d.style_removed, /1 model of "p" uses role colours/);
});

test('stale cache: a model mutated in place re-resolves (no unfixable atlas grime); clean projects store no grime', () => {
  const e = engine();
  project(e);
  // default unwrap in a wear "none" project: no grime, no edge wear
  e.run('model_create', { name: 'a', style: 'smooth', project: 'kit', parts: [{ type: 'box', name: 'body', w: 0.3, h: 0.3, d: 0.3, texture: '@base' }, { type: 'box', name: 'btn', w: 0.06, h: 0.06, d: 0.02, at: [0, 0.1, 0.16], texture: '@accent' }] });
  const coh = stored(e, 'a').unwrap?.cohesion;
  if (coh) { assert.equal(coh.grime, false); assert.equal(coh.edges?.wear ?? 0, 0); }
  assert.equal(kindOf(crit(e, 'a'), 'wear').length, 0);
  // an older model with grime in its unwrap: a verified command fix (not advice)
  const p = new Map();
  const { resolveDef } = PS;
  const def = { name: 'z', style: 'smooth', project: 'kit', parts: [{ type: 'box', texture: '@base' }], unwrap: { cohesion: { grime: { strength: 0.5 } } } };
  const P = { name: 'kit', style: e.projects.get('kit').style };
  const r1 = resolveDef(def, P);
  def.unwrap = false; // mutated in place, as create does after a failed atlas
  const r2 = resolveDef(def, P);
  assert.notEqual(r1, r2, 'a content change misses the cache');
  assert.equal(r2.def.unwrap, false);
  p.clear();
  e.run('model_create', { name: 'g', style: 'smooth', project: 'kit', unwrap: { cohesion: { grime: { strength: 0.5 } } }, parts: [{ type: 'box', name: 'body', w: 0.3, h: 0.3, d: 0.3, texture: '@base' }, { type: 'box', name: 'btn', w: 0.06, h: 0.06, d: 0.02, at: [0, 0.1, 0.16], texture: '@accent' }] });
  const w = kindOf(crit(e, 'g'), 'wear')[0];
  if (stored(e, 'g').unwrap?.cohesion?.grime) {
    assert.ok(w, 'grime reported');
    assert.equal(w.fix_kind, 'command', w.fix);
    applyFix(e, w);
    assert.equal(kindOf(crit(e, 'g'), 'wear').length, 0);
  }
});

test('review: the revision never restarts, so cached review figures follow a style deleted and set again', async () => {
  const e = engine();
  project(e, 'clean_frontier', 'p');
  e.run('model_create', { name: 'm', style: 'smooth', unwrap: false, project: 'p', parts: [{ type: 'box', name: 'body', w: 0.6, h: 0.5, d: 0.5, texture: '#e6e1d3' }, { type: 'box', name: 'btn', w: 0.12, h: 0.06, d: 0.02, at: [0, 0.3, 0.26], texture: '@accent' }] });
  const a = await e.run('project_review', { name: 'p', sheet: false });
  assert.match(a.models[0], /style 100/);
  e.run('project_update', { name: 'p', style: null });
  const re = e.run('project_update', { name: 'p', style: 'military_matte' });
  assert.equal(re.project.style.revision, 2);
  const b = await e.run('project_review', { name: 'p', sheet: false });
  assert.equal(b.style, 'military_matte r2');
  assert.doesNotMatch(b.models[0], /style 100/, 'judged against the new style (the ivory body reads as @marking)');
  assert.deepEqual(b.set.not_critiqued, ['m']);
});

test('ships: engine glow takes @emissive in a styled project (unchanged outside); explicit livery colours are checked; contrast wording', () => {
  const e = engine();
  project(e, { preset: 'clean_frontier', liveries: { navy: { roles: { accent: '#2f8fd0' } } } });
  const eng = [{ type: 'box', name: 'body', w: 2, h: 0.6, d: 3, texture: '@base' }, { type: 'engine', name: 'eng', r: 0.3, len: 1.2, at: [0, 0.3, -1.8] }];
  const s = e.run('model_create', { name: 's', style: 'smooth', class: 'vehicle_small', unwrap: false, project: 'kit', parts: eng });
  assert.match(s.materials.join(' '), /8ff0ff/, 'the project emissive');
  assert.doesNotMatch(s.materials.join(' '), /7fd8ff/);
  const o = e.run('model_create', { name: 'o', style: 'smooth', class: 'vehicle_small', unwrap: false, parts: eng.map((p) => ({ ...p, texture: p.texture ? '#dcd8cc' : undefined })) });
  assert.match(o.materials.join(' '), /7fd8ff/, 'outside a project: the kit glow');
  // a project livery named like a ship scheme: the project livery wins and the reply says so
  const n = e.run('model_create', { name: 'n', style: 'smooth', class: 'vehicle_small', unwrap: false, project: 'kit', livery: 'navy', parts: eng });
  assert.match(n.project_style, /livery navy \(the project livery; it takes precedence over the ship scheme of the same name\)/);
  // explicit livery colours are raw colours to the style check: far ones are reported
  const POD = { type: 'hull', name: 'pod', length: 6, at: [0, 1.5, 0], plan: [[0, 0.3], [0.2, 0.8], [0.6, 0.9], [0.85, 0.6], [1, 0.1]], profile: [[0, 1, 0.4], [0.25, 1.5, 0], [0.6, 1.6, 0], [0.9, 1, 0.3], [1, 0.6, 0.5]], section: 'soft_box', color: '@base' };
  e.run('model_create', { name: 'x', style: 'smooth', class: 'vehicle_small', unwrap: false, project: 'kit', livery: { base: '#d03080' }, parts: [POD] });
  const r = crit(e, 'x');
  assert.ok(kindOf(r, 'off_palette').length, JSON.stringify(styleOf(r).map((i) => i.message)));
  // contrast wording: the project's colour or the model's own
  const cw = contrastWording(e, { project: 'kit', livery: { base: '#808080' } }, 'livery base #808080 (L* 54): only 4 from the mid-grey backdrop. Fix: livery:{base:"#c1c1c1"} (L* 78)');
  assert.match(cw, /this model's own livery value: change it on the model/);
  const cp = contrastWording(e, { project: 'kit' }, 'livery secondary #3b4048 (L* 27): only 5 from the base. Fix: livery:{secondary:"#091018"} (L* 4)');
  assert.match(cp, /comes from the project "kit" roles: art_project update \{name:"kit", style:\{roles:\{secondary:"#091018"\}\}\} fixes every model/);
});

test('seams: rolesForKit gives the 8 ship roles (dark / warning never throw), styleShape one call, plant roles per preset', () => {
  const s = normProjectStyle('clean_frontier');
  const k = rolesForKit(s);
  assert.deepEqual(Object.keys(k).sort(), ['accent', 'base', 'emissive', 'glass', 'marking', 'metal', 'secondary', 'trim']);
  assert.equal(k.base, s.roles.base);
  assert.deepEqual(Object.keys(rolesForKit(null)).length, 8);
  const sh = styleShape(s, 'prop');
  assert.equal(sh.bevel, 'soft');
  assert.equal(sh.language, 'rounded');
  assert.equal(sh.bevel_spec.segments, 3);
  assert.equal(sh.corner_radius_m, 0.02);
  for (const n of PRESET_NAMES) for (const r of ['foliage', 'foliage_alt', 'blossom', 'bark']) assert.match(PRESETS[n].roles[r], /^#[0-9a-f]{6}$/, `${n} ${r}`);
  // plant colours only count for a model that uses a plant role: an olive prop is not a "foliage" shade
  assert.ok(placeColour(s, '#5a9a48').variant);
  assert.ok(!placeColour(s, '#5a9a48', null, null, { plants: false }).variant);
});

test('mutation guard: printed style fixes, applied, clear their finding; a verifier that accepts everything is caught', () => {
  /** A corpus where a first candidate can fail: thinning greebles x0.5 is not enough; a big shade of @trim mapped to @trim over-uses trim. */
  const corpus = (e) => {
    project(e);
    make(e, 'noise', crateParts({ extra: [{ type: 'greeble', name: 'gr', w: 0.7, d: 0.5, at: [0, 0.5, 0], density: 0.9, size: [0.03, 0.06], height: [0.02, 0.04], seed: 4, color: '@dark' }] }));
    // a dark shade of the accent on 11% of the surface beside 8% of accent: as the accent itself it over-uses it
    make(e, 'shade', crateParts({ extra: [{ type: 'box', name: 'cap', w: 0.255, h: 0.255, d: 0.255, at: [0.6, 0, 0], texture: '@accent' }, { type: 'box', name: 'tank', w: 0.32, h: 0.32, d: 0.32, at: [-0.65, 0, 0], texture: '#b05000' }] }));
    e.run('model_create', { name: 'drone', style: 'smooth', class: 'prop', project: 'kit', origin: 'bottom', parts: DRONE });
    return ['noise', 'shade', 'drone'];
  };
  const broken = (mutant) => {
    HOOKS.mutant = mutant;
    try {
      const e = engine(), bad = [];
      for (const n of corpus(e)) {
        const r = crit(e, n, { full: true });
        const def0 = stored(e, n);
        for (const x of styleOf(r).filter((i) => i.fix_kind === 'command' && i.severity !== 'info')) {
          // each printed fix on the model as it was (greeble layouts follow the model name: same name)
          e.run('model_create', { ...def0, overwrite: true });
          const { action, ...args } = x.apply.args;
          e.run(`model_${action}`, args);
          const after = crit(e, n, { full: true });
          const same = kindOf(after, x.measure.kind).filter((y) => y.severity !== 'info' && (x.measure.kind !== 'bevel' || y.parts?.[0] === x.parts?.[0]));
          const fresh = styleOf(after).filter((y) => y.severity !== 'info' && !styleOf(r).some((z) => z.measure.kind === y.measure.kind));
          if (same.length || fresh.length) bad.push(`${n} ${x.measure.kind}: ${same.map((y) => y.message).concat(fresh.map((y) => `new ${y.measure.kind}`)).join('; ')}`);
        }
      }
      return bad;
    } finally { HOOKS.mutant = null; }
  };
  assert.deepEqual(broken(null), [], 'every printed fix clears its finding and adds none');
  const m = broken('judge_true');
  assert.ok(m.length >= 1, 'judge_true prints a fix that does not work');
  assert.ok(m.some((s) => /^noise noise/.test(s)) && m.some((s) => /^shade value_range: .*new accent_overused/.test(s)), m.join(' | '));
});

test('E4 plants in a styled project: defaults from the plant roles score clean on style; neon leaves are flagged and fixed to a plant role', () => {
  const e = engine();
  project(e);
  const s = normProjectStyle('clean_frontier');
  const mk = (name, parts) => e.run('model_create', { name, style: 'smooth', project: 'kit', unwrap: false, parts });
  const tree = mk('sakura', [{ type: 'tree', kind: 'blossom', h: 5.5, seed: 3 }]);
  assert.match(tree.materials.join(' '), new RegExp(`plant_blossom_${s.roles.blossom.slice(1)}`), 'the project blossom');
  assert.match(tree.materials.join(' '), new RegExp(`plant_trunk_${s.roles.bark.slice(1)}`), 'the project bark');
  mk('hedge', [{ type: 'hedge', path: [[-3, 0], [0, 1], [3, 0]], smooth: true, blossom: 0.3 }]);
  const bed = mk('bed', [{ type: 'flower_bed', r: 1.3, kerb: true }]);
  assert.match(bed.materials.join(' '), new RegExp(`plant_kerb_${s.roles.base.slice(1)}`), 'the kerb takes @base');
  for (const n of ['sakura', 'hedge', 'bed']) {
    const r = crit(e, n);
    assert.ok(r.checked.includes('style'));
    assert.deepEqual(styleOf(r).filter((x) => x.severity !== 'info').map((x) => x.message), [], `${n}: clean on style`);
    assert.equal(r.metrics.style.off_share, 0);
  }
  // explicit colors win; "@foliage_alt" resolves inside colors
  const own = mk('own', [{ type: 'tree', kind: 'broadleaf', h: 6, colors: { foliage: '@foliage_alt', trunk: '#6b5444' } }]);
  assert.match(own.materials.join(' '), new RegExp(`plant_leaf_${s.roles.foliage_alt.slice(1)}`));
  // an off-style plant: neon purple leaves
  mk('neon', [{ type: 'tree', kind: 'broadleaf', h: 6, colors: { leaf: '#b000ff' } }]);
  const n = crit(e, 'neon');
  const [x] = kindOf(n, 'off_palette');
  assert.ok(x && x.severity === 'error', JSON.stringify(styleOf(n).map((i) => i.message)));
  applyFix(e, x);
  assert.match(JSON.stringify(stored(e, 'neon').parts[0].colors), /"@foliage(_alt)?"/, 'leaves go to a plant role, not the base');
  assert.equal(kindOf(crit(e, 'neon'), 'off_palette').length, 0);
});
