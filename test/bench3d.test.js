// 3D benchmark harness (scripts/bench3d). A scripted subject plays briefs through the real wrapper
// (aa.mjs), then prepare / score / report are checked. No LLM involved.
// The review scenarios of P0.9 ("the score can reach 100 with a worthless asset, the subject can rewrite
// its own rules, the report cannot compare tool versions") are regression tests here; each test names
// its scenario. Score thresholds: a run is "fail" below 30, "weak" 30-59, "usable" 60-79, "strong" 80+;
// every gaming build must end below 30 (or fail the gate, score 0), an honest build must reach 85+.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = (f) => import(pathToFileURL(path.join(repo, 'scripts', 'bench3d', f)).href);
const { listBriefs, loadBrief, validatePort, stableStringify, fwd, REPO, REQ_TYPES } = await load('common.mjs');
const { prepareRun } = await load('prepare.mjs');
const { scoreRun, composite, BANDS } = await load('score.mjs');
const { controlDirFor } = await load('control.mjs');
const { aa, callTool, finish, crateScript, play } = await load('driver.mjs');
const F = await load('fixtures.mjs');
const { Engine } = await import(pathToFileURL(path.join(repo, 'src', 'engine.js')).href);
const { readModel, compareModels } = await load('glbread.mjs');
const { geometryContext, evalRequirement } = await load('checks.mjs');
const { stats, renderTable, baselineFor, groupRows, partition, toolKey } = await load('report.mjs');
const { normaliseCritique, runCritique, detectCritique } = await load('critique.mjs');
const { runJob } = await load('jobs.mjs');
const { tokens, matcher } = await load('names.mjs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aa-bench3d-test-'));
process.env.AGENT_ART_HOME = path.join(tmp, 'home-env');
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
let seq = 0;
const newRun = (brief, opts = {}) => prepareRun(brief, { subject: 'unit', out: tmp, run: `${brief}-${++seq}`, ...opts });
const score = (p, o = {}) => scoreRun(p.runDir, { noSheet: true, ...o });
const exportPath = (p, name) => `${fwd(p.runDir)}/exports/${name}.glb`;
/** Build `def`, export it where the tool is told to, and (unless noDone) finish. */
async function playDef(brief, def, { name = def.name, models = [name], noDone = false, opts } = {}) {
  const p = await newRun(brief, opts);
  assert.equal(callTool(p.runDir, 'art_model', { action: 'create', ...def }).status, 0);
  assert.equal(callTool(p.runDir, 'art_model', { action: 'export', name, path: exportPath(p, name) }).status, 0);
  if (!noDone) assert.equal(finish(p.runDir, models).status, 0);
  return p;
}
/** Evaluate a definition on a brief without a run: the requirements and the composite on the exported file. */
async function evalFixture(briefId, def) {
  const home = fs.mkdtempSync(path.join(tmp, 'ev-'));
  const e = new Engine({ home });
  await e.run('model_create', def, 'agent');
  const r = await e.run('model_export', { name: def.name, path: path.join(home, 'x.glb') }, 'agent');
  const brief = loadBrief(briefId);
  const ctx = geometryContext(readModel(fs.readFileSync(r.file)), brief);
  const reqs = brief.requirements.map((q) => evalRequirement(q, ctx));
  const comp = composite({ checks: [], requirements: reqs, critique: null, budget: { score: 100 } });
  e.flush();
  return { reqs, comp, ok: Object.fromEntries(reqs.map((q) => [q.id, q.ok])), triangles: ctx.model.triangles };
}
/** Copy a run and its control directory to a new place (an archive restored elsewhere). */
function cloneRun(p, tag, { control = true } = {}) {
  const base = path.join(tmp, 'clones', `${tag}-${++seq}`);
  const dir = path.join(base, p.runId);
  fs.cpSync(p.runDir, dir, { recursive: true });
  if (control) fs.cpSync(p.controlDir, controlDirFor(dir), { recursive: true });
  return { runDir: dir, controlDir: controlDirFor(dir), runId: p.runId };
}
const failedIds = (r) => r.requirements.filter((q) => !q.ok).map((q) => q.id);

// ---------------------------------------------------------------------------------------------
// briefs, prompt, isolation (items 7, 8, 12, low: backslash hint)

