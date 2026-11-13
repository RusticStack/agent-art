// Contract of the anti-aliased vector rasterizer in base: coverage, masks, stroke outlines, homography.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coverage, maskOf, strokeLoops, lineMask, ellipse, homography, inv3 } from '../../src/base/vector.js';
import * as hudRaster from '../../src/hud/raster.js';
import * as hudFx from '../../src/hud/runtime/fx.js';

const sum = (a) => a.reduce((s, v) => s + v, 0);

test('vector: coverage of a pixel-aligned square is exact, a half-pixel edge is 0.5', () => {
  const c = coverage([[[2, 2], [6, 2], [6, 5], [2, 5]]], 'nonzero', [0, 0, 10, 10]);
  assert.deepEqual([c.x0, c.y0, c.w, c.h], [2, 2, 4, 3]);
  assert.ok(c.a.every((v) => v === 1));
  const h = coverage([[[0, 0], [2.5, 0], [2.5, 1], [0, 1]]], 'nonzero', [0, 0, 4, 4]);
  assert.deepEqual([...h.a], [1, 1, 0.5]);
  assert.equal(coverage([[[20, 20], [30, 20], [30, 30]]], 'nonzero', [0, 0, 10, 10]), null);
  assert.equal(coverage([], 'nonzero', [0, 0, 10, 10]), null);
});

test('vector: a circle covers its area within 0.5 %; even-odd cuts holes, nonzero does not', () => {
  const m = maskOf(64, 64, [ellipse(32, 32, 20, 20, 256)], 'nonzero');
  const area = sum(m), want = Math.PI * 400;
  assert.ok(Math.abs(area - want) / want < 0.005, `area ${area.toFixed(1)} vs ${want.toFixed(1)}`);
  const outer = [[0, 0], [20, 0], [20, 20], [0, 20]], inner = [[5, 5], [15, 5], [15, 15], [5, 15]];
  assert.equal(sum(maskOf(20, 20, [outer, inner], 'evenodd')), 400 - 100);
  assert.equal(sum(maskOf(20, 20, [outer, inner], 'nonzero')), 400);
});

test('vector: stroke loops are positively oriented and fill the stroke area', () => {
  const loops = strokeLoops({ pts: [[2, 10], [30, 10]] }, 4);
  for (const l of loops) { let s = 0; for (let i = 0; i < l.length; i++) { const p = l[i], q = l[(i + 1) % l.length]; s += p[0] * q[1] - q[0] * p[1]; } assert.ok(s > 0); }
  assert.equal(sum(maskOf(40, 20, loops, 'nonzero')), 28 * 4);
  const sq = strokeLoops({ pts: [[2, 10], [30, 10]] }, 4, 'miter', 'square');
  assert.equal(sum(maskOf(40, 20, sq, 'nonzero')), 32 * 4);
  const round = sum(lineMask(40, 20, [[4, 10], [30, 10]], 4));
  assert.ok(Math.abs(round - (26 * 4 + Math.PI * 4)) < 0.6, `round caps ${round}`);
  assert.deepEqual(strokeLoops({ pts: [[1, 1]] }, 2), []);
});

test('vector: homography maps the unit square onto the quad and inv3 undoes it', () => {
  const q = [[10, 5], [50, 8], [46, 40], [12, 36]], H = homography(q), I = inv3(H);
  const map = (M, x, y) => { const d = M[6] * x + M[7] * y + M[8]; return [(M[0] * x + M[1] * y + M[2]) / d, (M[3] * x + M[4] * y + M[5]) / d]; };
  [[0, 0], [1, 0], [1, 1], [0, 1]].forEach(([u, v], i) => { const p = map(H, u, v); assert.ok(Math.hypot(p[0] - q[i][0], p[1] - q[i][1]) < 1e-9); });
  const b = map(I, ...map(H, 0.3, 0.7));
  assert.ok(Math.hypot(b[0] - 0.3, b[1] - 0.7) < 1e-9);
});

test('vector: the HUD uses base coverage, and its shipped runtime copies give the same loops', () => {
  assert.equal(hudRaster.coverage, coverage);
  const paths = [{ pts: [[0, 0], [10, 3], [4, 12]], closed: true }, { pts: [[1, 1], [8, 1], [8, 9], [2, 7]] }];
  for (const p of paths) for (const join of ['miter', 'bevel', 'round']) for (const cap of ['butt', 'square', 'round']) assert.deepEqual(hudFx.strokeLoops(p, 3, join, cap), strokeLoops(p, 3, join, cap));
  const q = [[0, 0], [9, 1], [8, 7], [1, 6]];
  assert.deepEqual(hudFx.homography(q), homography(q));
  assert.deepEqual(hudFx.inv3(homography(q)), inv3(homography(q)));
});
