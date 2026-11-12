// INT3: RL1's /stage code (set, light rig: preview set / light / match / presentation) stays out of what the headless
// preview page loads up front; scripts/check-ui-build.js fails the build if a stage chunk joins the page's static imports.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { previewLoad, PREVIEW_LAZY } from '../scripts/check-ui-build.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

test('previewLoad: the static import closure of page.js is initial; dynamic import() chunks are lazy', () => {
  const files = {
    'page.js': 'export*from"./page-a.js";',
    'page-a.js': 'import { t } from "./three.core-x.js";import"./state-s.js";const s=()=>import("./stage-z.js");',
    'three.core-x.js': 'export const t=1;',
    'state-s.js': '',
    'stage-z.js': 'import { t } from "./three.core-x.js";',
  };
  const p = previewLoad(files);
  assert.deepEqual(p.initial, ['page-a.js', 'page.js', 'state-s.js', 'three.core-x.js']);
  assert.deepEqual(p.lazy, ['stage-z.js']);
  assert.ok(PREVIEW_LAZY.some((re) => re.test('stage-z.js')));
  files['page-a.js'] = 'import "./stage-z.js";';
  assert.ok(previewLoad(files).initial.includes('stage-z.js'), 'a static import is caught');
});

test('the built preview bundle (when present) keeps the stage chunk lazy', (t) => {
  const dir = path.join(ROOT, 'dist', 'preview');
  if (!fs.existsSync(path.join(dir, 'page.js'))) { t.skip('dist/preview not built (npm run build:ui)'); return; }
  const files = Object.fromEntries(fs.readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')]));
  const p = previewLoad(files);
  assert.ok(p.lazy.some((f) => /^stage-/.test(f)), `a lazy stage chunk: ${p.lazy}`);
  assert.ok(!p.initial.some((f) => /^stage-/.test(f)), `initial: ${p.initial}`);
});
