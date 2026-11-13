import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { run } from './digest.js';
import * as base from '../../src/base/fonts.js';
import * as old from '../../src/fonts.js';
import { textWidth as docTextWidth } from '../../src/doc.js';
import { fontCases } from './cases/misc.js';
const EXPECTED = JSON.parse(fs.readFileSync(new URL('./expected.json', import.meta.url), 'utf8'));

const cases = { ...fontCases(base), textWidth: () => [base.textWidth('Hello', 1, 1), base.textWidth('ABé', 2, 0, '5x7'), base.textWidth('', 1, 1)] };
for (const [k, fn] of Object.entries(cases)) test(`fonts: ${k}`, () => assert.equal(run(fn), EXPECTED.fonts[k]));
test('fonts: every export is covered and the old paths re-export the same functions', () => {
  for (const k of Object.keys(old)) assert.equal(old[k], base[k], k);
  assert.deepEqual(Object.keys(old).sort(), ['FONT', 'FONTS', 'FONT_H', 'getFont']);
  assert.equal(docTextWidth, base.textWidth);
  for (const k of Object.keys(base)) assert.ok(k in cases, `no case for ${k}`);
});