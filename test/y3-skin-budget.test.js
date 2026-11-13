// Y3 item 1: skin detail (slats, frame, glazing) on long loft faces costs triangles in proportion to the detail.
// Neutral made-up shape: a 3.6 m two-ring half loft, mirrored, whose long faces are slightly twisted quads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { sheet2 } from '../src/model/skindetail.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-y3a-'));
const duct = () => ({ mirror: 'x', points: {
  a0: [0, 1.0, 0], a1: [0.5, 0.9, 0], a2: [0.7, 0.5, 0], a3: [0, 0.4, 0],
  b0: [0, 1.2, -3.6], b1: [0.8, 1.0, -3.6], b2: [0.9, 0.4, -3.6], b3: [0, 0.3, -3.6] },
  masses: [{ id: 'duct', loft: [{ loops: [['a0', 'a1', 'a2', 'a3'], ['b0', 'b1', 'b2', 'b3']], closed: false }], close: true }] });
const SLATS = { skin: 'duct.f0', op: 'cut', slats: { n: 7, dir: 'v' }, frame: 0.05 };
const GLAZE = { skin: 'duct.f1', op: 'cut', glaze: { frame: 0.05, inset: 0.05 } };

test('slats with a frame plus glazing on twisted loft faces: under 4,000 triangles and a build under 2 s (was 127,780 / 1,968 ms)', () => {
  const e = new Engine({ home: tmp() });
  const base = e.run('model_form', { name: 'duct', form: duct() });
  assert.equal(base.triangles, 20);
  const r = e.run('model_form', { name: 'duct', patch: { masses: { duct: { detail: [SLATS, GLAZE] } } } });
  assert.ok(r.triangles < 4000, `triangles ${r.triangles}`);
  assert.ok(r.triangles > 600, `the slats, frames and pane are real geometry (${r.triangles} triangles)`);
  assert.ok(r.build_ms < 2000, `build_ms ${r.build_ms}`);
  const m = r.masses[0];
  assert.deepEqual(m.skin, ['duct.f0: cut placed 2 of 2', 'duct.f1: cut placed 2 of 2']);
  assert.ok(!m.skin_warnings, JSON.stringify(m.skin_warnings));
});

test('slats alone: the frame ring no longer falls back to the fine clip grid (was 17,892 triangles after the sheet fix alone)', () => {
  const e = new Engine({ home: tmp() });
  e.run('model_form', { name: 'duct', form: duct() });
  const r = e.run('model_form', { name: 'duct', patch: { masses: { duct: { detail: [SLATS] } } } });
  assert.ok(r.triangles < 2500, `triangles ${r.triangles}`);
});

test('budget: a detail over max_tris is left out, the reply says how many triangles, why, and the fix; the mass still builds', () => {
  const e = new Engine({ home: tmp() });
  e.run('model_form', { name: 'duct', form: duct() });
  const r = e.run('model_form', { name: 'duct', patch: { masses: { duct: { detail: [{ ...SLATS, max_tris: 300 }] } } } });
  const m = r.masses[0];
  assert.equal(r.triangles, 20, 'the mass is unchanged');
  assert.match(m.skin[0], /duct\.f0: cut LEFT OUT \(\+\d+ triangles, budget 300\)/);
  assert.match(m.skin_warnings[0], /left out, it would add \d+ triangles \(budget 300\): .*Fix: .*max_tris:\d+/);
});

test('sheet2 adaptive: a flat skin is not split, a bend splits only the edges that cross it; the even split is unchanged', () => {
  const sq = [[-2, -0.5], [2, -0.5], [2, 0.5], [-2, 0.5]];
  const even = sheet2(sq, [], 0.1);
  assert.equal(even.T.length, 2 * 4 ** even.levels);
  const flat = sheet2(sq, [], 0.1, undefined, { flat: () => true, plan: new Map() });
  assert.equal(flat.T.length, 2);
  assert.equal(flat.rings[0].length, 4);
  // a crease along u = 0.3: only edges crossing it split
  const crease = sheet2(sq, [], 0.1, undefined, { flat: (A, B) => (A[0] - 0.3) * (B[0] - 0.3) >= 0, plan: new Map() });
  assert.ok(crease.T.length > 2 && crease.T.length < 200, `crease ${crease.T.length}`);
  // watertight: every inner edge is shared by two triangles, every rim edge is on the ring
  const cnt = new Map();
  for (const t of crease.T) for (let q = 0; q < 3; q++) { const a = t[q], b = t[(q + 1) % 3], s = a < b ? `${a}_${b}` : `${b}_${a}`; cnt.set(s, (cnt.get(s) || 0) + 1); }
  const R = crease.rings[0], rim = new Set(R.map((a, i) => { const b = R[(i + 1) % R.length]; return a < b ? `${a}_${b}` : `${b}_${a}`; }));
  for (const [s, n] of cnt) assert.equal(n, rim.has(s) ? 1 : 2, `edge ${s}`);
  assert.equal([...cnt.values()].filter((n) => n === 1).length, R.length);
  // a second sheet over an inset outline with the same plan keeps the rim point count
  const plan = new Map(), f = (A, B) => (A[0] - 0.3) * (B[0] - 0.3) >= 0;
  const bot = sheet2(sq, [], 0.1, undefined, { flat: f, plan });
  const top = sheet2(sq.map(([u, v]) => [u * 0.98, v * 0.9]), [], 0.1, bot.levels, { flat: f, plan });
  assert.equal(top.rings[0].length, bot.rings[0].length);
});
