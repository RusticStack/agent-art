// F1 review follow-ups (letters A..F of the reviewer's list). Each test fails on the commit before its fix.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';

const engine = () => new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-f1r-')) });
const S = { style: 'smooth', class: 'interior', unwrap: false };
const floor = (data) => [{ type: 'box', w: 4, h: 0.1, d: 6, color: '#777' }, { type: 'marker', kind: 'walk', at: [0, 0.05, 0], dir: [0, 0, 1], data }];

test('F1-A: a smooth walk marker written in the old units (w:96 for 3 m) gets a note in create, update and walk_check', () => {
  const e = engine();
  const c = e.run('model_create', { name: 'old', ...S, parts: floor({ w: 96, d: 160 }) });
  const note = (c.style_notes || []).find((n) => /marker lengths are metres/.test(n));
  assert.ok(note, JSON.stringify(c.style_notes));
  assert.match(note, /w:96 reads as 96 m/);
  assert.match(note, /32 units = 1 m/);
  assert.match(note, /did you mean w:3, d:5\?/);
  assert.match(note, /marker walk\[0\]/);
  const w = e.run('model_walk_check', { name: 'old' });
  assert.ok((w.notes || []).some((n) => /did you mean w:3, d:5\?/.test(n)), JSON.stringify(w.notes));
  // update with a bad marker says it too
  e.run('model_create', { name: 'upd', ...S, parts: floor({ w: 3, d: 5 }) });
  const u = e.run('model_update', { name: 'upd', set: { 1: { data: { w: 96, d: 160 } } } });
  assert.ok((u.style_notes || []).some((n) => /did you mean w:3, d:5\?/.test(n)), JSON.stringify(u));
});

test('F1-A: the no_walkable_area result carries the note when the marker is the problem', () => {
  const e = engine();
  // a room marker of the old size next to no walk area: nothing to walk on, and the unit mistake is named
  e.run('model_create', { name: 'nw', ...S, parts: [{ type: 'box', w: 4, h: 0.1, d: 6, color: '#777' }, { type: 'marker', kind: 'trigger', at: [0, 0.05, 0], data: { w: 96, d: 160, h: 2 } }] });
  const w = e.run('model_walk_check', { name: 'nw' });
  assert.equal(w.no_walkable_area.length, 1);
  assert.ok((w.no_walkable_area[0].notes || []).some((n) => /did you mean w:3, d:5\?/.test(n)),JSON.stringify(w.no_walkable_area));
});

test('F1-A: sane metre markers get no note, in smooth and in pixel style', () => {
  const e = engine();
  const c = e.run('model_create', { name: 'ok', ...S, parts: floor({ w: 3, d: 5 }) });
  assert.ok(!(c.style_notes || []).some((n) => /marker lengths/.test(n)), JSON.stringify(c.style_notes));
  const w = e.run('model_walk_check', { name: 'ok' });
  assert.equal(w.notes, undefined);
  assert.equal(w.ok, true);
  // a big deck on a big hull is fine (the check is relative to the model)
  const big = e.run('model_create', { name: 'ship', ...S, parts: [{ type: 'box', w: 40, h: 0.5, d: 90, color: '#777' }, { type: 'marker', kind: 'walk', at: [0, 0.25, 0], dir: [0, 0, 1], data: { w: 30, d: 80 } }] });
  assert.ok(!(big.style_notes || []).some((n) => /marker lengths/.test(n)), JSON.stringify(big.style_notes));
  // pixel style: 96 x 160 px is 3 x 5 m and unchanged
  const px = e.run('model_create', { name: 'px', unwrap: false, parts: [{ type: 'box', w: 128, h: 4, d: 192, color: '#777' }, { type: 'marker', kind: 'walk', at: [0, 2, 0], dir: [0, 0, 1], data: { w: 96, d: 160 } }] });
  assert.ok(!JSON.stringify(px).includes('marker lengths'));
  assert.equal(e.run('model_walk_check', { name: 'px' }).notes, undefined);
});

// ---- B / C: unwrap advice ----
const many = (n) => Array.from({ length: n }, (_, i) => ({ type: 'box', w: 6, h: 6, d: 6, at: [(i % 25) * 8, 0, Math.floor(i / 25) * 8], color: '#8899aa' }));

