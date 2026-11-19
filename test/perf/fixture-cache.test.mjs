// The shared perf fixture cache: one build per key, atomic, a lock that makes a second builder
// wait, a stale lock taken over, a rebuild when a key source changes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cachedFixture, fixtureKey, keySources } from '../../scripts/perf/fixture-cache.mjs';

function withCache(fn) {
  return async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'perf-cache-'));
    const was = process.env.PERF_FIXTURE_CACHE;
    process.env.PERF_FIXTURE_CACHE = dir;
    try { await fn(dir); } finally {
      if (was === undefined) delete process.env.PERF_FIXTURE_CACHE; else process.env.PERF_FIXTURE_CACHE = was;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
}

const slowBuild = (count, ms = 150) => async (tmp) => {
  count.n++;
  fs.mkdirSync(tmp, { recursive: true });
  fs.writeFileSync(path.join(tmp, 'a.txt'), 'half');
  await new Promise((r) => setTimeout(r, ms));
  fs.writeFileSync(path.join(tmp, 'b.txt'), 'done');
};

test('a fixture is built once and reused; the folder appears only when complete', withCache(async (root) => {
  const count = { n: 0 };
  const spec = { name: 'empty', seed: 1 };
  const p = cachedFixture(spec, slowBuild(count));
  await new Promise((r) => setTimeout(r, 50));
  const final = fs.readdirSync(root).filter((f) => !f.includes('.'));
  assert.deepEqual(final, [], 'nothing under the final name while building');
  const dir = await p;
  assert.deepEqual(fs.readdirSync(dir).sort(), ['a.txt', 'b.txt']);
  assert.ok(fs.existsSync(dir + '.json'), 'manifest beside the home');
  assert.equal(await cachedFixture(spec, slowBuild(count)), dir);
  assert.equal(count.n, 1);
  assert.deepEqual(fs.readdirSync(root).filter((f) => /\.(lock|tmp-)/.test(f)), [], 'no lock or temp folder left');
}));

test('two builders at once: the second waits and reuses the first build', withCache(async () => {
  const count = { n: 0 };
  const spec = { name: 'empty', seed: 2 };
  const [a, b] = await Promise.all([cachedFixture(spec, slowBuild(count, 300)), cachedFixture(spec, slowBuild(count, 300))]);
  assert.equal(a, b);
  assert.equal(count.n, 1);
}));

test('a lock left by a process that is gone is taken over', withCache(async (root) => {
  const spec = { name: 'empty', seed: 3 };
  const key = fixtureKey('empty', 3);
  const lock = path.join(root, `empty-3-${key}.lock`);
  fs.mkdirSync(lock, { recursive: true });
  // a pid that cannot be alive
  fs.writeFileSync(path.join(lock, 'owner.json'), JSON.stringify({ pid: 2 ** 31 - 2, host: os.hostname() }));
  const count = { n: 0 };
  const lines = [];
  await cachedFixture(spec, slowBuild(count, 10), (l) => lines.push(l));
  assert.equal(count.n, 1);
  assert.ok(lines.some((l) => l.includes('stale lock')), lines.join('\n'));
}));

test('a failed build leaves no home and no lock', withCache(async (root) => {
  const spec = { name: 'empty', seed: 4 };
  await assert.rejects(cachedFixture(spec, async (tmp) => { fs.mkdirSync(tmp); throw new Error('boom'); }), /boom/);
  assert.deepEqual(fs.readdirSync(root), []);
}));

test('the key follows the seed, the pre calls and the sources; canvases keep a narrow key', () => {
  assert.equal(fixtureKey('canvases-2000', 1), fixtureKey('canvases-2000', 1));
  assert.notEqual(fixtureKey('canvases-2000', 1), fixtureKey('canvases-2000', 2));
  assert.notEqual(fixtureKey('kit', 1), fixtureKey('kit', 1, [{ tool: 'art_list', args: {} }]));
  const narrow = keySources('canvases-2000');
  assert.ok(narrow.includes('src/doc.js') && narrow.includes('src/base') && narrow.includes('scripts/perf/fixtures.mjs'));
  assert.ok(!narrow.includes('src'), 'not every source file');
  assert.ok(keySources('hard-store').includes('src'));
});
