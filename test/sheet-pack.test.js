// OPT5b: packImages (typed arrays, no per-pixel arrays) must give the same bytes as the frozen copy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { packImages } from '../src/sheet.js';
import { packImagesRef } from './fixtures/sheet-ref.js';

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

function image(r, w, h, mode) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = (r() * 256) | 0;
    data[i + 1] = (r() * 256) | 0;
    data[i + 2] = (r() * 256) | 0;
    // opaque, transparent, partial alpha, or a mix of all three
    const k = mode === 'mix' ? (r() * 3) | 0 : mode;
    data[i + 3] = k === 0 ? 255 : k === 1 ? 0 : (r() * 256) | 0;
  }
  return { width: w, height: h, data };
}

const LABELS = ['', 'a', 'front', 'A VERY LONG LABEL THAT DOES NOT FIT THE CELL', 'x-y_z 0.5 (1/2) #9 ?!', 'ünïcode'];

test('packImages matches the frozen reference byte for byte', () => {
  const r = rng(7);
  let cases = 0;
  for (let n = 0; n < 60; n++) {
    const count = 1 + ((r() * 7) | 0);
    const items = [];
    for (let i = 0; i < count; i++) {
      const w = 1 + ((r() * 90) | 0), h = 1 + ((r() * 70) | 0);
      const it = { img: image(r, w, h, n % 4 === 3 ? 'mix' : n % 3) };
      if (r() < 0.8) it.label = LABELS[(r() * LABELS.length) | 0] || null;
      if (r() < 0.3) it.sub = LABELS[(r() * LABELS.length) | 0] || null;
      items.push(it);
    }
    const opts = {};
    if (r() < 0.4) opts.cell = 8 + ((r() * 60) | 0); // smaller than some images: exercises the fit
    if (r() < 0.5) opts.columns = 1 + ((r() * count) | 0);
    if (r() < 0.3) opts.labels = false;
    if (r() < 0.4) opts.padding = (r() * 12) | 0;
    if (r() < 0.5) opts.checker = r() < 0.5;
    const a = packImages(items, opts), b = packImagesRef(items, opts);
    assert.deepEqual({ ...a, data: null }, { ...b, data: null }, `case ${n}`);
    assert.ok(Buffer.from(a.data.buffer).equals(Buffer.from(b.data.buffer)), `pixels differ in case ${n} ${JSON.stringify(opts)}`);
    cases++;
  }
  assert.equal(cases, 60);
});

test('packImages: owner-sized sheet (16 frames 520 x 480) and the errors match', () => {
  const r = rng(3);
  const items = Array.from({ length: 16 }, (_, i) => ({ img: image(r, 520, 480, 'mix'), label: `frame ${i}` }));
  const a = packImages(items, { labels: true, checker: false, columns: 3 });
  const b = packImagesRef(items, { labels: true, checker: false, columns: 3 });
  assert.ok(Buffer.from(a.data.buffer).equals(Buffer.from(b.data.buffer)));
  assert.throws(() => packImages([]), /Nothing to put/);
  const huge = [{ img: { width: 5000, height: 5000, data: new Uint8ClampedArray(4) } }];
  assert.throws(() => packImages(huge), (e) => assert.throws(() => packImagesRef(huge), { message: e.message }) ?? true);
});