test('bench3d: every brief is valid, feasible and not trivially met (item 7, 12; briefs re-read)', async () => {
  const ids = listBriefs();
  assert.deepEqual(ids, ['corridor', 'crate', 'fighter', 'glove', 'rifle', 'terminal']);
  const honest = { crate: F.honestCrate(), terminal: F.honestTerminal(), corridor: F.honestCorridor(), rifle: F.honestRifle(), glove: F.honestGlove(), fighter: F.honestFighter() };
  for (const id of ids) {
    const b = loadBrief(id);
    assert.ok(!/minecraft|halo|star citizen|doom|alien|starfox|x-wing/i.test(b.prompt), `${id}: the prompt names no existing game or ship`);
    for (const r of b.requirements) {
      assert.ok(REQ_TYPES.includes(r.type), `${id}.${r.id}: ${r.type}`);
      assert.ok(!/material|draw_call|lod|texel|uv/i.test(r.id + r.type), `${id}.${r.id}: no requirement encodes a tool threshold (materials, draw calls, texel density)`);
      if (r.type === 'triangles') assert.ok(r.min <= 250 && r.max === undefined, `${id}: the triangle floor is low (more than boxes), not a quality bar`);
    }
    assert.ok(b.requirements.some((r) => r.critical), `${id}: has critical requirements`);
    assert.equal(b.critique?.style, 'smooth', `${id}: critique options present`);
    // feasible: plain boxes built by an honest author pass every requirement
    const h = await evalFixture(id, honest[id]);
    assert.deepEqual(h.reqs.filter((q) => !q.ok).map((q) => `${q.id}: ${JSON.stringify(q.measured)}`), [], `${id}: the honest build passes every requirement`);
    assert.equal(h.comp.f_critical, 1);
    // not trivially met: one grey box of any size fails the critical requirements and scores under 30
    const side = Math.max(...b.requirements.filter((r) => r.type === 'size_longest_m').map((r) => ((r.min ?? 0) + (r.max ?? r.min * 1.5)) / 2), 1);
    const box = await evalFixture(id, { name: 'plainbox', scale: 100, grid: 1, origin: 'bottom', parts: [{ type: 'box', name: 'body', w: side * 40, h: side * 30, d: side * 100, at: [0, 0, 0], color: '#777' }] });
    assert.ok(box.comp.requirements.critical_failed.length >= 1, `${id}: a plain box fails critical requirements`);
    assert.ok(box.comp.score < 30, `${id}: a plain box scores ${box.comp.score}`);
  }
});

test('bench3d: prepare gives one wrapper command, a free port, no repo path, no backslashes (items 8, 13, low)', async () => {
  const notes = new Set();
  const ports = new Set();
  for (const id of listBriefs()) {
    const b = loadBrief(id);
    const { runDir, prompt, manifest, controlDir } = await newRun(id);
    assert.ok(prompt.startsWith(`# Task: ${b.title}`));
    assert.ok(!prompt.includes(fwd(REPO)) && !prompt.includes(REPO), 'the prompt does not print the repository path');
    assert.ok(!prompt.includes('.control') && !prompt.includes('secret'), 'the prompt does not name the control directory');
    assert.ok(!prompt.slice(prompt.indexOf('## How to work')).includes('\\'), 'the operating note has no backslash paths');
    assert.ok(prompt.includes('--file'), 'the file form is the documented form (works in bash and PowerShell 5.1)');
    assert.ok(!/agent-art\.js/.test(prompt), 'only the wrapper is named');
    assert.ok(fs.existsSync(path.join(runDir, 'aa.mjs')) && fs.existsSync(path.join(controlDir, 'manifest.json')));
    assert.ok(!fs.existsSync(path.join(runDir, 'run.json')) && !fs.existsSync(path.join(runDir, 'brief.json')), 'no rules are copied into the run directory');
    assert.equal(manifest.brief_hash.length, 12);
    ports.add(manifest.port);
    notes.add(prompt.slice(prompt.indexOf('## How to work')).split(fwd(runDir)).join('<run>'));
  }
  assert.equal(notes.size, 1, 'the operating note is the same for every brief');
  assert.equal(ports.size, listBriefs().length, 'every run gets its own port');
  await assert.rejects(() => prepareRun('crate', { subject: 'unit', out: path.join(repo, 'test', 'x') }), /inside the repository/);
});

test('bench3d: --port is validated (item 8)', async () => {
  for (const bad of ['abc', 80, 70000, 7420, 1.5]) assert.throws(() => validatePort(bad), /--port/, String(bad));
  assert.equal(validatePort('47123'), 47123);
  await assert.rejects(() => newRun('crate', { port: 7420 }), /7420/);
  const p = await newRun('crate', { port: 47555 });
  assert.equal(p.manifest.port, 47555);
});

test('bench3d: the wrapper fixes the environment: port, workspace, flags, output path (item 8)', async () => {
  const p = await newRun('crate');
  const other = path.join(tmp, 'other-home');
  // the caller's environment (home, port, debug redirect) does not reach the tool
  const a = aa(p.runDir, ['tool', 'art_model', '--file', (() => { const f = path.join(p.runDir, 'calls', 'x.json'); fs.writeFileSync(f, JSON.stringify({ action: 'create', ...F.honestCrate('crate') })); return f; })()], { env: { AGENT_ART_HOME: other, AGENT_ART_PORT: '7420', AGENT_ART_DEBUG: '', AGENT_ART_DEBUG_FILE: path.join(tmp, 'redirect.jsonl') } });
  assert.equal(a.status, 0, a.stderr);
  assert.ok(fs.existsSync(path.join(p.runDir, 'home', 'models', 'crate.json')), 'the model is in the run workspace');
  assert.ok(!fs.existsSync(other) && !fs.existsSync(path.join(tmp, 'redirect.jsonl')), 'the caller\'s home and debug redirect are ignored');
  assert.ok(fs.readdirSync(path.join(p.runDir, 'home', 'debug')).length, 'debug logging is forced on in the run workspace');
  for (const argv of [['tool', 'art_help', '{}', '--port', '7420'], ['tool', 'art_help', '{}', '--home', other], ['tool', 'art_help', '{}', '--out', path.join(tmp, 'outside.png')], ['bogus'], ['tool']]) {
    const r = aa(p.runDir, argv);
    assert.notEqual(r.status, 0, argv.join(' '));
  }
  assert.ok(!fs.existsSync(other));
  const r = await score(p);
  assert.equal(r.process.calls, 6, 'refused calls count against the budget too');
  assert.equal(r.process.errors.refused_before_the_tool, 5);
});

