// Y7 item 3 (part): marks. Cell-font lettering under style "stepped" keeps its own cells (it broke into hollow boxes). A barcode whose box is given with its corners the other way round is the same barcode
// (it drew slanted garbage); a box with no size says the fix. Neutral made-up marks only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expandMark } from '../src/model/badges.js';
import { marksToShapes } from '../src/model/marks.js';

test('Y7 #3 barcode: a flipped box (u0 > u1 or v0 > v1) draws the same upright bars as the ordered box', () => {
  const ok = expandMark({ barcode: { seed: 4, bars: 12 }, box: [0.1, 0.2, 0.5, 0.3], color: '#101010' }, 'm');
  for (const box of [[0.1, 0.3, 0.5, 0.2], [0.5, 0.2, 0.1, 0.3], [0.5, 0.3, 0.1, 0.2]]) {
    const ex = expandMark({ barcode: { seed: 4, bars: 12 }, box, color: '#101010' }, 'm');
    assert.deepEqual(ex, ok, `box ${JSON.stringify(box)}`);
  }
  // every bar is an upright rectangle inside the box, wound the same way
  for (const P of ok[0].loops) {
    assert.equal(P.length, 4);
    assert.ok(P.every(([u, v]) => u >= 0.1 - 1e-9 && u <= 0.5 + 1e-9 && (Math.abs(v - 0.2) < 1e-9 || Math.abs(v - 0.3) < 1e-9)));
    assert.ok(P[1][0] > P[0][0] && P[2][1] > P[1][1], 'bars run u0 -> u1, v0 -> v1');
  }
  assert.throws(() => expandMark({ barcode: 1, box: [0.1, 0.2, 0.1, 0.3] }, 'm'), /two opposite corners; it has no width or height/);
});

test('Y7 #3 stepped lettering: a cell-font text at a right angle keeps its own cells (was: re-sampled on the host grid into hollow boxes); turned text and vector text step finer than the strokes', () => {
  const box = [-0.6, -0.4, 0.6, 0.4], defs = { style: 'stepped', cell: 0.01 };
  const text = (o) => [{ text: 'DO NOT', at: [0, 0.1], h: 0.06, font: 'block', ...o }];
  const area = (sh) => sh.flatMap((s) => s.multi).reduce((a, P) => a + Math.abs(P.reduce((t, p, i) => { const q = P[(i + 1) % P.length]; return t + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2, 0) * 1.2 * 0.8;
  for (const rot of [0, 90, 180, 270]) {
    const smooth = marksToShapes(text({ rot }), box, {}), stepped = marksToShapes(text({ rot }), box, defs);
    assert.deepEqual(stepped.shapes, smooth.shapes, `rot ${rot}: the glyph cells as drawn`);
  }
  // the ink of a turned text and of a vector text stays within 12 % of the smooth mark (strokes kept, none doubled)
  for (const o of [{ rot: 30 }, { rot: 0, font: 'sans' }, { rot: 90, font: 'sans_stencil' }]) {
    const a0 = area(marksToShapes(text(o), box, {}).shapes), a1 = area(marksToShapes(text(o), box, defs).shapes);
    assert.ok(Math.abs(a1 - a0) / a0 < 0.12, `${JSON.stringify(o)}: ink ${a1.toFixed(5)} m2 stepped vs ${a0.toFixed(5)} m2 smooth`);
  }
});
