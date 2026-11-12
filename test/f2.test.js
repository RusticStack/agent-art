// F2: review follow-ups, second batch. One section per item.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { Engine } from '../src/engine.js';
import { helpText } from '../src/docs.js';
import { ASSET_TOOL, ASSET_TOPIC } from '../src/asset/index.js';
import { DESIGN_SECTION } from '../src/archetype/help.js';
import { setPreviewService } from '../src/preview3/service.js';
import { normShots } from '../src/placeview.js';
import { parseGLB } from '../src/gltfcheck.js';
import { decodePNG } from '../src/png.js';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-f2-'));
const rd = (f) => JSON.parse(fs.readFileSync(path.join(REPO, f), 'utf8'));
const critiqueAll = (e, name) => {
  const r = e.run('asset_critique', { name });
  const all = [...(r.findings || [])];
  for (let p = r; p.more;) { p = e.run('asset_critique', { name, offset: all.length }); all.push(...p.findings); }
  return { r, all };
};

// ---------- item 1: the place critique sees inside a model ----------
const PLAZA = 'docs/plans/evidence/E3/defs/plaza.json';
/** The E3 plaza as one model (all parts at the root) and as a scene of placed models. */
function plazas(e) {
  const { action: _a, ...d } = rd(PLAZA);
  e.run('model_create', { ...d, name: 'plaza_one', overwrite: true });
  const byName = (n) => d.parts.find((p) => p.name === n);
  const strip = (p) => { const { at: _at, name: _n, ...q } = p; return q; };
  const mk = (name, parts) => e.run('model_create', { name, style: 'smooth', class: 'prop', overwrite: true, parts });
  mk('pz_ground', [byName('deck'), byName('paving'), byName('rill'), byName('dais')].map(({ at, ...q }) => (q.type === 'deck' ? { ...q, at } : q)));
  mk('pz_fountain', [{ ...strip(byName('fountain')), at: [0, 0, 0] }]);
  mk('pz_bed_n', [{ ...strip(byName('bed_n')), at: [0, 0, 0] }]);
  mk('pz_bed_s', [{ ...strip(byName('bed_s')), at: [0, 0, 0] }]);
  mk('pz_tree', [{ type: 'tree', kind: 'blossom', h: 3.6, seed: 2 }]);
  mk('pz_shrub', [{ type: 'shrub', h: 0.8, seed: 1 }]);
  const placed = d.parts.filter((p) => p.type === 'tree' || p.type === 'shrub').map((p) => ({ type: 'model', model: p.type === 'tree' ? 'pz_tree' : 'pz_shrub', name: p.name, at: [p.at[0], p.at[2]], float: true }));
  e.run('model_create', {
    name: 'plaza_placed', style: 'smooth', class: 'structure', overwrite: true, scene: { intent: 'plaza', ground: 'ground' },
    parts: [{ type: 'model', model: 'pz_ground', name: 'ground' }, { type: 'model', model: 'pz_fountain', name: 'fountain', at: [0, 0] }, { type: 'model', model: 'pz_bed_n', name: 'bed_n', at: [0, 0] }, { type: 'model', model: 'pz_bed_s', name: 'bed_s', at: [0, 0] }, ...placed],
  });
}

test('F2.1 a plaza built as ONE model is judged by what is in it, and scores like the same plaza placed as models', () => {
  const e = new Engine({ home: tmp() });
  plazas(e);
  const one = critiqueAll(e, 'plaza_one'), placed = critiqueAll(e, 'plaza_placed');
  assert.equal(one.r.kind, 'place');
  // it was 45-46 "a bare test deck, not a place yet ... nothing at human scale ... flat"
  assert.ok(!one.all.some((f) => /bare test deck|nothing at human scale|^flat/.test(f.message)), one.all.map((f) => f.message).join(' | '));
  const m = one.r.measures;
  assert.ok(m.used > 0.3 && m.vegetation > 0.02 && m.dressing >= 3 && m.landmarks >= 1 && m.kinds >= 6, JSON.stringify(m));
  assert.ok(one.r.score >= 75, `one-model plaza ${one.r.score}`);
  assert.ok(Math.abs(one.r.score - placed.r.score) <= 5, `one model ${one.r.score} vs placed ${placed.r.score}`);
  // the facts it found: seating (beds with a bench), vegetation, a fountain landmark, no lights (so it says so)
  assert.ok(one.all.some((f) => /no lights/.test(f.message)), 'honest about the missing lights');
  assert.ok(!one.all.some((f) => /no seating/.test(f.message)));
  // a pool and beds are features, not clutter
  assert.ok(m.solid < 0.1 && !one.all.some((f) => f.check === 'layout' && /cluttered/.test(f.message)), JSON.stringify(m));
});