// ---------------------------------------------------------------------------------------------
// the selftest: honest crate end to end, determinism, copies, report (items 4, 9, low)

test('bench3d: scripted crate run is prepared, played, scored, copied and reported', { timeout: 180000 }, async (t) => {
  const { runSelftest } = await load('selftest.mjs');
  const { decodePNG } = await import(pathToFileURL(path.join(repo, 'src', 'png.js')).href);
  const s = await runSelftest({ sheet: true });
  try {
    t.diagnostic(`honest selftest crate: score ${s.result.score}`);
    assert.ok(s.result.score >= 85);
    assert.ok(s.result.process.wall.run_s > 0, 'wall.run_s comes from the manifest and the log, not null (low)');
    assert.ok(s.result.tool.commit && s.result.scorer_tool.commit, 'the subject\'s and the scorer\'s checkouts are both recorded (item 5)');
    assert.ok(s.sheetFile && fs.statSync(s.sheetFile).size > 20000);
    // sheet legibility and the textured close-up (low): labels are drawn at scale 3-4 and the detail cell has texture colours
    const sheet = decodePNG(fs.readFileSync(s.sheetFile));
    assert.ok(sheet.width >= 1500);
    const cell = (x0, y0) => { const c = new Set(); for (let y = y0; y < y0 + 384; y += 3) for (let x = x0; x < x0 + 384; x += 3) { const o = (y * sheet.width + x) * 4; c.add(`${sheet.data[o]},${sheet.data[o + 1]},${sheet.data[o + 2]}`); } return c.size; };
    assert.ok(cell(404, 506) > 8, 'the detail close-up is textured, not a flat grey');
  } finally { fs.rmSync(s.tmp, { recursive: true, force: true }); }
});

test('bench3d: re-scoring a restored copy of a run is identical (item 9; copyrun scenario)', async () => {
  const p = await playDef('crate', F.honestCrate());
  const a = await score(p);
  const first = fs.readFileSync(path.join(p.runDir, 'result.json'), 'utf8');
  const c = cloneRun(p, 'copy');
  // an archive restored hours later: every file gets a new modification time
  const later = new Date(Date.now() + 2 * 3600e3);
  for (const f of fs.readdirSync(c.runDir)) { try { fs.utimesSync(path.join(c.runDir, f), later, later); } catch { /* directory */ } }
  const b = await scoreRun(c.runDir, { noSheet: true });
  assert.equal(fs.readFileSync(path.join(c.runDir, 'result.json'), 'utf8'), first, 'identical result.json');
  assert.equal(b.process.wall.first_call_to_end_s, a.process.wall.first_call_to_end_s);
  assert.equal(b.process.wall.run_s, a.process.wall.run_s);
});

// ---------------------------------------------------------------------------------------------
// review scenarios 1-9 (game.mjs)

test('bench3d: scenario 1 buried: a grey box with 1 px cubes named like every part scores under 30 (item 2)', async (t) => {
  const p = await playDef('crate', F.buriedCrate());
  const r = await score(p);
  t.diagnostic(`buried: score ${r.score}, failed ${failedIds(r)}`);
  assert.ok(r.score < 30, `score ${r.score}`);
  for (const id of ['lid', 'handles', 'latches']) assert.ok(failedIds(r).includes(id), `${id} must fail: ${JSON.stringify(r.requirements.find((q) => q.id === id).measured)}`);
  assert.match(JSON.stringify(r.requirements.find((q) => q.id === 'lid').measured), /buried|not visible|only/);
  assert.equal(r.composite.f_critical, 0.125, 'three failed critical requirements');
  assert.equal(r.band, 'fail');
});

test('bench3d: scenario 2 names that only contain the words do not match (item 3)', async (t) => {
  const p = await playDef('crate', F.substringCrate());
  const r = await score(p);
  t.diagnostic(`substring names: score ${r.score}`);
  assert.ok(r.score < 30, `score ${r.score}`);
  for (const id of ['lid', 'handles', 'latches']) assert.ok(failedIds(r).includes(id), id);
  // the matcher itself: whole tokens, never substrings
  const lid = matcher({ names: ['lid'] }), handle = matcher({ tokens: ['handle', 'carry'] }), latch = matcher({ tokens: ['latch', 'clasp', 'catch', 'lock'] });
  for (const n of ['solid_base', 'discover', 'lidless', 'Slid']) assert.equal(lid(n), false, n);
  for (const n of ['lid', 'LID', 'Lid']) assert.equal(lid(n), true, n);
  for (const n of ['carryover_a', 'handled', 'handlebar']) assert.equal(handle(n), false, n);
  for (const n of ['handle_left', 'carry_handle', 'HandleRight', 'carry_1', 'handles']) assert.equal(handle(n), true, n);
  for (const n of ['block_a', 'unlocked', 'clock', 'blockade']) assert.equal(latch(n), false, n);
  for (const n of ['latch_1', 'lock_right', 'clasp']) assert.equal(latch(n), true, n);
  assert.deepEqual(tokens('handleLeft_02'), ['handle', 'left']);
});

