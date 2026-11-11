// 3D benchmark harness (scripts/bench3d): a scripted subject plays the crate brief through the CLI
// bridge, then prepare / score / report are checked. No LLM involved. The selftest covers the sheet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const scripts = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'bench3d');
const load = (f) => import(pathToFileURL(path.join(scripts, f)).href);

test('bench3d: every brief is valid and prepare writes an identical operating note', async () => {
  const { listBriefs, loadBrief } = await load('common.mjs');
  const { prepareRun } = await load('prepare.mjs');
  const ids = listBriefs();
  assert.deepEqual(ids, ['corridor', 'crate', 'fighter', 'glove', 'rifle', 'terminal']);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aa-bench3d-prep-'));
  try {
    const notes = new Set();
    for (const id of ids) {
      const b = loadBrief(id);
      assert.ok(!/minecraft|halo|star citizen|doom|alien|starfox|x-wing/i.test(b.prompt), `${id}: the prompt names no existing game or ship`);
      const { runDir, prompt } = prepareRun(id, { subject: 'unit', out: tmp });
      assert.ok(prompt.startsWith(`# Task: ${b.title}`));
      assert.ok(fs.existsSync(path.join(runDir, 'run.json')));
      notes.add(prompt.slice(prompt.indexOf('## How to work')).split(runDir.replace(/\\/g, '/')).join('<run>').replace(/[a-z]+-unit-\d{8}t\d{6}z/g, '<id>'));
    }
    assert.equal(notes.size, 1, 'the operating note is the same for every brief');
    assert.throws(() => prepareRun('crate', { subject: 'unit', out: path.join(path.dirname(fileURLToPath(import.meta.url)), 'x') }), /inside the repository/);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('bench3d: scripted crate run is prepared, played, scored and reported', { timeout: 120000 }, async () => {
  const { runSelftest } = await load('selftest.mjs');
  // the sheet render is covered here too: it takes a few seconds
  const s = await runSelftest({ sheet: true });
  try {
    assert.ok(s.result.score > 0);
    assert.ok(s.sheetFile && fs.statSync(s.sheetFile).size > 20000);
  } finally { fs.rmSync(s.tmp, { recursive: true, force: true }); }
});
