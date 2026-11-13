import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { run } from './digest.js';
import * as base from '../../src/base/compact.js';
import * as old from '../../src/compact.js';
import { compactCases } from './cases/misc.js';
const EXPECTED = JSON.parse(fs.readFileSync(new URL('./expected.json', import.meta.url), 'utf8'));

for (const [k, fn] of Object.entries(compactCases(base))) test(`compact replies: ${k}`, () => assert.equal(run(fn), EXPECTED.compact[k]));
test('compact replies: every export is covered and the old path re-exports the same functions', () => {
  assert.deepEqual(Object.keys(old).sort(), Object.keys(base).sort());
  for (const k of Object.keys(base)) assert.equal(old[k], base[k], k);
  const names = Object.keys(compactCases(base)).join(' ');
  for (const k of Object.keys(base)) assert.ok(names.includes(k), `no case for ${k}`);
});