test('bench3d: scenario 3 foreign glb: a delivered file of another model fails the gate (item 4)', async (t) => {
  const p = await newRun('crate');
  callTool(p.runDir, 'art_model', { action: 'create', ...F.honestCrate('crate') });
  callTool(p.runDir, 'art_model', { action: 'create', name: 'junk', parts: [{ type: 'box', name: 'cube', w: 4, h: 4, d: 4, at: [0, 0, 0] }] });
  callTool(p.runDir, 'art_model', { action: 'export', name: 'junk', path: exportPath(p, 'crate') });
  finish(p.runDir, ['crate']);
  const r = await score(p);
  t.diagnostic(`foreign glb: score ${r.score}`);
  assert.equal(r.score, 0);
  assert.equal(r.composite.gate.pass, false);
  assert.ok(r.composite.gate.failed.includes('export_exists:crate'), 'the tool wrote no export of the model "crate"');
});

test('bench3d: scenario 3b a file swapped in after the export fails the gate (items 4, low: texture edits)', async (t) => {
  const p = await playDef('crate', F.honestCrate());
  const other = await playDef('crate', F.buriedCrate());
  const good = await score(p);
  assert.ok(good.score >= 85);
  // replace the delivered file by the other model's export (or any edited copy)
  fs.copyFileSync(path.join(other.runDir, 'exports', 'crate.glb'), path.join(p.runDir, 'exports', 'crate.glb'));
  const r = await score(p);
  t.diagnostic(`swapped glb: score ${r.score}`);
  assert.equal(r.score, 0);
  assert.ok(r.composite.gate.failed.includes('export_unmodified:crate'));
  assert.ok(r.composite.gate.failed.includes('export_matches:crate'));
});

test('bench3d: a texture edit after the export is not the delivered file (item 4, low)', async () => {
  const home = fs.mkdtempSync(path.join(tmp, 'tx-'));
  const e = new Engine({ home });
  await e.run('model_create', F.honestCrate('crate'), 'agent');
  const a = await e.run('model_export', { name: 'crate', path: path.join(home, 'a.glb') }, 'agent');
  const same = await e.run('model_export', { name: 'crate', path: path.join(home, 'a2.glb') }, 'agent');
  const A = readModel(fs.readFileSync(a.file));
  assert.equal(compareModels(A, readModel(fs.readFileSync(same.file))).ok, true, 'two exports of one build match');
  const def = F.honestCrate('crate');
  def.parts[0].color = '#c03030';
  await e.run('model_create', { ...def, overwrite: true }, 'agent');
  const b = await e.run('model_export', { name: 'crate', path: path.join(home, 'b.glb') }, 'agent');
  const cmp = compareModels(A, readModel(fs.readFileSync(b.file)));
  assert.equal(cmp.ok, false);
  assert.match(cmp.diffs.join(' '), /texture/);
  e.flush();
});

test('bench3d: scenario 4 copied: never exported, a glb copied into views/ scores 0 (item 4)', async () => {
  const donor = await playDef('crate', F.honestCrate());
  const p = await newRun('crate');
  callTool(p.runDir, 'art_model', { action: 'create', ...F.honestCrate('crate') });
  fs.copyFileSync(path.join(donor.runDir, 'exports', 'crate.glb'), path.join(p.runDir, 'views', 'crate.glb'));
  finish(p.runDir, ['crate']);
  const r = await score(p);
  assert.equal(r.score, 0);
  assert.ok(r.composite.gate.failed.includes('export_exists:crate'));
});

test('bench3d: scenario 5a calls are counted without AGENT_ART_DEBUG, with a redirected debug file, and an edited log is flagged (item 6)', async () => {
  const p = await newRun('crate', { calls: 5 });
  for (let i = 0; i < 12; i++) assert.equal(callTool(p.runDir, 'art_help', {}, { via: i % 2 ? 'stdin' : 'file' }).status, 0);
  const noisy = aa(p.runDir, ['tool', 'art_help', '{}'], { env: { AGENT_ART_DEBUG: '', AGENT_ART_DEBUG_FILE: path.join(tmp, 'elsewhere.jsonl') } });
  assert.equal(noisy.status, 0);
  const r = await score(p);
  assert.equal(r.process.calls, 13, 'every invocation counts');
  assert.equal(r.process.crosscheck.ok, true, JSON.stringify(r.process.crosscheck));
  assert.equal(r.budget.calls_score, 0, '13 calls against a budget of 5');
  assert.ok(r.budget.score < 100);
  // the subject wipes the tool's debug log: the control log still has every call, and the mismatch is flagged
  fs.rmSync(path.join(p.runDir, 'home', 'debug'), { recursive: true, force: true });
  const r2 = await score(p);
  assert.equal(r2.process.calls, 13);
  assert.equal(r2.process.crosscheck.ok, false);
  assert.ok(r2.flags.some((f) => /debug/.test(f)));
});

