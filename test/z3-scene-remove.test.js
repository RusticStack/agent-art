// Z3, limit X4: removing objects from a scene (src/scene/edit.js sceneRemoveAll). The report was a possible crash when
// every object is removed. Each case here either removes what it names (and the scene still builds, checks and
// exports) or is refused with a message that says the fix; none may throw a TypeError / RangeError.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';

const engine = () => new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'aa-z3x4-')) });
const SM = { style: 'smooth' };
function scene(e, extra = {}) {
  e.run('model_create', { name: 'slab', ...SM, parts: [{ type: 'box', w: 30, h: 0.4, d: 24, color: '#d8d4ca' }] });
  e.run('model_create', { name: 'post', ...SM, parts: [{ type: 'cylinder', r: 0.1, h: 3, at: [0, 1.5, 0] }] });
  e.run('model_create', { name: 'crate', ...SM, parts: [{ type: 'box', w: 0.8, h: 0.8, d: 0.8, at: [0, 0.4, 0] }] });
  e.run('model_create', { name: 'sc', ...SM, overwrite: true, scene: { seed: 1, paths: [{ name: 'walk', points: [[-12, 0], [12, 0]], width: 2 }], ...extra }, parts: [
    { type: 'model', model: 'slab', name: 'deck' },
    { type: 'model', model: 'post', name: 'p1', at: [4, 0.4, 4] },
    { type: 'model', model: 'crate', name: 'c1', at: [-4, 0.4, 4] },
    { type: 'model', model: 'crate', name: 'top', on: 'c1' },
    { type: 'group', name: 'grp', at: [0, 0.4, -6], parts: [{ type: 'model', model: 'crate', name: 'ga' }, { type: 'model', model: 'post', name: 'gb', at: [2, 0, 0] }] },
    { type: 'model', model: 'post', name: 'row', at: [-10, 0.4, 8], repeat: { row: { count: 4, step: [3, 0, 0] } } },
    { type: 'scatter', name: 'bits', model: 'crate', on: 'deck', count: 6, min_distance: 2, avoid: ['walk'], seed: 3 },
    { type: 'scatter', name: 'loose', model: 'crate', within: [[-14, -11], [-9, -11], [-9, -8], [-14, -8]], count: 3, seed: 4 },
  ] });
}
const names = (e) => e.models.get('sc').parts.map((p) => p.name);
/** Run f: the result, or the error; a programming error (TypeError and the like) fails the test. */
function safe(f) {
  try { return { ok: f() }; } catch (err) {
    assert.ok(!(err instanceof TypeError) && !(err instanceof RangeError) && !(err instanceof ReferenceError), `crash: ${err.stack}`);
    return { err: err.message };
  }
}

test('Z3 X4: removing every object of a scene in one call is refused with the fix and changes nothing; with add in the same call it replaces them', () => {
  const e = engine();
  scene(e);
  const all = ['deck', 'p1', 'c1', 'top', 'grp', 'row', 'bits', 'loose'];
  const r = safe(() => e.run('model_update', { name: 'sc', remove: all }));
  assert.match(r.err, /takes every object out of "sc".*Keep one \(the ground\), or replace them in the same call.*Nothing was changed/);
  assert.deepEqual(names(e), all);
  // everything but one: the scene still builds, checks, exports and is critiqued
  assert.ok(safe(() => e.run('model_update', { name: 'sc', remove: all.slice(1) })).ok);
  assert.deepEqual(names(e), ['deck']);
  for (const op of ['model_check', 'model_info', 'model_export', 'asset_critique']) assert.ok(safe(() => e.run(op, { name: 'sc' })).ok, op);
  e.run('model_update', { name: 'sc', undo: true });
  assert.deepEqual(names(e), all);
  // replaced in one call
  const rp = safe(() => e.run('model_update', { name: 'sc', remove: all, add: [{ type: 'model', model: 'slab', name: 'floor2' }] }));
  assert.ok(rp.ok, rp.err);
  assert.deepEqual(names(e), ['floor2']);
  assert.ok(safe(() => e.run('model_check', { name: 'sc' })).ok);
});

test('Z3 X4: a name given twice, a group with its own members, a repeat with its copies, any order', () => {
  for (const remove of [
    ['p1', 'p1'],
    ['top', 'c1', 'top', 'c1'],
    ['ga', 'grp', 'gb'],
    ['row_2', 'row', 'row_4'],
    ['row_1', 'row_2', 'row_3', 'row_4'],
    ['loose', 'bits', 'deck', 'row', 'grp', 'top', 'c1', 'p1'],
    ['deck', 'top', 'p1', 'bits', 'c1', 'loose', 'grp', 'row', 'deck'],
  ]) {
    const e = engine();
    scene(e);
    const before = names(e);
    const r = safe(() => e.run('model_update', { name: 'sc', remove }));
    if (r.err) { assert.match(r.err, /remove|no part or placement/i, `${JSON.stringify(remove)}: ${r.err}`); assert.deepEqual(names(e), before, 'a refused remove changes nothing'); continue; }
    const left = names(e);
    for (const k of remove) if (before.includes(k)) assert.ok(!left.includes(k), `${k} still there after remove ${JSON.stringify(remove)}`);
    // nothing else went: the parts not named (and not inside a named group) are all still there
    for (const k of before) if (!remove.includes(k)) assert.ok(left.includes(k), `${k} was removed by remove ${JSON.stringify(remove)}`);
    assert.ok(safe(() => e.run('model_check', { name: 'sc' })).ok);
  }
});

test('Z3 X4: one by one down to nothing; what others stand on is refused with the fix; the ground of the scene too', () => {
  const e = engine();
  scene(e, { ground: 'deck' });
  const dep = safe(() => e.run('model_update', { name: 'sc', remove: ['c1'] }));
  assert.match(dep.err, /top \(on "c1"\) depend on what you remove\. Remove them too: remove:\["c1","top"\]/);
  for (const k of ['top', 'c1', 'row_3', 'row', 'grp', 'p1', 'loose', 'bits']) assert.ok(safe(() => e.run('model_update', { name: 'sc', remove: [k] })).ok, k);
  assert.deepEqual(names(e), ['deck']);
  const g = safe(() => e.run('model_update', { name: 'sc', remove: ['deck'] }));
  assert.match(g.err, /takes every object out/);
  assert.deepEqual(names(e), ['deck']);
  assert.ok(safe(() => e.run('model_check', { name: 'sc' })).ok);
});