test('F1-B: a model over the automatic triangle limit keeps the unwrap advice that works, and the call works', () => {
  const e = engine();
  const r = e.run('model_create', { name: 'bigtri', parts: many(560) });
  assert.match(r.unwrap_note, /automatic unwrap stops at 6000/);
  assert.equal(r.unwrap?.missing, true, JSON.stringify(r.unwrap));
  assert.match(r.cohesion, /atlas bigtri_uv is missing: art_model unwrap \{name:"bigtri"\}/);
  const u = e.run('model_unwrap', { name: 'bigtri' }); // the advised call
  assert.equal(u.canvas, 'bigtri_uv');
});

test('F1-B: advice that fails is not printed (a model whose atlas cannot hold its surface gets no unwrap line)', () => {
  const e = engine();
  const r = e.run('model_create', { name: 'huge', style: 'smooth', class: 'structure', parts: [{ type: 'box', w: 120, h: 2, d: 120, color: '#778' }, ...many(5).map((p) => ({ ...p, w: 1, h: 1, d: 1 }))] });
  assert.ok(r.unwrap_note, JSON.stringify(Object.keys(r)));
  assert.equal(r.unwrap, undefined);
  assert.equal(r.cohesion, undefined);
  assert.throws(() => e.run('model_unwrap', { name: 'huge' }), /texels do not fit/);
});