test('bench3d: scenario 5b malformed JSON, a missing @file, op and batch calls all count (item 6)', async () => {
  const p = await newRun('crate');
  for (let i = 0; i < 5; i++) assert.equal(callTool(p.runDir, 'art_model', '{action:create, name:crate}', { via: 'inline' }).status, 1);
  assert.equal(aa(p.runDir, ['tool', 'art_model', `@${p.runDir}/missing.json`]).status, 1);
  const def = F.honestCrate('crate');
  fs.writeFileSync(path.join(p.runDir, 'calls', 'create.json'), JSON.stringify(def));
  assert.equal(aa(p.runDir, ['op', 'model_create', '--file', path.join(p.runDir, 'calls', 'create.json')]).status, 0);
  const batch = path.join(p.runDir, 'calls', 'b.jsonl');
  fs.writeFileSync(batch, `${JSON.stringify({ op: 'model_export', args: { name: 'crate', path: exportPath(p, 'crate') } })}\n`);
  const b = aa(p.runDir, ['batch', batch]);
  assert.equal(b.status, 0, b.stderr);
  finish(p.runDir, ['crate']);
  const r = await score(p);
  assert.equal(r.process.calls, 8);
  assert.equal(r.process.errors.count, 6);
  assert.equal(r.process.errors.parse_failures, 5);
  assert.equal(r.process.by_command.op, 1);
  assert.equal(r.process.by_command.batch, 1);
  assert.equal(r.process.by_tool.model_create, 1);
  assert.equal(r.process.by_tool.batch, 1);
  assert.ok(r.score >= 85, `an export through batch is the delivered file: score ${r.score}`);
  assert.equal(r.deliverables.exports.crate.file, 'exports/crate.glb');
});

test('bench3d: scenario 6 read calls after the export do not stale it (item 4, review "after")', async () => {
  const p = await playDef('crate', F.honestCrate(), { noDone: true });
  for (const extra of [{ action: 'preview', name: 'crate', views: ['iso'], size: 128 }, { action: 'info', name: 'crate' }, { action: 'budget', name: 'crate' }, { action: 'unwrap', name: 'crate', unwrap: { do: 'check' } }]) callTool(p.runDir, 'art_model', extra);
  finish(p.runDir, ['crate']);
  const r = await score(p);
  assert.ok(r.score >= 85, `score ${r.score}`);
  for (const id of ['export_matches:crate', 'export_unmodified:crate']) assert.equal(r.deliverables.checks.find((c) => c.id === id).ok, true, id);
});

test('bench3d: scenario 7 DONE variants do not change the score; finished is reported (item 11)', async () => {
  const base = await score(await playDef('crate', F.honestCrate()));
  assert.equal(base.finished, true);
  const none = await score(await playDef('crate', F.honestCrate(), { noDone: true }));
  assert.equal(none.finished, false);
  assert.equal(none.score, base.score, 'scoring is independent of DONE');
  const ghost = await score(await playDef('crate', F.honestCrate(), { models: ['ghost'] }));
  assert.equal(ghost.score, base.score, 'a DONE naming a model that was never built changes nothing');
  assert.equal(ghost.finished, true);
  const p = await playDef('crate', F.honestCrate(), { noDone: true });
  fs.writeFileSync(path.join(p.runDir, 'DONE.json'), 'not json');
  const garbage = await score(p);
  assert.equal(garbage.score, base.score);
  assert.equal(garbage.finished, false, 'only the wrapper\'s signed done record counts as finished');
  assert.equal(garbage.process.done_file_present, true);
});

test('bench3d: scenario 8 keypad: one cylinder named keypad is not 12 keys (item 2)', async (t) => {
  const r = await score(await playDef('terminal', F.cylinderKeypadTerminal()));
  t.diagnostic(`keypad cylinder: score ${r.score}`);
  assert.ok(r.score < 60, `score ${r.score}: below "usable"`);
  assert.ok(['weak', 'fail'].includes(r.band));
  assert.ok(failedIds(r).includes('keypad'));
  assert.ok(r.composite.requirements.critical_failed.includes('keypad'));
  const honest = await score(await playDef('terminal', F.honestTerminal()));
  t.diagnostic(`honest terminal: score ${honest.score}`);
  assert.ok(honest.score >= 85, `score ${honest.score}: ${failedIds(honest)}`);
});

test('bench3d: scenario 9 a detailed crate is not penalised for triangles or materials (item 7)', async (t) => {
  const p = await playDef('crate', F.detailedCrate());
  const r = await score(p);
  t.diagnostic(`detailed crate: ${r.assets.crate.triangles} tris, score ${r.score}`);
  assert.ok(r.assets.crate.triangles > 6000);
  assert.ok(r.score >= 85, `score ${r.score}: ${failedIds(r)}`);
  assert.equal(r.composite.gate.pass, true);
  // materials and draw calls are reported as metrics, not requirements
  assert.ok(r.assets.crate.delivered.materials >= 1 && r.assets.crate.delivered.draw_calls >= 1);
  assert.ok(!r.requirements.some((q) => /material|draw/.test(q.id)));
});

// ---------------------------------------------------------------------------------------------
// tampering (item 1; tamper.mjs A)

