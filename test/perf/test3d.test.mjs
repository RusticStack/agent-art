// scripts/test3d.mjs: which files run together, in what order, within what memory budget.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collect, plan, budgetMb, canStart, CLASSES, SOLO, LOOK_CHUNK, LOOK_JOBS } from '../../scripts/test3d.mjs';

test('the look folder runs in shared chunks; files in SOLO and other folders run alone', () => {
  const files = collect(['test/3d/look', 'test/3d/doc']);
  const jobs = plan(files);
  const shared = jobs.filter((j) => j.shared);
  const look = shared.flatMap((j) => j.files);
  assert.equal(shared.length, Math.ceil(look.length / LOOK_CHUNK));
  assert.ok(shared.every((j) => j.files.length <= LOOK_CHUNK) && look.every((f) => f.startsWith('test/3d/look/')));
  assert.equal(plan(files, 100).filter((j) => j.shared).length, 1, 'one chunk when it is big enough');
  for (const s of SOLO) assert.ok(!look.includes(s) && jobs.some((j) => j.name === s), s);
  assert.equal(jobs.reduce((n, j) => n + j.files.length, 0), files.length, 'every file once');
  assert.deepEqual(jobs.map((j) => j.mb), [...jobs.map((j) => j.mb)].sort((a, b) => b - a), 'heaviest first');
  assert.ok(jobs.filter((j) => j.files[0].startsWith('test/3d/doc/')).every((j) => j.mb === CLASSES.doc));
});

test('one look file alone is a plain job; a single file path is kept', () => {
  const jobs = plan(collect(['test/3d/look/hard-key.test.ts']));
  assert.deepEqual(jobs.map((j) => [j.name, j.shared]), [['test/3d/look/hard-key.test.ts', false]]);
  assert.throws(() => collect(['test/3d/nope']), /no such file/);
});

test('the budget is the stated one, else a share of free memory', () => {
  assert.equal(budgetMb(3000), 3000);
  assert.ok(budgetMb() >= 1024);
});

test('at most LOOK_JOBS look chunks run at once; other jobs are not held by it', () => {
  const look = { shared: true, mb: 500 };
  const other = { shared: false, mb: 500 };
  const at = { running: LOOK_JOBS, used: 0, looks: LOOK_JOBS, budget: 1e6, free: 1e6 };
  assert.equal(canStart(look, at), false);
  assert.equal(canStart(other, at), true);
  assert.equal(canStart(look, { ...at, looks: LOOK_JOBS - 1 }), true);
  assert.equal(canStart(look, { ...at, looks: 2, lookJobs: 3 }), true);
  assert.equal(canStart(other, { running: 0, used: 0, looks: 0, budget: 1, free: 0 }), true, 'nothing runs: starts');
});