test('F2.1 a bare one-model deck is still a bare deck; lights count; art_asset critique on a non-scene structure says how to get the place critique', () => {
  const e = new Engine({ home: tmp() });
  const bare = { name: 'bare_one', style: 'smooth', class: 'structure', overwrite: true, scene: { intent: 'plaza' }, parts: [{ type: 'platform', name: 'deck', shape: 'circle', r: 20, thickness: 0.8, depth: 9 }, { type: 'paving', name: 'paving', shape: 'circle', r: 20, pattern: 'rings', pitch: 2 }] };
  e.run('model_create', bare);
  assert.ok(critiqueAll(e, 'bare_one').all.some((f) => /bare test deck|nothing at human scale/.test(f.message)), 'paving and a platform alone are not a dressed place');
  // lamps as light parts count as light sources
  e.run('model_create', { ...bare, name: 'lit_one', parts: [...bare.parts, { type: 'light', name: 'lamp_a', at: [4, 3, 0], color: '#ffd9a0' }, { type: 'light', name: 'lamp_b', at: [-4, 3, 0], color: '#ffd9a0' }] });
  assert.ok(critiqueAll(e, 'lit_one').r.measures.lights >= 2, JSON.stringify(critiqueAll(e, 'lit_one').r.measures));
  // a non-scene structure with walk areas: the model critique plus the way to the place critique
  const { action: _a, scene: _s, ...d } = rd(PLAZA);
  e.run('model_create', { ...d, name: 'plaza_ns', overwrite: true });
  const r = e.run('asset_critique', { name: 'plaza_ns' });
  assert.notEqual(r.kind, 'place');
  assert.match(r.place, /scene:\{intent:"plaza"\}/);
  assert.match(r.next, /judge it as a place too/);
  e.run('model_update', { name: 'plaza_ns', scene: { intent: 'plaza' } });
  assert.equal(e.run('asset_critique', { name: 'plaza_ns' }).kind, 'place');
  // an ordinary prop gets no such line
  e.run('model_create', { name: 'crate_f2', style: 'smooth', class: 'prop', overwrite: true, parts: [{ type: 'box', size: [0.6, 0.6, 0.6], at: [0, 0.3, 0] }] });
  assert.equal(e.run('asset_critique', { name: 'crate_f2' }).place, undefined);
});