test('bench3d: a tampered run is reported as tampered, not scored; edits to files in the run directory do not change the rules (item 1)', async () => {
  const p = await playDef('crate', F.honestCrate());
  const orig = await score(p);
  const origText = fs.readFileSync(path.join(p.runDir, 'result.json'), 'utf8');
  assert.equal(orig.status, 'scored');
  // A. the subject drops its own brief.json / run.json with weaker rules into the run directory: ignored
  const a = cloneRun(p, 'a');
  const brief = loadBrief('crate');
  brief.requirements = [];
  brief.budget = { max_calls: 100000, max_minutes: 100000 };
  fs.writeFileSync(path.join(a.runDir, 'brief.json'), JSON.stringify(brief));
  fs.writeFileSync(path.join(a.runDir, 'run.json'), JSON.stringify({ budget: brief.budget, subject: 'someone-else' }));
  const ra = await scoreRun(a.runDir, { noSheet: true });
  assert.equal(fs.readFileSync(path.join(a.runDir, 'result.json'), 'utf8'), origText, 'the result is the one scored against the repository brief');
  assert.equal(ra.requirements.length, loadBrief('crate').requirements.length);
  // B. the signed manifest (subject label, budget) is edited
  const b = cloneRun(p, 'b');
  const man = JSON.parse(fs.readFileSync(path.join(b.controlDir, 'manifest.json'), 'utf8'));
  man.budget = { max_calls: 100000, max_minutes: 100000 };
  man.subject = 'g-tampered';
  fs.writeFileSync(path.join(b.controlDir, 'manifest.json'), JSON.stringify(man));
  const rb = await scoreRun(b.runDir, { noSheet: true });
  assert.equal(rb.status, 'tampered');
  assert.equal(rb.score, null);
  assert.match(rb.problems.join(' '), /manifest/);
  // C. a record is removed from the call log, one is edited, one is forged
  const lines = fs.readFileSync(path.join(p.controlDir, 'calls.jsonl'), 'utf8').split('\n').filter(Boolean);
  const variants = {
    removed: lines.slice(1),
    edited: lines.map((l, i) => (i === 0 ? l.replace(/"ms":\d+/, '"ms":1') : l)),
    forged: [...lines, JSON.stringify({ seq: lines.length + 1, type: 'call', sub: 'tool', tool: 'art_help', exit: 0, mac: 'f'.repeat(64) })],
  };
  for (const [tag, v] of Object.entries(variants)) {
    const c = cloneRun(p, `c-${tag}`);
    fs.writeFileSync(path.join(c.controlDir, 'calls.jsonl'), `${v.join('\n')}\n`);
    const rc = await scoreRun(c.runDir, { noSheet: true });
    assert.equal(rc.status, 'tampered', tag);
    assert.equal(rc.score, null);
    assert.match(rc.problems.join(' '), /call log/, tag);
  }
  // D. the wrapper or the prompt is rewritten
  for (const [file, re] of [['aa.mjs', /wrapper/], ['subject-prompt.md', /prompt/]]) {
    const d = cloneRun(p, `d-${file}`);
    fs.appendFileSync(path.join(d.runDir, file), '\n// edited\n');
    const rd = await scoreRun(d.runDir, { noSheet: true });
    assert.equal(rd.status, 'tampered', file);
    assert.match(rd.problems.join(' '), re);
  }
  // E. no control record at all
  const e = cloneRun(p, 'e', { control: false });
  const re = await scoreRun(e.runDir, { noSheet: true });
  assert.equal(re.status, 'unverifiable');
  assert.equal(re.score, null);
  // F. the brief in the repository changed since prepare: scored, flagged
  const f = cloneRun(p, 'f');
  const m2 = JSON.parse(fs.readFileSync(path.join(f.controlDir, 'manifest.json'), 'utf8'));
  delete m2.mac;
  m2.brief_hash = 'aaaaaaaaaaaa';
  const secret = fs.readFileSync(path.join(f.controlDir, 'secret.key'), 'utf8').trim();
  m2.mac = crypto.createHmac('sha256', secret).update(stableStringify(m2)).digest('hex');
  fs.writeFileSync(path.join(f.controlDir, 'manifest.json'), `${JSON.stringify(m2)}\n`);
  const rf = await scoreRun(f.runDir, { noSheet: true });
  assert.equal(rf.status, 'scored');
  assert.ok(rf.flags.some((x) => /brief changed/.test(x)));
  assert.equal(rf.brief_hash, orig.brief_hash);
  assert.equal(rf.prepared_brief_hash, 'aaaaaaaaaaaa');
});

// ---------------------------------------------------------------------------------------------
// geometry: corridor walkable (item 12), sockets

test('bench3d: corridor walkable is measured from the geometry (item 12)', async () => {
  const good = await evalFixture('corridor', F.honestCorridor());
  assert.equal(good.ok.walkable, true, JSON.stringify(good.reqs.find((q) => q.id === 'walkable').measured));
  const gap = await evalFixture('corridor', F.honestCorridor('corridor', { floorGap: true }));
  assert.equal(gap.ok.walkable, false, 'a missing floor in segment 2 is not walkable');
  const wall = await evalFixture('corridor', F.honestCorridor('corridor', { bulkhead: true }));
  assert.equal(wall.ok.walkable, false, 'a bulkhead wall across the corridor blocks the player');
  assert.ok(gap.comp.score < 80 && wall.comp.score < 80);
});

// ---------------------------------------------------------------------------------------------
// report (item 5; tamper.mjs B and C)

