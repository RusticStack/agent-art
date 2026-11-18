// The perf harness's own test, on the `empty` case. Not in the default test run (the file
// name does not end in .test.js). Run: node --test test/perf/harness.check.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { buildFixture, rng } from '../../scripts/perf/fixtures.mjs';
import { loadCases, runOnce, summarize, tableOf, normalize } from '../../scripts/perf/measure.mjs';
import { CORPUS, diffOutputs } from '../../scripts/perf/corpus.mjs';

test('the seeded generator repeats and fixtures start from an empty folder', async () => {
  const a = rng(5), b = rng(5);
  assert.deepEqual([a(), a(), a()], [b(), b(), b()]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'perf-fix-'));
  fs.writeFileSync(path.join(dir, 'stray.txt'), 'x');
  assert.equal(await buildFixture('empty', dir), 0);
  assert.deepEqual(fs.readdirSync(dir), []);
  await assert.rejects(buildFixture('nope', dir), /unknown fixture/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('every case file names a fixture and one way to run', () => {
  for (const c of loadCases()) {
    assert.ok(['empty', 'canvases-200', 'kit', 'hard-store'].includes(c.fixture), c.name);
    assert.ok(Boolean(c.tool) !== Boolean(c.op3d), `${c.name}: tool or op3d, not both`);
  }
});

test('the empty case measures, and its outputs match the corpus', async () => {
  const [c] = loadCases(['empty-model-list']);
  const r1 = await runOnce(c, 0);
  const r2 = await runOnce(c, 1);
  assert.equal(r1.code, 0, r1.stderr_tail);
  for (const k of ['wall_ms', 'peak_rss_mb', 'peak_heap_mb', 'cpu_user_ms', 'cpu_sys_ms', 'free_mb_at_start']) assert.ok(r1[k] > 0, `${k} = ${r1[k]}`);
  if (process.platform === 'win32') {
    assert.ok(r1.tree_sum_own_peak_mb > 0, 'tree working set read');
    assert.ok(typeof r1.gpu_util_peak_pct === 'number' || r1.gpu_util_peak_pct === 'n/a');
  }
  assert.deepEqual(r1.outputs, r2.outputs, 'same input, same outputs');
  const want = JSON.parse(fs.readFileSync(CORPUS, 'utf8')).cases['empty-model-list'];
  assert.deepEqual(diffOutputs(want, r1.outputs), []);
  const s = summarize([r1, r2]);
  assert.equal(s.same_outputs, true);
  assert.match(tableOf([s]), /\| empty-model-list \| yes \|/);
});

test('diffs name the file that changed; replies drop the run folder', () => {
  const a = { reply: 'r', files: { 'x.png': '1' }, removed: [] };
  assert.deepEqual(diffOutputs(a, { reply: 'r', files: { 'x.png': '2', 'y': '3' }, removed: [] }), ['x.png: bytes differ', 'y: new file']);
  assert.equal(normalize('saved C:\\h\\one\\a.png and C:/h/one/b', 'C:\\h\\one'), 'saved <HOME>\\a.png and <HOME>/b');
});
