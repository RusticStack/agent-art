import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { run } from './digest.js';
import { digest } from './digest.js';
import * as base from '../../src/base/layers.js';
import * as doc from '../../src/doc.js';
import { layerFixture } from './cases/raster.js';
const EXPECTED = JSON.parse(fs.readFileSync(new URL('./expected.json', import.meta.url), 'utf8'));

test('layers: compositeLayers over visibility, opacity and every blend kind', () => {
  const { layers, length } = layerFixture(base.Layer);
  assert.equal(digest(base.compositeLayers(layers, length)), EXPECTED.layers.compositeLayers);
});
test('layers: Layer clone keeps name, visibility, opacity, blend and pixels', () => {
  const { layers } = layerFixture(base.Layer);
  assert.equal(run(() => { const c = layers[1].clone(); return [c.name, c.visible, c.opacity, c.blend, c.data]; }), EXPECTED.layers.clone);
  const c = layers[1].clone();
  c.data[0] = 1;
  assert.notEqual(layers[1].data[0], 1, 'clone copies the pixels');
});
test('layers: the 2D canvas module re-exports the same Layer and compositeLayers', () => {
  assert.equal(doc.Layer, base.Layer);
  assert.equal(doc.compositeLayers, base.compositeLayers);
  assert.deepEqual(Object.keys(base).sort(), ['Layer', 'compositeLayers']);
});