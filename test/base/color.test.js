import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { run } from './digest.js';
import * as base from '../../src/base/color.js';
import * as old from '../../src/color.js';
import { colorCases } from './cases/color.js';
const EXPECTED = JSON.parse(fs.readFileSync(new URL('./expected.json', import.meta.url), 'utf8'));

for (const [k, fn] of Object.entries(colorCases(base))) test(`colour: ${k}`, () => assert.equal(run(fn), EXPECTED.color[k]));
test('colour: every export is covered and the old path re-exports the same functions', () => {
  assert.deepEqual(Object.keys(old).sort(), Object.keys(base).sort());
  for (const k of Object.keys(base)) assert.equal(old[k], base[k], k);
  const covered = new Set(Object.keys(colorCases(base)).map((k) => k.replace(/^(parse|make).*/, (m, p) => (p === 'parse' ? 'parseColor' : 'makeRamp'))));
  for (const k of Object.keys(base)) assert.ok(covered.has(k), `no case for ${k}`);
});