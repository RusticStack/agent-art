// The harness's renderer delta (render-spec "Memory gate"): the largest tree working set sampled
// during a sheet call minus the last sample before it, the largest over the run's calls.
// Use: node --test test/perf/renderer-delta.check.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rendererDelta } from '../../scripts/perf/measure.mjs';

const MB = 1048576;
const series = (rows) => rows.map(([t, mb]) => `${t} ${mb * MB}`).join('\n') + '\n';

test('renderer delta: peak inside the call over the last sample before it', () => {
  const s = series([[0, 100], [10, 120], [20, 300], [30, 500], [40, 200], [50, 900]]);
  // the call runs 15..40: base 120 (t 10), peak 500 (t 30); the 900 after the return is outside
  assert.equal(rendererDelta(s, JSON.stringify({ start: 15, end: 40 }) + '\n'), 380);
});

test('renderer delta: the largest over several sheet calls', () => {
  const s = series([[0, 100], [10, 150], [20, 100], [30, 400], [40, 100]]);
  const m = [{ start: 5, end: 12 }, { start: 25, end: 35 }].map((x) => JSON.stringify(x)).join('\n');
  assert.equal(rendererDelta(s, m), 300);
});

test('renderer delta: none without marks or samples', () => {
  assert.equal(rendererDelta('', '{"start":1,"end":2}'), null);
  assert.equal(rendererDelta(series([[0, 1]]), ''), null);
  // no sample before the call
  assert.equal(rendererDelta(series([[10, 1]]), '{"start":5,"end":20}'), null);
});
