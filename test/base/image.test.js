// Contract of the picture codecs in base: PNG 8 / 16 bit, JPEG (baseline, progressive), lossless WebP, one reader.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readImage, imageFormat, writePNG, writePNG16, readPNG16, IMAGE_FORMATS } from '../../src/base/image.js';
import { decodeJPEG } from '../../src/base/jpeg.js';
import { decodeWebP, isWebP } from '../../src/base/webp.js';
import { decodePNG, encodePNG } from '../../src/base/png.js';
import { B64, pattern } from './cases/codecs.js';

const bin = (k) => Buffer.from(B64[k], 'base64');

test('image: the format is read from the first bytes', () => {
  assert.equal(imageFormat(bin('base')), 'jpeg');
  assert.equal(imageFormat(bin('ll')), 'webp');
  assert.equal(imageFormat(encodePNG(1, 1, new Uint8ClampedArray(4))), 'png');
  assert.equal(imageFormat(Buffer.from('not an image at all')), null);
  assert.ok(isWebP(bin('lossy')));
  assert.deepEqual(Object.keys(IMAGE_FORMATS), ['png', 'jpeg', 'webp']);
});

test('image: lossless WebP is bit exact; lossy WebP is refused with the fix', () => {
  const src = pattern(), ll = decodeWebP(bin('ll'));
  assert.equal(`${ll.width}x${ll.height}`, '20x12');
  assert.deepEqual(Buffer.from(ll.data), Buffer.from(src.data));
  assert.throws(() => decodeWebP(bin('lossy')), /lossy WebP \(VP8\) is not read/);
});

test('image: baseline and progressive JPEG decode to the same pixels, close to the source', () => {
  const src = pattern(), pj = decodeJPEG(bin('prog')), bj = decodeJPEG(bin('base'));
  assert.equal(`${bj.width}x${bj.height}`, '20x12');
  let maxd = 0, err = 0;
  for (let i = 0; i < pj.data.length; i++) { maxd = Math.max(maxd, Math.abs(pj.data[i] - bj.data[i])); err += Math.abs(bj.data[i] - src.data[i]); }
  assert.ok(maxd <= 1, `progressive vs baseline: ${maxd}`);
  assert.ok(err / bj.data.length < 7, `mean error ${(err / bj.data.length).toFixed(2)}`);
  for (let i = 3; i < bj.data.length; i += 4) assert.equal(bj.data[i], 255);
});

test('image: readImage takes any supported file and names the fix otherwise', () => {
  const src = pattern();
  assert.deepEqual(Buffer.from(readImage(writePNG(src)).data), Buffer.from(src.data));
  assert.equal(readImage(bin('prog')).width, 20);
  assert.equal(readImage(new Uint8Array(bin('ll'))).height, 12);
  assert.throws(() => readImage(Buffer.from('nope')), /not a PNG, JPEG or WebP file .*convert it to PNG first/);
});

test('image: 16-bit PNG keeps every level, in 1 to 4 channels', () => {
  const w = 300, h = 2, rgba = new Uint16Array(w * h * 4);
  for (let i = 0; i < rgba.length; i++) rgba[i] = (i * 2731) % 65536;
  const f = writePNG16(w, h, rgba);
  const back = readPNG16(f);
  assert.equal(back.depth, 16);
  assert.deepEqual(back.data, rgba);
  // the 8-bit reader still opens it (the high byte)
  const d8 = decodePNG(f);
  assert.equal(d8.data[4], rgba[4] >> 8);
  const grey = new Uint16Array([0, 1, 256, 65535, 30000, 12345]);
  const g = readPNG16(writePNG16(3, 2, grey, 1));
  assert.deepEqual([...g.data].filter((_, i) => i % 4 === 0), [...grey]);
  assert.ok([...g.data].filter((_, i) => i % 4 === 3).every((a) => a === 65535));
  const ga = readPNG16(writePNG16(1, 1, new Uint16Array([500, 40000]), 2));
  assert.deepEqual([...ga.data], [500, 500, 500, 40000]);
  const rgb = readPNG16(writePNG16(1, 1, new Uint16Array([1, 2, 3]), 3));
  assert.deepEqual([...rgb.data], [1, 2, 3, 65535]);
  assert.throws(() => writePNG16(2, 2, new Uint16Array(3)), /data has 3 values, expected 16/);
  assert.throws(() => writePNG16(1, 1, new Uint16Array(5), 5), /channels must be 1, 2, 3 or 4/);
});

test('image: readPNG16 scales 8-bit files exactly', () => {
  const src = pattern(), r = readPNG16(writePNG(src));
  assert.equal(r.depth, 8);
  for (let i = 0; i < src.data.length; i++) assert.equal(r.data[i], src.data[i] * 257);
  assert.throws(() => readPNG16(bin('base')), /not a PNG/);
});
