// F1 item 7: keys nothing reads were ignored in silence on tubes / sweeps, the old two-section loft, kit assemblies,
// generate and the export / preview args. The convention (src/model/options.js): a key another part type, op or layout
// kind uses does nothing here and is a note; any other key is a typo, an error naming the nearest option.
// Every test here fails on the base commit (all of these built, exported or generated without a word).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { nearestOption } from '../src/model/options.js';

const engine = () => new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-unknown-')) });
const S = { style: 'smooth', unwrap: false };
const PATH = [[0, 0, 0], [0, 1, 0]];
const notesOf = (r) => [...(r.style_notes || []), ...(r.notes || []), ...(r.parts || []).flatMap((p) => p.notes || [])];

test('F1 tube and sweep: a typo is an error naming the nearest option, a key of another part type is a note', () => {
  const e = engine();
  assert.throws(() => e.run('model_create', { name: 't1', ...S, parts: [{ type: 'sweep', path: PATH, r: 0.05, sidez: 12 }] }), /unknown option "sidez" on sweep \(did you mean "sides"\?\)/);
  assert.throws(() => e.run('model_create', { name: 't2', ...S, parts: [{ type: 'tube', path: PATH, r: 0.05, radious: 0.1 }] }), /unknown option "radious" on tube \(did you mean "radius"\?\)/);
  const r = e.run('model_create', { name: 't3', ...S, parts: [{ type: 'tube', path: PATH, r: 0.05, points: [[0, 0]] }] });
  assert.ok(notesOf(r).some((n) => /option "points" does nothing on tube/.test(n)), JSON.stringify(notesOf(r)));
  // every documented option still builds, with no note
  const ok = e.run('model_create', { name: 't4', ...S, parts: [{ type: 'tube', path: [[0, 0, 0], [0, 1, 0], [1, 1, 0]], curve: 'catmull', segments: 4, r: 0.05, r_end: 0.02, sides: 6, twist: 10, caps: 'start', up: 'auto', color: '#aa8844', bevel: 0.004, texture: '#aa8844' }] });
  assert.deepEqual(notesOf(ok).filter((n) => /does nothing/.test(n)), []);
  // pixel style too
  assert.throws(() => e.run('model_create', { name: 't5', parts: [{ type: 'tube', path: [[0, 0, 0], [0, 16, 0]], r: 2, sidez: 5 }] }), /unknown option "sidez"/);
});

test('F1 the two-section loft: a typo errors, a loft v2 key or a key of another type is a note', () => {
  const e = engine();
  const loft = { type: 'loft', points: [[0, 0], [1, 0], [1, 1]], d: 1 };
  assert.throws(() => e.run('model_create', { name: 'l1', ...S, parts: [{ ...loft, foo_bar_baz: 3 }] }), /unknown option "foo_bar_baz" on loft/);
  assert.throws(() => e.run('model_create', { name: 'l2', ...S, parts: [{ ...loft, scale_endd: 0.5 }] }), /did you mean "scale_end"/);
  const r = e.run('model_create', { name: 'l3', ...S, parts: [{ ...loft, twist: 20, path: PATH }] });
  const n = notesOf(r).join('\n');
  assert.match(n, /option "twist" belongs to loft v2/);
  assert.match(n, /option "path" does nothing on loft/);
});

test('F1 kit assemblies: a typo errors with the usage line, a key of another type is a note', () => {
  const e = engine();
  assert.throws(() => e.run('model_create', { name: 'k1', parts: [{ type: 'turret', barrelz: 2 }] }), /part 0 \(turret\): unknown option "barrelz" on turret \(did you mean "barrels"\?\)[\s\S]*usage: turret/);
  const r = e.run('model_create', { name: 'k2', parts: [{ type: 'turret', style: 'rotary', r: 5, segments_around: 2 }] });
  assert.ok(notesOf(r).some((n) => /part 0: option "segments_around" does nothing on turret/.test(n)), JSON.stringify(notesOf(r)));
  // documented options, placement and the ship pass keys stay quiet
  const ok = e.run('model_create', { name: 'k3', parts: [{ type: 'turret', style: 'rotary', r: 5, barrels: 4, at: [0, 0, 0], rotate: [0, 10, 0], mirror: 'x' }] });
  assert.deepEqual(notesOf(ok).filter((x) => /does nothing/.test(x)), []);
});

test('F1 generate: a typo errors, a setting of another layout kind is a note', () => {
  const e = engine();
  assert.throws(() => e.run('model_generate', { name: 'g1', kind: 'mining_colony', sezd: 3 }), /unknown option "sezd" on generate mining_colony \(did you mean "seed"\?\)/);
  const r = e.run('model_generate', { name: 'g2', kind: 'mining_colony', seed: 3, street: 100 });
  assert.ok((r.notes || []).some((n) => /option "street" does nothing on generate mining_colony/.test(n)), JSON.stringify(r.notes));
  const ok = e.run('model_generate', { name: 'g3', kind: 'market', seed: 2, street: 120 });
  assert.equal(ok.notes, undefined);
});

test('F1 export and preview args: a typo errors, an arg of another op is a note', async () => {
  const e = engine();
  e.run('model_create', { name: 'b', ...S, parts: [{ type: 'box', w: 1, h: 1, d: 1, color: '#ffffff' }] });
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-unknown-out-')), 'b.glb');
  assert.throws(() => e.run('model_export', { name: 'b', path: out, instancs: false }), /unknown option "instancs" on art_model export \(did you mean "instances"\?\)/);
  assert.ok(!fs.existsSync(out), 'a refused export writes nothing');
  const x = e.run('model_export', { name: 'b', path: out, voxel: 3 });
  assert.ok((x.notes || []).some((n) => /option "voxel" does nothing on art_model export/.test(n)), JSON.stringify(x.notes));
  assert.throws(() => e.run('model_preview', { name: 'b', viw: 'front', renderer: 'software' }), /unknown option "viw" on art_model preview \(did you mean "view"\?\)/);
  const p = await e.run('model_preview', { name: 'b', view: 'front', renderer: 'software', instances: true });
  assert.ok((p.notes || []).some((n) => /option "instances" does nothing on art_model preview/.test(n)), JSON.stringify(p.notes));
  // plain calls carry no notes
  const ok = e.run('model_export', { name: 'b', path: out, instances: false });
  assert.equal(ok.notes, undefined);
});

test('F1 did-you-mean prefers the option of the same length on a tie', () => {
  assert.equal(nearestOption('sidez', new Set(['side', 'sides'])), 'sides');
  assert.equal(nearestOption('sidez', new Set(['sides', 'side'])), 'sides');
});
