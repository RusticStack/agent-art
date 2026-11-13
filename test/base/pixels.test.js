// Contract of the whole-image pixel operations in base: resampling, crop, pad, compose, blur, distance.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blankImage, resampleNearest, resampleBilinear, coverFit, downscale, crop, pad, compose, blurMask, insideDistance, signedDistance } from '../../src/base/pixels.js';
import * as hudRaster from '../../src/hud/raster.js';

const img = (w, h, f) => { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set(f(x, y), (y * w + x) * 4); return { width: w, height: h, data: d }; };
const at = (im, x, y) => [...im.data.subarray((y * im.width + x) * 4, (y * im.width + x) * 4 + 4)];

test('pixels: nearest keeps hard edges; bilinear blends and ignores the colour of clear pixels', () => {
  const chk = img(2, 2, (x, y) => ((x + y) % 2 ? [255, 255, 255, 255] : [0, 0, 0, 255]));
  const n = resampleNearest(chk, 4, 4);
  assert.deepEqual(at(n, 0, 0), [0, 0, 0, 255]); assert.deepEqual(at(n, 1, 1), [0, 0, 0, 255]); assert.deepEqual(at(n, 2, 1), [255, 255, 255, 255]);
  const half = img(2, 1, (x) => (x ? [255, 0, 0, 255] : [0, 255, 0, 0]));
  const b = resampleBilinear(half, 4, 1);
  assert.deepEqual(at(b, 0, 0), [0, 0, 0, 0]);
  assert.deepEqual(at(b, 1, 0).slice(0, 3), [255, 0, 0], 'a clear neighbour does not tint red');
  assert.equal(at(b, 1, 0)[3], 64);
  assert.deepEqual(at(b, 3, 0), [255, 0, 0, 255]);
  const same = resampleBilinear(chk, 2, 2);
  assert.deepEqual([...same.data], [...chk.data]);
});

test('pixels: coverFit fills the frame and crops the overflow; downscale box-filters', () => {
  const wide = img(8, 2, (x) => (x < 2 || x > 5 ? [255, 0, 0, 255] : [0, 0, 255, 255]));
  const c = coverFit(wide, 4, 4);
  assert.equal(c.length, 64);
  assert.deepEqual([...c.subarray(0, 4)], [0, 0, 255, 255]);
  const d = downscale(img(4, 2, (x) => (x % 2 ? [200, 0, 0, 255] : [0, 0, 0, 0])).data, 4, 2, 2);
  assert.equal(`${d.width}x${d.height}`, '2x1');
  assert.deepEqual(at(d, 0, 0), [200, 0, 0, 128]);
  const small = new Uint8ClampedArray(16);
  assert.equal(downscale(small, 2, 2, 4).data, small);
  assert.equal(hudRaster.coverFit, coverFit);
  assert.equal(hudRaster.downscale, downscale);
});

test('pixels: crop, pad and compose', () => {
  const src = img(4, 3, (x, y) => [x * 10, y * 10, 0, 255]);
  const c = crop(src, 2, 1, 4, 3);
  assert.deepEqual(at(c, 0, 0), [20, 10, 0, 255]);
  assert.deepEqual(at(c, 2, 0), [0, 0, 0, 0], 'outside the source is clear');
  assert.deepEqual(at(crop(src, -1, -1, 2, 2), 1, 1), [0, 0, 0, 255]);
  const p = pad(src, { top: 1, left: 2 }, [9, 9, 9, 255]);
  assert.equal(`${p.width}x${p.height}`, '6x4');
  assert.deepEqual(at(p, 0, 0), [9, 9, 9, 255]);
  assert.deepEqual(at(p, 3, 2), [10, 10, 0, 255]);
  assert.equal(pad(src, 2).width, 8);
  const dst = blankImage(3, 1, [0, 0, 255, 255]);
  compose(dst, img(2, 1, () => [255, 0, 0, 128]), 1, 0);
  assert.deepEqual(at(dst, 0, 0), [0, 0, 255, 255]);
  const m = at(dst, 1, 0);
  assert.ok(Math.abs(m[0] - 128) <= 1 && Math.abs(m[2] - 127) <= 1 && m[3] === 255, `${m}`);
  const clear = compose(blankImage(1, 1), img(1, 1, () => [10, 20, 30, 255]), 0, 0, 0.5);
  assert.deepEqual(at(clear, 0, 0), [10, 20, 30, 128]);
});

test('pixels: blur keeps the total; distances are chamfer px', () => {
  const W = 21, H = 21, a = new Float32Array(W * H); a[10 * W + 10] = 1;
  blurMask(a, W, H, 2);
  assert.ok(Math.abs(a.reduce((s, v) => s + v, 0) - 1) < 1e-5);
  assert.ok(a[10 * W + 10] > a[10 * W + 12] && a[10 * W + 12] > 0);
  const m = new Float32Array(W * H);
  for (let y = 5; y < 16; y++) for (let x = 5; x < 16; x++) m[y * W + x] = 1;
  const d = insideDistance(m, W, H);
  assert.equal(d[0], 0); assert.equal(d[5 * W + 10], 1); assert.equal(d[10 * W + 10], 6);
  const full = insideDistance(new Float32Array(9).fill(1), 3, 3);
  assert.equal(full[0], 1, 'the image border counts as outside'); assert.equal(full[4], 2);
  assert.equal(insideDistance(new Float32Array(9).fill(1), 3, 3, false)[4], 1e9, 'no outside anywhere');
  const s = signedDistance(m, W, H);
  assert.equal(s[10 * W + 10], 5.5); assert.equal(s[5 * W + 10], 0.5); assert.equal(s[4 * W + 10], -0.5); assert.equal(s[0 * W + 10], -4.5);
});