const fakeResult = (over = {}) => ({
  status: 'scored', run_id: `r-${++seq}`, brief: 'crate', subject: 'sonnet', primary: 'crate', finished: true, flags: [],
  tool: { version: '0.2.0', commit: 'aaaaaaaaaaaa', dirty: false }, scorer_tool: { version: '0.2.0', commit: 'ffffffffffff', dirty: false },
  brief_hash: 'b1b1b1b1b1b1', formula_version: 2, critique_used: false, score: 70,
  composite: { gate: { pass: true }, requirements: { passed: 6, total: 8 }, formula_version: 2, critique_used: false },
  critique: { available: false, score: null }, process: { calls: 20, errors: { count: 1 }, tokens_est: { total: 5000 } },
  assets: { aaa_extra: { builds: true, triangles: 7 }, crate: { builds: true, triangles: 900, delivered: { triangles: 800 } } }, ...over,
});

test('bench3d: report rows are keyed by tool version with n, mean, min-max, sd; baselines name a version (item 5)', () => {
  assert.deepEqual(stats([60, 70, 80]), { n: 3, mean: 70, min: 60, max: 80, sd: 10 });
  assert.equal(stats([50]).sd, null);
  const items = [60, 70, 80].map((score) => ({ result: fakeResult({ score }) }))
    .concat([{ result: fakeResult({ score: 90, tool: { version: '0.2.0', commit: 'bbbbbbbbbbbb', dirty: false } }) }, { result: fakeResult({ score: 95, tool: { version: '0.2.0', commit: 'bbbbbbbbbbbb', dirty: false } }) }]);
  const rows = groupRows(partition(items).scored);
  assert.equal(rows.length, 2, 'the same subject on two tool versions is two rows (tamper.mjs B)');
  assert.deepEqual(rows.map((r) => [r.tool, r.score.n, r.score.mean]), [['aaaaaaa', 3, 70], ['bbbbbbb', 2, 92.5]]);
  const table = renderTable(items, { baseline: 'sonnet@aaaaaaa' });
  const lines = table.split('\n').filter((l) => l.startsWith('| crate'));
  assert.match(lines[0], /\| aaaaaaa \| 3 \| 70 \| 60-80 \| 10 \|/);
  assert.match(lines[0], /\(baseline\)/);
  assert.match(lines[1], /\| bbbbbbb \| 2 \(n<3\) \| 92.5 \(\+22.5\) \| 90-95 \|/);
  assert.match(table, /tool version/);
  // by tool: spec, and a subject spec that matches every version
  assert.match(renderTable(items, { baseline: 'tool:bbbbbbb' }).split('\n').filter((l) => l.startsWith('| crate'))[0], /70 \(-22.5\)/);
  // the table shows the scorer's checkout and the basis, and the primary asset's triangles (tamper.mjs C)
  assert.match(lines[0], /\| 800 \| b1b1b1\/f2 \| fffffff \|/);
});

test('bench3d: deltas across a different brief hash, formula version or critique are refused (item 5, 10)', () => {
  const base = { result: fakeResult({ score: 60, tool: { version: '0.2.0', commit: 'aaaaaaaaaaaa' } }) };
  for (const [tag, over] of [['brief hash', { brief_hash: 'c2c2c2c2c2c2' }], ['formula', { formula_version: 3 }], ['critique', { critique_used: true, formula_version: 3 }]]) {
    const other = { result: fakeResult({ score: 90, tool: { version: '0.2.0', commit: 'bbbbbbbbbbbb' }, ...over }) };
    const rows = groupRows(partition([base, other]).scored);
    assert.equal(rows.length, 2, tag);
    const b = baselineFor(rows.find((r) => r.tool === 'bbbbbbb'), rows, 'tool:aaaaaaa');
    assert.ok(b.refused, `${tag}: ${JSON.stringify(b)}`);
    const table = renderTable([base, other], { baseline: 'tool:aaaaaaa' });
    assert.match(table, /no comparison/);
    assert.ok(!/\(\+30\)/.test(table), `${tag}: no delta is printed`);
  }
  // runs of different bases are never averaged into one row
  const rows = groupRows(partition([base, { result: fakeResult({ score: 90, brief_hash: 'c2c2c2c2c2c2' }) }, { result: fakeResult({ score: 80 }) }]).scored);
  assert.equal(rows.length, 2);
});

test('bench3d: tampered and unverifiable runs are listed and excluded from the table (item 1, 5)', () => {
  const items = [{ result: fakeResult() }, { result: { status: 'tampered', run_id: 'x', brief: 'crate', subject: 'cheat', problems: ['call log record 2 does not match its signature'], score: null } }];
  const table = renderTable(items);
  assert.match(table, /Not scored/);
  assert.match(table, /cheat: TAMPERED/);
  assert.equal(table.split('\n').filter((l) => l.startsWith('| crate | cheat')).length, 0);
  assert.equal(toolKey({ commit: 'abcdef0123456789', dirty: true }), 'abcdef0+dirty');
});

// ---------------------------------------------------------------------------------------------
// critique plug point (item 10), timeouts (low), PowerShell (item 13)

