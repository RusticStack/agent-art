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
