import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { run } from './digest.js';
import * as base from '../../src/base/png.js';
import * as old from '../../src/png.js';
import { pngCases } from './cases/misc.js';
const EXPECTED = JSON.parse(fs.readFileSync(new URL('./expected.json', import.meta.url), 'utf8'));

for (const [k, fn] of Object.entries(pngCases(base))) test(`png: ${k}`, () => assert.equal(run(fn), EXPECTED.png[k]));
test('png: every export is covered and the old path re-exports the same functions', () => {
  assert.deepEqual(Object.keys(old).sort(), Object.keys(base).sort());
  for (const k of Object.keys(base)) assert.equal(old[k], base[k], k);
  for (const k of Object.keys(base)) assert.ok(k in pngCases(base), `no case for ${k}`);
});