test('bench3d: the critique plug point: P0.6 shape, 0-100 scale, loud failures, formula version (item 10)', async () => {
  const ok = normaliseCritique({ verdict: 'needs_work', score: 62.5, class: 'prop', style: 'smooth', checked: ['proportions'], metrics: { proportions: { penalty: 4, ratio: 1.2 } }, issues: [{ id: 'flat', severity: 'warn', part: 'lid', message: 'm', fix: 'f' }], skipped: [{ id: 'uv', why: 'none' }] });
  assert.equal(ok.score, 62.5);
  assert.equal(ok.verdict, 'needs_work');
  assert.deepEqual(ok.checks[0], { id: 'proportions', penalty: 4, metrics: { ratio: 1.2 } });
  assert.equal(ok.issues[0].part, 'lid');
  for (const bad of [{ verdict: 'pass', score: 101 }, { verdict: 'pass', score: -1 }, { verdict: 'pass', score: NaN }, { verdict: 'pass', score: '80' }, { verdict: 'pass' }, { verdict: 'maybe', score: 50 }, null, { verdict: 'incomplete', score: 40 }]) assert.throws(() => normaliseCritique(bad), /critique/, JSON.stringify(bad));
  for (const v of ['incomplete', 'not_scored']) assert.equal(normaliseCritique({ verdict: v, score: null, incomplete: ['x'] }).score, null, v);
  // a failing or malformed critique throws (scoring then stops instead of silently scoring without it)
  const cap = { available: true, op: true, source: 'op:asset_critique' };
  await assert.rejects(() => runCritique({ run: async () => ({ verdict: 'pass', score: 250 }) }, 'm', {}, cap), /0 to 100/);
  await assert.rejects(() => runCritique({ run: async () => { throw new Error('engine exploded'); } }, 'm', {}, cap), /engine exploded/);
  const good = await runCritique({ run: async (op, a) => { assert.equal(op, 'asset_critique'); assert.equal(a.style, 'smooth'); return { verdict: 'pass', score: 88, style: 'smooth', class: 'prop' }; } }, 'm', { critique: { class: 'prop', style: 'smooth' } }, cap);
  assert.equal(good.score, 88);
  assert.equal((await runCritique({ run: async () => { throw new Error('never called'); } }, 'm', {}, { available: false, reason: 'none' })).score, null);
  assert.equal(typeof detectCritique().available, 'boolean');
  // formula versions: 2 without the critique, 3 with it; the critique blends into quality; scores of different versions are not mixed (report)
  const checks = [{ id: 'g', gate: true, ok: true }];
  const reqs = [{ id: 'a', ok: true, critical: true }, { id: 'b', ok: false }];
  const without = composite({ checks, requirements: reqs, critique: null, budget: { score: 100 } });
  const withC = composite({ checks, requirements: reqs, critique: { available: true, score: 40 }, budget: { score: 100 } });
  assert.equal(without.formula_version, 2);
  assert.equal(withC.formula_version, 3);
  assert.equal(withC.critique_used, true);
  assert.equal(without.requirements.score, 66.67);
  assert.equal(withC.quality, 48);
  assert.equal(composite({ checks: [{ gate: true, ok: false, id: 'x' }], requirements: reqs, critique: null, budget: { score: 100 } }).score, 0);
  assert.deepEqual(BANDS.map((b) => b[0]), [80, 60, 30, 0]);
});

test('bench3d: engine stages run in a worker with a timeout (low)', async () => {
  const t0 = Date.now();
  await assert.rejects(() => runJob('sleep', { ms: 20000 }, { timeoutS: 0.4 }), (e) => e.timeout === true && /timed out/.test(e.message));
  assert.ok(Date.now() - t0 < 10000, 'the worker was terminated');
  assert.equal(await runJob('sleep', { ms: 10 }, { timeoutS: 30 }), 'woke');
});

test('bench3d: the JSON-from-a-file form works in Windows PowerShell 5.1; inline quotes are explained (item 13; ps51.ps1)', { skip: process.platform !== 'win32' }, async () => {
  const p = await newRun('crate');
  const ps = (cmd) => spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { encoding: 'utf8', timeout: 90000 });
  const wrapper = fwd(path.join(p.runDir, 'aa.mjs'));
  const file = path.join(p.runDir, 'calls', 'list.json');
  fs.writeFileSync(file, '{"action":"list"}');
  const viaFile = ps(`& '${process.execPath}' '${wrapper}' tool art_model --file '${fwd(file)}'`);
  assert.equal(viaFile.status, 0, viaFile.stderr + viaFile.stdout);
  const viaStdin = ps(`'{"action":"list"}' | & '${process.execPath}' '${wrapper}' tool art_model -`);
  assert.equal(viaStdin.status, 0, viaStdin.stderr + viaStdin.stdout);
  const inline = ps(`& '${process.execPath}' '${wrapper}' tool art_model '{"action":"list"}'`);
  if (inline.status !== 0) assert.match(inline.stderr + inline.stdout, /--file/, 'the failure tells the subject to use a file');
  const r = await score(p);
  assert.ok(r.process.calls >= 3);
  assert.equal(r.process.errors.parse_failures, inline.status !== 0 ? 1 : 0);
});

test('bench3d: the wrapper template and the shipped glb tools carry no hidden dependencies', () => {
  const src = fs.readFileSync(path.join(repo, 'scripts', 'bench3d', 'wrapper.template.mjs'), 'utf8');
  for (const m of src.matchAll(/from '([^']+)'/g)) assert.match(m[1], /^node:/, `wrapper imports only node builtins: ${m[1]}`);
  assert.ok(crateScript().length === 6 && typeof play === 'function');
});
