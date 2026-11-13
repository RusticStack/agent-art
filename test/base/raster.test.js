import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { digest } from './digest.js';
import * as R from '../../src/base/raster.js';
import { parseColor, colorsEqual } from '../../src/base/color.js';
import { rasterScenes } from './cases/raster.js';
const EXPECTED = JSON.parse(fs.readFileSync(new URL('./expected.json', import.meta.url), 'utf8'));

/** A plain RGBA target: set replaces the pixel, get reads it (null outside). */
function target(w, h) {
  const data = new Uint8ClampedArray(w * h * 4);
  return {
    w, h, data,
    set(x, y, c) { x = Math.floor(x); y = Math.floor(y); if (x < 0 || y < 0 || x >= w || y >= h) return; data.set(c, (y * w + x) * 4); },
    get(x, y) { if (x < 0 || y < 0 || x >= w || y >= h) return null; const p = (y * w + x) * 4; return [data[p], data[p + 1], data[p + 2], data[p + 3]]; },
  };
}

// The same scenes the 2D canvas drew before the move, drawn here with the base functions only.
const draw = {
  line(t, a) {
    const pts = a.points || [[a.x1, a.y1], [a.x2, a.y2]];
    R.strokePath(t, R.polylinePath(pts), parseColor(a.color), a);
  },
  polygon(t, a) {
    const fill = a.fill === false ? null : parseColor(a.color);
    const outline = a.outline !== undefined ? parseColor(a.outline) : a.fill === false ? parseColor(a.color) : null;
    if (fill) R.fillPolygon(t, a.points, fill);
    if (outline) R.strokePath(t, R.closedPath(a.points), outline, { width: a.width });
  },
  fill(t, a) {
    const col = parseColor(a.color), start = t.get(a.x, a.y);
    if (a.contiguous === false) {
      for (let y = 0; y < t.h; y++) for (let x = 0; x < t.w; x++) if (colorsEqual(t.get(x, y), start)) t.set(x, y, col);
      return;
    }
    for (const [x, y] of R.floodFill(t, a.x, a.y, (c) => colorsEqual(c, start), { diagonal: a.diagonal })) t.set(x, y, col);
  },
};

for (const s of rasterScenes) {
  test(`raster: ${s.name} matches the 2D canvas bytes`, () => {
    const t = target(s.w, s.h);
    for (const c of s.commands) draw[c.op](t, c);
    assert.equal(digest(t.data), EXPECTED.raster[s.name]);
  });
}

test('raster: linePoints is Bresenham with both ends', () => {
  assert.deepEqual(R.linePoints(0, 0, 4, 2), [[0, 0], [1, 1], [2, 1], [3, 2], [4, 2]]);
  assert.deepEqual(R.linePoints(2, 2, 2, 2), [[2, 2]]);
  assert.deepEqual(R.linePoints(3, 0, 0, 1), [[3, 0], [2, 0], [1, 1], [0, 1]]);
});
test('raster: polylinePath, closedPath and pixelPerfect', () => {
  assert.deepEqual(R.polylinePath([[0, 0], [2, 0], [2, 2]]), [[0, 0], [1, 0], [2, 0], [2, 1], [2, 2]]);
  assert.deepEqual(R.polylinePath([[4, 5]]), [[4, 5]]);
  assert.deepEqual(R.closedPath([[0, 0], [2, 0], [0.6, 1.6]]), [[1, 0], [2, 0], [1, 1], [1, 2], [0, 1], [0, 0]]);
  assert.deepEqual(R.pixelPerfect([[0, 0], [1, 0], [1, 1], [2, 1]]), [[0, 0], [1, 1], [2, 1]]);
  assert.deepEqual(R.pixelPerfect([[0, 0], [1, 1]]), [[0, 0], [1, 1]]);
});
test('raster: strokePath sets each pixel once and checks width', () => {
  const seen = [];
  R.strokePath({ set: (x, y) => seen.push(`${x},${y}`) }, [[0, 0], [1, 0]], [0, 0, 0, 255], { width: 2 });
  assert.deepEqual(seen, ['0,0', '1,0', '0,1', '1,1', '2,0', '2,1']);
  assert.throws(() => R.strokePath({ set() {} }, [[0, 0]], [0, 0, 0, 255], { width: 'x' }), /"width" must be a number \(got "x"\)/);
});
test('raster: fillPolygon covers pixel centres inside', () => {
  const t = target(4, 4);
  R.fillPolygon(t, [[0, 0], [4, 0], [4, 4], [0, 4]], [9, 9, 9, 255]);
  assert.equal(t.data.filter((v, i) => i % 4 === 3 && v === 255).length, 16);
  const u = target(4, 4);
  R.fillPolygon(u, [[0, 0], [4, 0], [0, 4]], [9, 9, 9, 255]);
  assert.equal(u.data.filter((v, i) => i % 4 === 3 && v === 255).length, 10);
});
test('raster: floodFill returns matched pixels, 4- or 8-connected', () => {
  const t = target(3, 3);
  t.set(1, 0, [1, 1, 1, 255]); t.set(0, 1, [1, 1, 1, 255]);
  const empty = (c) => c[3] === 0;
  assert.deepEqual(R.floodFill(t, 0, 0, empty), [[0, 0]]);
  assert.equal(R.floodFill(t, 0, 0, empty, { diagonal: true }).length, 7);
  assert.deepEqual(Object.keys(R).sort(), ['closedPath', 'fillPolygon', 'floodFill', 'linePoints', 'pixelPerfect', 'polylinePath', 'strokePath']);
});