// ---------- item 3: the preview bundle does not carry three's node-material handler ----------
test('F2.3 the headless preview bundle has no node-material chunk and stays inside its budget', () => {
  const out = tmp();
  const r = spawnSync(process.execPath, [path.join(REPO, 'node_modules/vite/bin/vite.js'), 'build', '-c', 'vite.preview.config.js', '--outDir', out, '--emptyOutDir'], { cwd: REPO, encoding: 'utf8', timeout: 240000 });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`.slice(-600));
  const files = fs.readdirSync(out);
  assert.ok(files.includes('page.js'));
  assert.deepEqual(files.filter((f) => /WebGLNodesHandler/.test(f)), []);
  const raw = files.reduce((s, f) => s + fs.statSync(path.join(out, f)).size, 0) / 1024;
  const budget = Number(/previewRaw:\s*([\d.]+) \* 1024/.exec(fs.readFileSync(path.join(REPO, 'scripts/check-ui-build.js'), 'utf8'))[1]) * 1024;
  assert.ok(raw < budget && raw < 1000, `preview bundle ${raw.toFixed(1)} kB, budget ${budget.toFixed(1)}`);
  // the stub is what the alias points at, and it says why it is not there
  assert.match(fs.readFileSync(path.join(REPO, 'web/preview/no-nodes.js'), 'utf8'), /not part of the headless preview bundle/);
});

// ---------- item 5: a styled terrace fits the materials budget without a workaround ----------
test('F2.5 a ground part\'s plain strip takes the paving strip material of its colour: the styled terrace is inside the budget of 12, and a wall is not touched', () => {
  const t = helpText({ topic: '3d', section: 'ground' });
  const lines = t.split('\n'), i = lines.findIndex((l) => l.startsWith('{"action":"create"')), j = lines.findIndex((l) => l.startsWith('{"action":"preview"'));
  const create = JSON.parse(lines.slice(i, j).join('\n'));
  assert.ok(!create.parts.some((p) => p.accent === '@base'), 'the help example carries no accent workaround');
  const e = new Engine({ home: tmp() });
  for (const preset of ['clean_frontier', 'corporate_orbital']) {
    e.run('project_create', { name: `p_${preset}`, style: preset });
    const c = e.run('model_create', { ...create, name: `tz_${preset}`, project: `p_${preset}`, unwrap: false });
    assert.ok(c.materials.length <= 12, `${preset}: ${c.materials.length} materials ${c.materials.join(' ')}`);
    const cr = e.run('asset_critique', { name: `tz_${preset}` });
    assert.ok(!(cr.issues || []).some((x) => x.id === 'style' && x.measure?.kind === 'materials'), `${preset}: no materials finding`);
    // a ground part at paving level never keeps a plain material next to the paving strip of the same colour (D: what lies under water, the pool, keeps its own)
    const dry = e.run('model_create', { ...create, parts: create.parts.filter((p) => p.type !== 'pool'), name: `tz_dry_${preset}`, project: `p_${preset}`, unwrap: false });
    for (const m of dry.materials) if (/_pave$/.test(m)) assert.ok(!dry.materials.includes(m.replace(/_pave$/, '')), `${preset}: ${m} has a plain twin`);
    assert.ok(c.materials.filter((m) => /_pave$/.test(m) && c.materials.includes(m.replace(/_pave$/, ''))).length <= 1, `${preset}: only the pool keeps a plain twin: ${c.materials.join(' ')}`);
  }
  // a non-ground part of the same colour keeps its plain material (no polygon offset on a wall)
  const r = e.run('model_create', { name: 'tz_wall', style: 'smooth', class: 'structure', overwrite: true, unwrap: false, parts: [
    { type: 'paving', shape: 'rounded_rect', w: 6, d: 6, line: '#6b727b', band: '#3b4048' },
    { type: 'platform', shape: 'rounded_rect', w: 6, d: 6, edge_color: '#6b727b' },
    { type: 'box', w: 1, h: 3, d: 1, at: [4, 0, 0], texture: '#6b727b' },
  ] });
  assert.ok(r.materials.includes('color__6b727b') && r.materials.includes('color__6b727b_pave'), r.materials.join(' '));
  assert.equal(r.materials.filter((m) => /6b727b/.test(m)).length, 2, 'the platform edge shares the strip, the box keeps its own');
});

// ---------- D: the strip material (polygon offset -4 steps) is never put on what lies under water or under a plate ----------
test('F2.D a pool floor or a platform top under a plate keeps its plain material (no polygon offset); an edge at paving level still shares the strip', () => {
  const e = new Engine({ home: tmp() });
  const C = '#3b4048', paving = { type: 'paving', shape: 'circle', r: 6, color: '#c9c6bf', line: C, pattern: 'grid' };
  const run = (name, parts) => {
    const c = e.run('model_create', { name, style: 'smooth', class: 'structure', unwrap: false, overwrite: true, parts });
    const g = parseGLB(fs.readFileSync(e.run('model_export', { name }).file));
    return { names: c.materials, pave: Object.fromEntries(g.json.materials.map((m) => [m.name, m.extras?.pave ?? 0])) };
  };
  // the strips of the paving are level 2; a pool of the same colour keeps a plain material next to them
  const pool = run('d_pool', [paving, { type: 'pool', shape: 'circle', r: 2, color: C, band: C, at: [10, 0, 0] }]);
  assert.equal(pool.pave.color__3b4048_pave, 2);
  assert.equal(pool.pave.color__3b4048, 0, `the pool floor is plain: ${pool.names.join(' ')}`);
  // the same for a fountain basin and a channel
  const wet = run('d_wet', [paving, { type: 'fountain', r: 2, at: [10, 0, 0], water_color: C, band: C }, { type: 'channel', path: [[0, 0, 8], [6, 0, 8]], w: 0.8, color: C, at: [0, 0, 8] }]);
  assert.equal(wet.pave.color__3b4048, 0, wet.names.join(' '));
  // a platform whose top has the strip colour lies under the plate: plain; only its edge in that colour takes the strip
  const top = run('d_top', [paving, { type: 'platform', shape: 'circle', r: 6, color: C, edge_color: C }]);
  assert.equal(top.pave.color__3b4048, 0, `the platform top is under the plate: ${top.names.join(' ')}`);
  const edge = run('d_edge', [paving, { type: 'platform', shape: 'circle', r: 6, edge_color: C }]);
  assert.ok(!edge.names.includes('color__3b4048') && edge.pave.color__3b4048_pave === 2, `the edge shares the strip: ${edge.names.join(' ')}`);
  // no extra cost on the styled terrace of the help: still 12 materials (test F2.5)
});

// ---------- A: a name is a claim, checked against the size of the thing ----------
test('F2.A names, classes and tiny typed parts do not count as dressing: the gamed bare deck scores at the bare level, real parts of the same names count', () => {
  const e = new Engine({ home: tmp() });
  const { action: _a, ...plaza } = rd(PLAZA);
  const deck = plaza.parts.find((p) => p.name === 'deck'), paving = plaza.parts.find((p) => p.name === 'paving');
  const S = { style: 'smooth', class: 'structure', overwrite: true, scene: { intent: 'plaza' } };
  const make = (name, extra) => { e.run('model_create', { name, ...S, parts: [deck, paving, ...extra] }); return critiqueAll(e, name); };
  const bare = make('a_bare', []);
  const gamed = make('a_gamed', [
    { type: 'box', name: 'bench', w: 0.02, h: 0.02, d: 0.02, at: [5, 0.05, 5], color: '#888888' },
    { type: 'box', name: 'glow', w: 0.02, h: 0.02, d: 0.02, at: [-5, 0.05, 5], color: '#ffffff', emissive: 1 },
    { type: 'box', name: 'x', class: 'lamp', w: 0.3, h: 0.3, d: 0.3, at: [-5, 0.05, -5], color: '#999999' },
    { type: 'fountain', name: 'f', r: 1.0, tiers: 1, jets: 1, at: [0, 0.03, 0] },
    { type: 'box', name: 'tree', w: 0.1, h: 0.1, d: 0.1, at: [8, 0.05, 0] },
  ]);
  assert.ok(gamed.r.score <= bare.r.score, `gamed ${gamed.r.score} vs bare ${bare.r.score}`);
  const ids = (c) => c.all.map((f) => f.message);
  assert.ok(ids(gamed).some((m) => /nothing at human scale/.test(m)), 'still undressed');
  assert.ok(ids(gamed).some((m) => /no plants at all/.test(m)), 'still no plants');
  assert.ok(ids(gamed).some((m) => /no landmark/.test(m)), 'no landmark from a 2 m fountain');
  for (const re of [/bench \(box\): named bench but height 2 cm/, /x \(box\): named lamp but height 30 cm/, /tree \(box\): named tree but height 10 cm/, /f \(fountain\): footprint 4 m2/]) assert.ok(ids(gamed).some((m) => re.test(m)), `${re}: ${ids(gamed).filter((m) => /counts|does not count/.test(m)).join(' | ')}`);
  // the same names at real sizes count
  const real = make('a_real', [
    { type: 'box', name: 'bench', w: 1.6, h: 0.45, d: 0.5, at: [5, 0.225, 5], color: '#888888' },
    { type: 'box', name: 'lamp', w: 0.2, h: 4, d: 0.2, at: [-5, 2, 5], color: '#999999' },
    { type: 'box', name: 'tree', w: 1.5, h: 4, d: 1.5, at: [8, 2, 0], color: '#3c7a3c' },
  ]);
  assert.ok(!ids(real).some((m) => /nothing at human scale|no plants at all/.test(m)), ids(real).join(' | '));
  assert.ok(real.r.score > gamed.r.score + 5, `real ${real.r.score} vs gamed ${gamed.r.score}`);
  assert.ok(!real.all.some((f) => f.check === 'scale'), 'no scale finding for real sizes');
});

// ---------- B: a one-model place gets advice that fits it ----------
test('F2.B one-model places: the landmark it has is recognised, no advice names a path it lacks, and the fixes are parts added to the model, printed only when verified', () => {
  const e = new Engine({ home: tmp() });
  const { action: _a, ...plaza } = rd(PLAZA);
  const deck = plaza.parts.find((p) => p.name === 'deck'), paving = plaza.parts.find((p) => p.name === 'paving');
  const fountain = { type: 'fountain', name: 'fountain', r: 3.2, tiers: 2, jets: 5, at: [0, 0.03, 0] };
  const S = { style: 'smooth', class: 'structure', overwrite: true, scene: { intent: 'plaza' } };
  const make = (name, parts, scene = S.scene) => { e.run('model_create', { name, ...S, scene, parts }); return critiqueAll(e, name); };
  const words = (c) => `${c.all.map((f) => `${f.message} ${f.suggest ?? ''} ${f.note ?? ''} ${f.fix_note ?? ''}`).join(' | ')} ${c.r.next}`;
  const PATHY = /main path|along:\{path|repeat:\{along|along the paths|beside the path/;
  // the plaza: it has a landmark (the fountain); nothing names a path; the fixes add parts
  e.run('model_create', { ...plaza, name: 'b_plaza', overwrite: true });
  const one = critiqueAll(e, 'b_plaza');
  assert.ok(one.r.measures.landmarks >= 1);
  assert.ok(!PATHY.test(words(one)), words(one).match(PATHY)?.[0]);
  assert.ok(!/one landmark/.test(words(one)), 'it has one');
  const fixed = one.all.filter((f) => f.fix);
  assert.ok(fixed.length >= 1, 'a verified edit for the empty plaza');
  for (const f of fixed) {
    assert.ok(Array.isArray(f.fix.add) && f.fix.add.length <= 3 && !f.fix.set && !f.fix.remove, JSON.stringify(f.fix).slice(0, 200));
    for (const p of f.fix.add) assert.ok(p.type && p.name && Array.isArray(p.at), JSON.stringify(p));
  }
  // pasted together as the next action says, the model builds clean and the score rises (it was 86)
  assert.match(one.r.next, /apply the fixes of finding/);
  e.run('model_update', { name: 'b_plaza', add: fixed.flatMap((f) => f.fix.add) });
  assert.equal(e.run('model_check', { name: 'b_plaza' }).pass, true);
  const after = critiqueAll(e, 'b_plaza');
  assert.ok(after.r.score >= one.r.score + 5, `${one.r.score} -> ${after.r.score}`);
  if (fixed.some((f) => /lamp/.test(f.fix_note))) assert.ok(after.r.measures.lights >= 8, `lights ${after.r.measures.lights}`);
  // a bare deck: no landmark, no path: the advice says where (the focal point), the edits are a ring of the model's trees, lamps, a hero tree
  const bare = make('b_bare', [deck, paving]);
  assert.ok(!PATHY.test(words(bare)), words(bare).match(PATHY)?.[0]);
  const lm = bare.all.find((f) => /no landmark/.test(f.message));
  assert.ok(lm && (/focal point of the floor/.test(lm.suggest ?? '') || lm.fix), JSON.stringify(lm));
  assert.ok(bare.all.filter((f) => f.fix).length >= 2, 'a ring of trees and lamps are verified edits');
  assert.ok(bare.all.filter((f) => f.fix).every((f) => f.fix.add.every((p) => ['tree', 'shrub', 'cylinder', 'light', 'box'].includes(p.type))));
  e.run('model_update', { name: 'b_bare', add: [...new Map(bare.all.filter((f) => f.fix).flatMap((f) => f.fix.add).map((p) => [p.name, p])).values()] });
  assert.ok(critiqueAll(e, 'b_bare').r.score > bare.r.score + 8, 'the bare deck is better with the printed edits');
  // nothing can be verified (the floor is declared open): worded suggestions that name real options, no path, no landmark asked for
  const open = { intent: 'plaza', open: [[[-21, -21], [21, -21], [21, 21], [-21, 21]]] };
  const oak = { type: 'tree', name: 'oak_1', kind: 'blossom', h: 3.6, seed: 5, at: [0, 0.03, 12] };
  const stuck = make('b_open', [deck, paving, fountain, oak], open);
  assert.ok(stuck.all.every((f) => !f.fix), 'no verified edit on an open floor');
  assert.ok(!PATHY.test(words(stuck)), words(stuck).match(PATHY)?.[0]);
  assert.ok(!/one landmark/.test(words(stuck)), 'the fountain is the landmark');
  const lamps = stuck.all.find((f) => /no lights|no seating, no lights/.test(f.message));
  assert.ok(lamps && /array:\{count, rotate:\[0,deg,0\], about:/.test(lamps.suggest) && /bulb:true/.test(lamps.suggest), JSON.stringify(lamps));
  const few = stuck.all.find((f) => /^plants cover/.test(f.message));
  if (few) assert.match(few.suggest, /copy oak_1 with a new at and seed/);
  const bareStuck = make('b_open_bare', [deck, paving], open);
  assert.match(bareStuck.all.find((f) => /no plants at all/.test(f.message)).suggest, /\{type:"tree", kind:"blossom", h:3\.6, at:\[x,0,z\]\}.*array:\{count/);
});

// ---------- item 6: the fine pattern of a paving plate ----------
test('F2.6 a large paving plate carries a fine sett pattern: a mean-true tiling texture, a darker joint, the same triangles, still a paving plate; small plates and the pixel style are unchanged', () => {
  const e = new Engine({ home: tmp() });
  const mk = (name, parts, extra = {}) => e.run('model_create', { name, style: 'smooth', class: 'structure', unwrap: false, overwrite: true, parts, ...extra });
  const glbOf = (name) => parseGLB(fs.readFileSync(e.run('model_export', { name }).file));
  const imageOf = (g, m) => decodePNG(g.image(m.pbrMetallicRoughness.baseColorTexture.index));
  const FIELD = '#c9c6bf', big = { type: 'paving', shape: 'circle', r: 12, color: FIELD, pattern: 'grid' };
  const on = mk('f_on', [big]), off = mk('f_off', [{ ...big, fine: false }]);
  assert.equal(on.triangles, off.triangles, 'no extra geometry');
  const plate = (g) => g.json.materials.filter((m) => m.extras?.pave === 1);
  const g1 = glbOf('f_on'), g0 = glbOf('f_off');
  assert.ok(plate(g1).length >= 1 && plate(g1).every((m) => m.extras.pave === 1), 'still marked as a paving plate (polygon offset)');
  assert.ok(g1.json.materials.filter((m) => m.extras?.pave === 2).length >= 1, 'the strips are still marked');
  assert.equal(imageOf(g0, plate(g0)[0]).width, 1, 'fine:false = the flat plate it was');
  const img = imageOf(g1, plate(g1)[0]);
  assert.equal(img.width, 512);
  // mean colour = the field colour, the jitter is a few percent, the joints are darker than any sett
  const want = [0xc9, 0xc6, 0xbf], mean = [0, 0, 0], n = img.width * img.height;
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) { for (let c = 0; c < 3; c++) mean[c] += img.data[i * 4 + c] / n; lum[i] = img.data[i * 4 + 1]; }
  for (let c = 0; c < 3; c++) assert.ok(Math.abs(mean[c] - want[c]) < 1.2, `mean ${mean.map((v) => v.toFixed(1))} vs ${want}`);
  const sorted = Float32Array.from(lum).sort(), q = (p) => sorted[Math.floor(p * (n - 1))];
  assert.ok(q(0.5) / want[1] > 0.96 && q(0.5) / want[1] < 1.06, `median ${q(0.5)}`);
  assert.ok((q(0.9) - q(0.1)) / want[1] > 0.02 && (q(0.9) - q(0.1)) / want[1] < 0.12, `spread ${(q(0.9) - q(0.1)).toFixed(1)}: a few percent`);
  assert.ok(q(0.005) < q(0.1) - 8, `joints are darker (${q(0.005)} against ${q(0.1)})`);
  // deterministic
  mk('f_on2', [big]);
  assert.deepEqual(imageOf(glbOf('f_on2'), plate(glbOf('f_on2'))[0]).data, img.data, 'same input, same texture');
  // small plates: off by default, true asks for it, a length sets the sett size; a bad value says so
  const small = { type: 'paving', shape: 'circle', r: 3, color: FIELD };
  assert.equal(imageOf(glbOf((mk('f_s0', [small]), 'f_s0')), plate(glbOf('f_s0'))[0]).width, 1, 'a small plate stays flat');
  mk('f_s1', [{ ...small, fine: true }]);
  assert.equal(imageOf(glbOf('f_s1'), plate(glbOf('f_s1'))[0]).width, 512);
  const k = mk('f_s2', [{ ...small, fine: 0.2 }]);
  assert.ok(!(k.parts[0].notes || []).some((s) => /fine/.test(s)), JSON.stringify(k.parts[0].notes));
  assert.throws(() => mk('f_bad', [{ ...small, fine: 'big' }]), /fine must be/);
  assert.throws(() => mk('f_bad', [{ ...small, fine: 0.01 }]), /fine/);
  // a strips-only paving has no plate: asking says why
  const strips = mk('f_strip', [{ ...big, slab: false, fine: true }]);
  assert.ok((strips.parts[0].notes || []).some((s) => /fine: slab:false/.test(s)), JSON.stringify(strips.parts[0].notes));
  // C: the decision is by area only: the same model has the same materials at every texel density and in the pixel style; the texture follows the density
  const at = (td) => e.run('model_create', { name: 'f_td' + td, style: 'smooth', texel_density: td, class: 'structure', unwrap: false, overwrite: true, parts: [big] });
  const base = at(32).materials;
  assert.ok(base.some((m) => /_fine/.test(m)), base.join(', '));
  for (const td of [64, 128, 256, 512, 2048]) assert.deepEqual(at(td).materials, base, 'texel_density ' + td);
  const px = e.run('model_create', { name: 'f_px', overwrite: true, parts: [{ type: 'paving', shape: 'circle', r: 384, color: FIELD, pattern: 'grid' }] });
  assert.deepEqual(px.materials, base, 'the pixel style has the materials of the 32 px/m twin');
  const wOf = (td) => { at(td); const g = glbOf('f_td' + td); return imageOf(g, plate(g)[0]).width; };
  assert.deepEqual([32, 64, 256, 512, 2048].map(wOf), [64, 128, 512, 1024, 1024], 'the tile is about 2.4 m at every density (up to 1024 px)');
  assert.deepEqual(at(32).triangles, at(2048).triangles, 'no geometry change');
});

// ---------- item 8: the vista as a named shot ----------
class Rec {
  constructor() { this.jobs = []; }
  async render(glbs, opts) { this.jobs.push({ glbs, opts }); return { shots: opts.shots.map(() => ({ rgba: new Uint8Array(opts.width * opts.height * 4), drawn: 0 })), info: { kind: 'gpu' }, ao: 'off', ms: {} }; }
}
function vistaPlace(e, scene = { vista: { seed: 2 } }) {
  const S = { style: 'smooth', unwrap: false };
  e.run('model_create', { name: 'deck', ...S, overwrite: true, class: 'structure', parts: [{ type: 'box', w: 20, h: 0.5, d: 20, color: '#dddddd' }] });
  e.run('model_create', { name: 'crate', ...S, overwrite: true, parts: [{ type: 'box', w: 0.5, h: 0.5, d: 0.5, color: '#886644' }] });
  e.run('model_create', { name: 'sc', ...S, overwrite: true, scene: { ground: 'deck', ...scene }, parts: [{ type: 'model', model: 'deck', name: 'deck' }, { type: 'model', model: 'crate', at: [1, 0, 1], on: 'deck' }] });
}
test('F2.8 shots:["vista"] is the far view alone, named like the other shots; without env or a vista it says why', async () => {
  const rec = new Rec(), old = setPreviewService(rec);
  try {
    const e = new Engine({ home: tmp() });
    vistaPlace(e);
    const r = await e.run('model_preview', { name: 'sc', shots: ['vista'], size: 64, env: 'pink_dusk' });
    assert.deepEqual(r.views.map((v) => v.view), ['vista'], JSON.stringify(r.views));
    assert.equal(rec.jobs.at(-1).opts.cams.length, 1);
    assert.ok(rec.jobs.at(-1).opts.vista, 'the page job carries the vista');
    // next to other shots it is one more tile, once
    const both = await e.run('model_preview', { name: 'sc', shots: ['eye', 'vista'], size: 64, env: 'pink_dusk' });
    assert.equal(both.views.filter((v) => v.view === 'vista').length, 1);
    assert.ok(both.views.some((v) => /^eye/.test(v.view)));
    // without env: an error when it is the only shot, a note next to others
    await assert.rejects(() => e.run('model_preview', { name: 'sc', shots: ['vista'], size: 64, renderer: 'three' }), /needs the time of day|drawn with the time of day|add env/);
    const note = await e.run('model_preview', { name: 'sc', shots: ['eye', 'vista'], size: 64, renderer: 'three' });
    assert.ok((note.notes || []).some((n) => /"vista" is skipped: it needs env/.test(n)), JSON.stringify(note.notes));
    // a place without scene.vista
    vistaPlace(e, {});
    await assert.rejects(() => e.run('model_preview', { name: 'sc', shots: ['vista'], size: 64, env: 'noon' }), /no scene\.vista/);
    const none = await e.run('model_preview', { name: 'sc', shots: ['eye', 'vista'], size: 64, env: 'noon' });
    assert.ok((none.notes || []).some((n) => /"vista" is skipped: this model has no scene\.vista/.test(n)), JSON.stringify(none.notes));
    assert.throws(() => normShots(['vista', { shot: 'vista', count: 2 }]), /count is for eye shots/);
  } finally { setPreviewService(old); }
});

// ---------- item 7: options detail is a checked extra, not a schema property ----------
test('F2.7 art_asset options takes detail:true without it being in the tool schema; the help names it', () => {
  const schema = JSON.stringify(ASSET_TOOL.inputSchema);
  assert.ok(!/"detail"/.test(schema), 'detail is not in the art_asset schema');
  assert.match(ASSET_TOPIC + DESIGN_SECTION, /options detail:true/);
  const e = new Engine({ home: tmp() });
  const full = ASSET_TOOL.run((op, a) => e.run(op, a), { action: 'options', archetype: 'handheld', detail: true });
  const compact = ASSET_TOOL.run((op, a) => e.run(op, a), { action: 'options', archetype: 'handheld' });
  assert.ok(JSON.stringify(full).length > JSON.stringify(compact).length, 'detail:true still adds the explanation');
  assert.throws(() => ASSET_TOOL.run(() => ({}), { action: 'options', detail: 'yes' }), /detail must be/);
  assert.throws(() => ASSET_TOOL.run(() => ({}), { action: 'options', verbose: true }), /unknown argument "verbose" \(options takes: archetype, detail/);
});