test('F1-C: the unwrap_note of a model over the triangle limit prints no guess: every fix is one that works when applied', () => {
  const e = engine();
  const def = JSON.parse(fs.readFileSync(new URL('../docs/plans/evidence/E2/defs/ring_plaza.json', import.meta.url), 'utf8'));
  delete def.action;
  const r = e.run('model_create', def);
  const note = r.unwrap_note;
  assert.match(note, /automatic unwrap stops at 6000/);
  assert.doesNotMatch(note, /\{texel:2\}|half the density|pieces/);
  // the printed density fix, applied literally: update the density, then the texel, and the call lays out
  const m = note.match(/texel_density:(\d+) and unwrap:\{texel:8\} \(update.*?: ([\d.]+) px per metre in the atlas/);
  assert.ok(m, note);
  e.run('model_update', { name: def.name, texel_density: Number(m[1]) });
  const u = e.run('model_unwrap', { name: def.name, unwrap: { texel: 8 } });
  assert.equal(u.canvas, `${def.name}_uv`);
  assert.equal(u.px_per_metre, Number(m[2]));
});

test('F1-C: a fix that lists more than about 8 parts is a rule, not 30 indices; a split is offered only up to 8 pieces and only when it packs', async () => {
  const { fitFixes } = await import('../src/uvunwrap.js');
  const o = { pad: 2, max_size: 256, texel: 1 };
  const charts = Array.from({ length: 40 }, (_, i) => ({ id: i, pi: i, w: 60, h: 60 }));
  const fixes = fitFixes(charts, o);
  assert.ok(fixes.some((f) => /^unwrap:\{exclude:\[\.\.\]\} with the \d+ parts of most surface/.test(f)), fixes.join(' | '));
  assert.ok(!fixes.some((f) => /exclude:\[\d+(, \d+){8,}\]/.test(f)), fixes.join(' | '));
  // one long chart: the coarser texel is the fix (a split is the last resort, only when the texel cannot get there)
  const long = fitFixes([{ id: 0, pi: 0, w: 3000, h: 100 }], { pad: 1, max_size: 1024, texel: 1 });
  assert.match(long[0], /^unwrap:\{texel:3\}/);
  assert.ok(!long.some((f) => /^split/.test(f)), long.join(' | '));
  // a huge surface: no split (it would be hundreds of pieces)
  const huge = fitFixes(Array.from({ length: 6 }, (_, i) => ({ id: i, pi: i, w: 20000, h: 20000 })), o);
  assert.ok(!huge.some((f) => /^split/.test(f)), huge.join(' | '));
  assert.ok(huge.some((f) => /^unwrap:false/.test(f)));
});

// ---- E: scatter surfaces ----
import crypto from 'node:crypto';
import { parseGLB } from '../src/gltfcheck.js';
test('F1-E: planters on a walkable roof terrace still work; plants under a canopy stay on the floor below', () => {
  const e = engine();
  const S2 = { style: 'smooth', unwrap: false };
  const topOf = (sceneName, colour) => {
    const ex = e.run('model_export', { name: sceneName, path: path.join(os.tmpdir(), `f1e-${sceneName}-${process.pid}.glb`), instances: false });
    const j = parseGLB(fs.readFileSync(ex.file)).json;
    const mi = j.materials.findIndex((m) => new RegExp(colour, 'i').test(m.name || ''));
    const prims = j.meshes.flatMap((m) => m.primitives).filter((p) => p.material === mi);
    return Math.max(...prims.map((p) => j.accessors[p.attributes.POSITION].max[1]));
  };
  // a 12 m tower whose flat top is a walkable terrace (walk area tagged at its top)
  e.run('model_create', { name: 'tower', ...S2, class: 'structure', parts: [{ type: 'box', w: 16, h: 12, d: 16, color: '#dddddd' }, { type: 'marker', kind: 'walk', at: [0, 12, 0], dir: [0, 0, 1], data: { w: 14, d: 14 } }] });
  e.run('model_create', { name: 'planter', ...S2, parts: [{ type: 'box', w: 0.5, h: 0.4, d: 0.5, color: '#886644' }] });
  for (const extra of [{}, { on: 'below' }]) {
    const r = e.run('model_create', { name: 'terrace', style: 'smooth', overwrite: true, scene: { ground: 'tower', seed: 1 }, parts: [{ type: 'model', model: 'tower', name: 'tower' }, { type: 'scatter', name: 'pots', model: 'planter', count: 12, min_distance: 1.5, ...extra }] });
    assert.equal(r.scene.scatter[0].placed, 12, JSON.stringify(extra));
    const top = topOf('terrace', '886644');
    assert.ok(top > 12 && top < 12.6, `planters stand on the terrace (top ${top} m) ${JSON.stringify(extra)}`);
  }
  // plants under a canopy: a platform deck with a canopy roof 4 m up; the trees (h 2) stay on the deck
  e.run('model_create', { name: 'hall', ...S2, class: 'structure', parts: [{ type: 'platform', name: 'deck', r: 8, thickness: 0.5 }, { type: 'canopy_roof', name: 'roof', span: 12, h: 4, supports: 'masts' }] });
  e.run('model_create', { name: 'sapling', ...S2, parts: [{ type: 'tree', kind: 'blossom', h: 2, seed: 3 }] });
  e.run('model_create', { name: 'courtyard', style: 'smooth', scene: { ground: 'hall', seed: 2 }, parts: [{ type: 'model', model: 'hall', name: 'hall' }, { type: 'scatter', name: 'trees', model: 'sapling', count: 10, min_distance: 1.5 }] });
  const ex = e.run('model_export', { name: 'courtyard', path: path.join(os.tmpdir(), `f1e-court-${process.pid}.glb`), instances: false });
  const j = parseGLB(fs.readFileSync(ex.file)).json;
  const sap = e.run('model_info', { name: 'sapling' });
  const treeTop = (sap.bounds_m ?? sap.bounds_px).max[1];
  // every accessor of the scene whose max y is above the canopy plane belongs to the roof or the masts, not to a sapling; the trees' own top is treeTop over the deck
  const top = Math.max(...j.meshes.flatMap((m) => m.primitives).filter((p) => /tree|leaf|crown|trunk|blossom/i.test(j.materials[p.material]?.name || '')).map((p) => j.accessors[p.attributes.POSITION].max[1]), 0);
  assert.ok(top > 0 && top < 0.6 + treeTop + 0.1, `saplings stand on the deck (top ${top} m, sapling ${treeTop} m)`);
});

test('F1-E: the E4 garden example exports byte-identically to before F1 (scatter on a plain lawn is untouched)', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-f1e-'));
  const e = new Engine({ home });
  const D = fs.readFileSync(new URL('../src/docs.js', import.meta.url), 'utf8');
  const calls = D.slice(D.indexOf('Example, a small garden in 6 calls:')).split('\n').slice(1, 7).map((l) => JSON.parse(l.trim().replace(/`;$/, '')));
  const h = (b) => crypto.createHash('sha256').update(b).digest('hex').slice(0, 16);
  let glb;
  for (const { action, ...a } of calls) {
    if (action === 'preview') continue;
    if (action === 'export') glb = h(fs.readFileSync(e.run('model_export', { ...a, path: path.join(home, 'garden.glb') }).file));
    else e.run('model_create', a);
  }
  assert.equal(glb, '52d5cd576998b62b'); // was a6a55ba19d502309 (measured before F1, 19d3bf0); E3 fix round: the garden's shrubs and clipped hedge now stand on the ground line (base shift) and the hedge ends are chamfered, nothing else moved
});

// ---- D: strays are judged by connection, not by shared vertices ----
const preview = (e, name) => e.run('model_preview', { name, shots: ['eye', 'plan', 'aerial'], size: 80, renderer: 'software' });
const strayNote = (r) => (r.notes || []).filter((n) => /small parts? more than 3 footprint widths/.test(n));
const DECK = { type: 'box', w: 12, h: 0.3, d: 12, color: '#cccccc' };
const PAD = { type: 'box', w: 2, h: 0.3, d: 2, at: [60, 0, 0], color: '#88aa99' };

test('F1-D: a landing pad 60 m out joined by a bridge of separate parts (or by a walk area) is part of the place; a lone pad is a stray', () => {
  const e = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-f1d-')) });
  const S = { style: 'smooth', unwrap: false, class: 'structure' };
  // 2 m segments end to end from the deck to the pad: separate parts, no shared vertices
  const bridge = Array.from({ length: 27 }, (_, i) => ({ type: 'box', w: 2, h: 0.2, d: 1.2, at: [7 + 2 * i, 0, 0], color: '#999999' }));
  e.run('model_create', { name: 'lone', ...S, parts: [DECK, PAD] });
  assert.equal(strayNote(preview(e, 'lone')).length, 1, 'control: a pad with nothing to it is a stray');
  e.run('model_create', { name: 'bridged', ...S, parts: [DECK, ...bridge, PAD] });
  const b = preview(e, 'bridged');
  assert.deepEqual(strayNote(b), [], JSON.stringify(b.notes));
  assert.ok(b.place.footprint_max[0] > 58, `the pad is in the footprint (${JSON.stringify(b.place.footprint_max)})`);
  // a walk area from the deck to the pad also joins them
  e.run('model_create', { name: 'walked', ...S, parts: [DECK, PAD, { type: 'marker', kind: 'walk', at: [30, 0.15, 0], dir: [1, 0, 0], data: { w: 2, d: 60 } }] });
  const w = preview(e, 'walked');
  assert.deepEqual(strayNote(w), [], JSON.stringify(w.notes));
  assert.ok(w.place.footprint_max[0] > 58);
});

test('F1-D: large things are never strays: a tall mast, a distant landmark of a few parts, the multi-level E2 tower_terrace', () => {
  const e = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-f1d2-')) });
  const S = { style: 'smooth', unwrap: false, class: 'structure' };
  e.run('model_create', { name: 'mast', ...S, parts: [DECK, { type: 'box', w: 0.4, h: 40, d: 0.4, at: [50, 0, 0], color: '#999999' }] });
  assert.deepEqual(strayNote(preview(e, 'mast')), []);
  // a landmark: three 3 m blocks together, 70 m out: together they are as big as the deck, so they are in frame
  e.run('model_create', { name: 'landmark', ...S, parts: [DECK, ...[0, 3, 6].map((x) => ({ type: 'box', w: 3, h: 4, d: 3, at: [70 + x, 0, 0], color: '#aa8866' }))] });
  const l = preview(e, 'landmark');
  assert.deepEqual(strayNote(l), []);
  assert.ok(l.place.footprint_max[0] > 70, JSON.stringify(l.place.footprint_max));
  const def = JSON.parse(fs.readFileSync(new URL('../docs/plans/evidence/E2/defs/tower_terrace.json', import.meta.url), 'utf8'));
  delete def.action;
  e.run('model_create', def);
  const t = e.run('model_preview', { name: def.name, shots: ['eye', 'plan', 'aerial'], size: 80, renderer: 'software' });
  assert.deepEqual(strayNote(t), [], JSON.stringify(t.notes));
});

test('F1-B: unwrap:false is stored for an over-limit create, and a fresh session reports what this one does', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-f1b-'));
  const e = new Engine({ home });
  e.run('model_create', { name: 'bigtri2', parts: many(560) });
  const here = e.run('model_export', { name: 'bigtri2', path: path.join(home, 'a.glb') });
  const fresh = new Engine({ home }).run('model_export', { name: 'bigtri2', path: path.join(home, 'b.glb') });
  assert.equal(JSON.stringify(here.cohesion), JSON.stringify(fresh.cohesion)); // no session-cache difference
  assert.equal(e.run('model_info', { name: 'bigtri2' }).unwrap, undefined);
});
