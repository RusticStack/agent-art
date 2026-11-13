import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { run } from './digest.js';
import * as base from '../../src/base/numeric.js';
import * as old from '../../src/util.js';
import { numericCases } from './cases/misc.js';
const EXPECTED = JSON.parse(fs.readFileSync(new URL('./expected.json', import.meta.url), 'utf8'));

for (const [k, fn] of Object.entries(numericCases(base))) test(`numeric: ${k}`, () => assert.equal(run(fn), EXPECTED.numeric[k]));
test('numeric: every export is covered and the old path re-exports the same functions', () => {
  assert.deepEqual(Object.keys(old).sort(), Object.keys(base).sort());
  for (const k of Object.keys(base)) assert.equal(old[k], base[k], k);
  for (const k of Object.keys(base)) assert.ok(k in numericCases(base), `no case for ${k}`);
});