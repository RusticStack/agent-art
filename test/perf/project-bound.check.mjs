// Project folders, measured (OPT18 plan, A6): a bound call in a 20-canvas store beside the
// 2000-canvas flat home of `canvases-2000` opens zero files of the flat home; the same call unbound
// reads the flat home. Uses the shared fixture cache (the canvases-2000 home takes long to build the
// first time for a source tree). Not in the default run: node --test test/perf/project-bound.check.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadCases, runOnce } from '../../scripts/perf/measure.mjs';
import { CORPUS, diffOutputs } from '../../scripts/perf/corpus.mjs';

const corpus = () => JSON.parse(fs.readFileSync(CORPUS, 'utf8')).cases;

test('canvases-2000: a bound call opens zero files of the flat home', { timeout: 120 * 60_000 }, async () => {
  const bound = {};
  for (const name of ['canvases2000-list-bound', 'canvases2000-model-list-bound']) {
    const r = bound[name] = await runOnce(loadCases([name])[0], 0);
    assert.equal(r.code, 0, r.stderr_tail);
    assert.equal(r.opens_flat, 0, `${name}: flat-home opens`);
    assert.ok(r.opens_store > 0, `${name}: the store is read (${r.opens_store} opens)`);
    assert.deepEqual(diffOutputs(corpus()[name], r.outputs), [], `${name}: corpus`);
  }
  const unbound = await runOnce(loadCases(['canvases2000-list'])[0], 0);
  assert.equal(unbound.code, 0, unbound.stderr_tail);
  assert.ok(unbound.opens_flat > 0, `unbound reads the flat home (${unbound.opens_flat} opens)`);
  assert.equal(unbound.opens_store, 0);
  assert.notEqual(bound['canvases2000-list-bound'].outputs.reply, unbound.outputs.reply, 'the store lists its own canvases');
});
