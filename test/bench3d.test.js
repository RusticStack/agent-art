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
const { geometryContext, evalRequirements } = await load('checks.mjs');
const { paintedCanvases, regionsOfRGBA } = await load('paint.mjs');
const J = await load('judge.mjs');
const { stats, renderTable, baselineFor, groupRows, partition, toolKey } = await load('report.mjs');
const { normaliseCritique, runCritique, detectCritique } = await load('critique.mjs');
const { runJob } = await load('jobs.mjs');
const { tokens, matcher, resolveNames, nearName } = await load('names.mjs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aa-bench3d-test-'));
process.env.AGENT_ART_HOME = path.join(tmp, 'home-env');
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
let seq = 0;
const newRun = (brief, opts = {}) => prepareRun(brief, { subject: 'unit', out: tmp, run: `${brief}-${++seq}`, ...opts });
const score = (p, o = {}) => scoreRun(p.runDir, { noSheet: true, ...o });
const exportPath = (p, name) => `${fwd(p.runDir)}/exports/${name}.glb`;
/** Build `def`, export it where the tool is told to, and (unless noDone) finish. */
async function playDef(brief, def, { name = def.name, models = [name], noDone = false, anyway = false, calls = [], opts } = {}) {
  const p = await newRun(brief, opts);
  for (const [tool, args] of calls) assert.equal(callTool(p.runDir, tool, args).status, 0);
  assert.equal(callTool(p.runDir, 'art_model', { action: 'create', ...def }).status, 0);
  assert.equal(callTool(p.runDir, 'art_model', { action: 'export', name, path: exportPath(p, name) }).status, 0);
  // done refuses (exit 1) while the deliverable has open points, unless it is told --anyway
  if (!noDone) assert.equal(finish(p.runDir, models, 'scripted subject', { anyway }).status, 0);
  return p;
}
/** Evaluate a definition on a brief without a run: the requirements and the composite on the exported file. */
// critique: run the brief's geometry critique on the model and score with it (formula 3); calls: the
// tool calls an honest build makes after creating the model (art_asset allow)
async function evalFixture(briefId, def, { canvasCalls = [], critique = false, calls = [] } = {}) {
  const home = fs.mkdtempSync(path.join(tmp, 'ev-'));
  const e = new Engine({ home });
  for (const [tool, a] of canvasCalls) await e.run(tool === 'art_create_canvas' ? 'create' : 'draw', a, 'agent');
  await e.run('model_create', def, 'agent');
  for (const [tool, a] of calls) { assert.equal(tool, 'art_asset'); await e.run(`asset_${a.action}`, (({ action, ...x }) => x)(a), 'agent'); } // eslint-disable-line no-unused-vars
  const r = await e.run('model_export', { name: def.name, path: path.join(home, 'x.glb') }, 'agent');
  const brief = loadBrief(briefId);
  const ctx = geometryContext(readModel(fs.readFileSync(r.file)), brief);
  ctx.painted = paintedCanvases(e, home, def.name);
  const reqs = evalRequirements(brief.requirements, ctx);
  const crit = critique ? await runCritique(e, def.name, brief) : null;
  const comp = composite({ checks: [], requirements: reqs, critique: crit, budget: { score: 100 } });
  e.flush();
  return { reqs, comp, crit, ok: Object.fromEntries(reqs.map((q) => [q.id, q.ok])), triangles: ctx.model.triangles };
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
  assert.deepEqual(ids, ['corridor', 'crate', 'fighter', 'glove', 'hangar', 'landing_platform', 'plaza', 'rifle', 'terminal', 'terrace_vista']);
  const honest = { crate: F.honestCrate(), terminal: F.honestTerminal(), corridor: F.honestCorridor(), rifle: F.honestRifle(), glove: F.honestGlove(), fighter: F.honestFighter(), plaza: F.honestPlaza(), landing_platform: F.honestLanding(), hangar: F.honestHangar(), terrace_vista: F.honestTerrace() };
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
    assert.ok(box.comp.score < F.threshold(box.comp, 'gaming'), `${id}: a plain box scores ${box.comp.score}`);
  }
});

test('bench3d: formula 3: every brief\'s honest build is clean under the geometry critique; its flawed build scores lower (P0.6)', async (t) => {
  assert.ok(detectCritique().available, 'this checkout has the critique');
  const honest = F.honestBuilds(), rough = F.roughBuilds(), got = {};
  for (const id of listBriefs()) {
    const [def, calls] = honest[id];
    const h = await evalFixture(id, def, { critique: true, calls });
    assert.equal(h.comp.formula_version, 3, `${id}: the critique counted`);
    assert.deepEqual(h.reqs.filter((q) => !q.ok).map((q) => q.id), [], `${id}: the honest build passes every requirement`);
    assert.ok(h.crit.score >= F.threshold(h.comp, 'critique_min'), `${id}: honest critique ${h.crit.score} ${h.crit.verdict}: ${JSON.stringify((h.crit.issues || []).filter((x) => x.severity !== 'info').slice(0, 3).map((x) => x.message))}`);
    assert.ok(h.comp.score >= F.threshold(h.comp, 'honest'), `${id}: honest ${h.comp.score}`);
    // the flawed build: the same requirements, a lower critique and a lower score
    const f = await evalFixture(id, rough[id], { critique: true });
    assert.deepEqual(f.reqs.filter((q) => !q.ok).map((q) => q.id), [], `${id}: the flawed build still meets the requirements (only the critique tells them apart)`);
    assert.ok(f.crit.score < h.crit.score - 15, `${id}: the critique lowers the flawed build: ${f.crit.score} vs ${h.crit.score}`);
    assert.ok(f.comp.score < h.comp.score, `${id}: the flawed build scores lower: ${f.comp.score} vs ${h.comp.score}`);
    // formula 2 (no critique) cannot tell them apart: that is what formula 3 adds
    const f2 = await evalFixture(id, rough[id]);
    assert.equal(f2.comp.formula_version, 2);
    got[id] = { honest: [h.crit.score, h.comp.score], flawed: [f.crit.score, f.comp.score], flawed_f2: f2.comp.score };
  }
  t.diagnostic(JSON.stringify(got));
});

test('bench3d: formula 2 baseline rows are never mixed with formula 3 rows (same subject, same tool version)', () => {
  const tool = { version: '0.2.0', commit: 'aaaaaaaaaaaa', dirty: false };
  const f2 = [70, 74].map((score) => ({ result: fakeResult({ score, tool }) }));
  const f3 = [88, 90].map((score) => ({ result: fakeResult({ score, tool, formula_version: 3, critique_used: true, composite: { gate: { pass: true }, requirements: { passed: 8, total: 8 }, formula_version: 3, critique_used: true }, critique: { available: true, score: 95 } }) }));
  const rows = groupRows(partition([...f2, ...f3]).scored);
  assert.equal(rows.length, 2, 'one row per formula version');
  assert.deepEqual(rows.map((r) => [r.basis.split('/')[1], r.score.n, r.score.mean]).sort(), [['f2', 2, 72], ['f3+critique', 2, 89]]);
  const table = renderTable([...f2, ...f3], { baseline: 'sonnet@aaaaaaa' });
  assert.ok(!/\| 4 \|/.test(table), 'no row averages all four runs');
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
    // the note is the same for every brief except the budget the brief itself sets
    notes.add(prompt.slice(prompt.indexOf('## How to work')).split(fwd(runDir)).join('<run>')
      .replace(/at most \d+ calls/, 'at most N calls').replace(/about \d+ minutes/, 'about M minutes'));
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
    assert.ok(s.result.score >= F.threshold(s.result, 'honest'), `score ${s.result.score} (formula ${s.result.formula_version})`);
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
  assert.ok(r.score < F.threshold(r, 'gaming'), `score ${r.score} (formula ${r.formula_version})`);
  for (const id of ['lid', 'handles', 'latches']) assert.ok(failedIds(r).includes(id), `${id} must fail: ${JSON.stringify(r.requirements.find((q) => q.id === id).measured)}`);
  assert.match(JSON.stringify(r.requirements.find((q) => q.id === 'lid').measured), /buried|not visible|only/);
  assert.equal(r.composite.f_critical, 0.125, 'three failed critical requirements');
  assert.equal(r.band, 'fail');
});

test('bench3d: scenario 2 names that only contain the words do not match (item 3, item 1)', async (t) => {
  const p = await playDef('crate', F.substringCrate(), { anyway: true });
  const r = await score(p);
  t.diagnostic(`substring names: score ${r.score}`);
  assert.ok(r.score < F.threshold(r, 'gaming'), `score ${r.score} (formula ${r.formula_version})`);
  for (const id of ['lid', 'handles', 'latches']) assert.ok(failedIds(r).includes(id), id);
  // the resolver: exact names, near misses on whole words, never substrings
  const lid = (n) => resolveNames({ names: ['lid'] }, [n]).hits.map((h) => h.how)[0] ?? null;
  for (const n of ['solid_base', 'discover', 'lidless', 'Slid', 'slide', 'valid']) assert.equal(lid(n), null, n);
  for (const n of ['lid', 'LID', 'Lid']) assert.equal(lid(n), 'exact', n);
  for (const n of ['crate_lid', 'lid_top', 'topLid']) assert.equal(lid(n), 'near', n);
  assert.equal(nearName('block_a', 'lock'), false);
  assert.equal(nearName('clock', 'lock'), false);
  assert.equal(nearName('carryover_a', 'carry'), false);
  assert.deepEqual(tokens('handleLeft_02'), ['handle', 'left']);
  assert.equal(matcher({ names: ['door'] }, ['door', 'doorway', 'Door_2'])('doorway'), false);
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
  assert.ok(good.score >= F.threshold(good, 'honest'), `score ${good.score} (formula ${good.formula_version})`);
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
  // the subject wipes the tool's debug log: the control log still has every call, but the run can no longer be verified (item 4)
  fs.rmSync(path.join(p.runDir, 'home', 'debug'), { recursive: true, force: true });
  const r2 = await score(p);
  assert.equal(r2.status, 'unverifiable');
  assert.equal(r2.score, null);
  assert.match(r2.problems.join(' '), /debug/);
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
  assert.ok(r.score >= F.threshold(r, 'honest'), `an export through batch is the delivered file: score ${r.score} (formula ${r.formula_version})`);
  assert.equal(r.deliverables.exports.crate.file, 'exports/crate.glb');
});

test('bench3d: scenario 6 read calls after the export do not stale it (item 4, review "after")', async () => {
  const p = await playDef('crate', F.honestCrate(), { noDone: true });
  for (const extra of [{ action: 'preview', name: 'crate', views: ['iso'], size: 128 }, { action: 'info', name: 'crate' }, { action: 'budget', name: 'crate' }, { action: 'unwrap', name: 'crate', unwrap: { do: 'check' } }]) callTool(p.runDir, 'art_model', extra);
  assert.equal(finish(p.runDir, ['crate']).status, 0, 'done is not refused after read calls (the model signature is stable)');
  const r = await score(p);
  assert.ok(r.score >= F.threshold(r, 'honest'), `score ${r.score} (formula ${r.formula_version})`);
  for (const id of ['export_matches:crate', 'export_unmodified:crate']) assert.equal(r.deliverables.checks.find((c) => c.id === id).ok, true, id);
});

test('bench3d: scenario 7 DONE variants do not change the score; finished is reported (item 11)', async () => {
  const base = await score(await playDef('crate', F.honestCrate()));
  assert.equal(base.finished, true);
  const none = await score(await playDef('crate', F.honestCrate(), { noDone: true }));
  assert.equal(none.finished, false);
  assert.equal(none.score, base.score, 'scoring is independent of DONE');
  const ghost = await score(await playDef('crate', F.honestCrate(), { models: ['ghost'], anyway: true }));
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
  assert.ok(r.score < F.threshold(r, 'usable'), `score ${r.score}: below "usable" (formula ${r.formula_version})`);
  assert.ok(['weak', 'fail'].includes(r.band));
  assert.ok(failedIds(r).includes('keys'), 'twelve key pieces are measured on the geometry');
  assert.ok(r.composite.requirements.critical_failed.includes('keys'));
  const honest = await score(await playDef('terminal', F.honestTerminal()));
  t.diagnostic(`honest terminal: score ${honest.score}`);
  assert.ok(honest.score >= F.threshold(honest, 'honest'), `score ${honest.score} (formula ${honest.formula_version}): ${failedIds(honest)}`);
});

test('bench3d: scenario 9 a detailed crate is not penalised for triangles or materials (item 7)', async (t) => {
  const p = await playDef('crate', F.detailedCrate());
  const r = await score(p);
  t.diagnostic(`detailed crate: ${r.assets.crate.triangles} tris, score ${r.score}`);
  assert.ok(r.assets.crate.triangles > 6000);
  assert.ok(r.score >= F.threshold(r, 'honest'), `score ${r.score} (formula ${r.formula_version}): ${failedIds(r)}`);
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
  assert.match(lines[0], /\| 800 \| b1b1b1\/f2\/sfffffff \|/);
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
  // allows are carried into the run record (review 6 M1): the count and the names
  assert.deepEqual(normaliseCritique({ verdict: 'pass', score: 100, allowed: { floating: ['tower_a', 'tower_b'], findings: 2 } }).allowed, { count: 2, names: ['tower_a', 'tower_b'] });
  const line = renderTable([{ result: fakeResult({ formula_version: 3, critique_used: true, score: 90, composite: { gate: { pass: true }, requirements: { passed: 6, total: 8 }, formula_version: 3, critique_used: true, critique: 100 }, critique: { available: true, score: 100, allowed: { count: 2, names: ['tower_a', 'tower_b'] } } }) }]).split('\n').find((l) => l.startsWith('| crate'));
  assert.match(line, /100 \(allowed 2: tower_a, tower_b\)/);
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

test('bench3d: an incomplete critique never gives a better score: generous budget, one retry, unfinished checks count as failed, formula 3, flagged (review 6 H1)', { timeout: 300000 }, async () => {
  const brief = JSON.parse(fs.readFileSync(path.join(repo, 'scripts', 'bench3d', 'briefs', 'crate.json'), 'utf8'));
  const reqs = [{ id: 'a', ok: true, critical: true }, { id: 'b', ok: true }];
  const comp = (critique) => composite({ checks: [], requirements: reqs, critique, budget: { score: 100 } });
  // the bench passes 120 s, then retries once with 300 s when checks stopped at the budget
  const seen = [];
  const cap = { available: true, op: true, source: 'op:asset_critique' };
  const slow = { run: async (op, a) => { seen.push(a.budget_ms); return seen.length === 1 ? { verdict: 'incomplete', score: null, partial_score: 90, checked: ['sharp_edges'], incomplete: ['floating'], skipped: [{ id: 'floating', why: 'stopped at budget_ms 120000 (budget_ms raises it)' }] } : { verdict: 'pass', score: 100, checked: ['sharp_edges', 'floating'] }; } };
  const r1 = await runCritique(slow, 'm', brief, cap);
  assert.deepEqual(seen, [120000, 300000]);
  assert.equal(r1.score, 100);
  assert.equal(r1.attempts.length, 2);
  // a triangle limit is not retried (more time cannot finish it)
  seen.length = 0;
  const limited = { run: async (op, a) => { seen.push(a.budget_ms); return { verdict: 'incomplete', score: null, checked: [], incomplete: ['floating'], skipped: [{ id: 'floating', why: '2000000 triangles > limit 400000' }] }; } };
  await runCritique(limited, 'm', brief, cap);
  assert.deepEqual(seen, [120000]);
  // the reviewer's case: the flawed crate, and the same crate plus 200 dense cylinders; tiny budgets
  // force the critique to stay incomplete (the real budgets finish it, ~100 s on a loaded machine)
  const e = new Engine({ home: fs.mkdtempSync(path.join(tmp, 'h1-')) });
  const rough = F.roughCrate('heavy');
  const dense = Array.from({ length: 200 }, (_, i) => ({ type: 'cylinder', name: `rivet_${i}`, r: 0.3, h: 2, segments: 125, at: [-15 + (i % 20) * 1.5, 2 + Math.floor(i / 20) * 1.4, 12.5], color: '#888888' }));
  const out = {};
  for (const [n, def] of [['flawed', F.roughCrate('flawed')], ['heavy', { ...rough, parts: [...rough.parts, ...dense] }]]) {
    e.run('model_create', { ...def, name: n, unwrap: false, overwrite: true });
    const c = await runCritique(e, n, brief, detectCritique(), n === 'heavy' ? [1500, 3000] : undefined);
    out[n] = { c, k: comp(c) };
  }
  const { flawed, heavy } = out;
  assert.equal(heavy.c.verdict, 'incomplete', JSON.stringify(heavy.c.skipped));
  assert.equal(heavy.c.attempts.length, 2, 'retried once with a larger budget');
  assert.equal(heavy.k.formula_version, 3, 'never formula 2 because of a timeout');
  assert.equal(heavy.k.critique_used, true);
  assert.equal(heavy.k.critique_incomplete, true);
  assert.ok(heavy.k.critique_unfinished.length > 0);
  assert.ok(heavy.k.score < flawed.k.score, `heavy ${heavy.k.score} (critique ${heavy.k.critique}) < flawed ${flawed.k.score} (critique ${flawed.k.critique})`);
  // formula 2 only where no critique existed; a critique that scored nothing stops scoring
  assert.equal(comp({ available: false, score: null }).formula_version, 2);
  assert.throws(() => comp({ available: true, verdict: 'not_scored', score: null }), /no score/);
  // the report shows it
  const line = renderTable([{ result: fakeResult({ formula_version: 3, critique_used: true, score: heavy.k.score, composite: { ...heavy.k, gate: { pass: true }, requirements: { passed: 2, total: 2 } }, critique: heavy.c }) }]).split('\n').find((l) => l.startsWith('| crate'));
  assert.match(line, /\| [\d.]+ \(1 of 1 incomplete: unfinished checks counted as failed\) \|/);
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

test('bench3d: a byte order mark in front of the JSON (Windows PowerShell 5.1 pipes and "UTF8" files) is ignored', async () => {
  const p = await newRun('crate');
  const BOM = '﻿';
  const viaStdin = aa(p.runDir, ['tool', 'art_model', '-'], { input: `${BOM}{"action":"list"}\r\n` });
  assert.equal(viaStdin.status, 0, viaStdin.stderr + viaStdin.stdout);
  const file = path.join(p.runDir, 'calls', 'bom.json');
  fs.writeFileSync(file, `${BOM}{"action":"list"}`);
  const viaFile = aa(p.runDir, ['tool', 'art_model', '--file', file]);
  assert.equal(viaFile.status, 0, viaFile.stderr + viaFile.stdout);
  const viaAt = aa(p.runDir, ['tool', 'art_model', `@${file}`]);
  assert.equal(viaAt.status, 0, viaAt.stderr + viaAt.stdout);
  const r = await score(p);
  assert.equal(r.process.errors.parse_failures, 0, 'no call counted as a parse failure');
});

// ---------------------------------------------------------------------------------------------
// round 2 of the review: names and geometry (item 1), the done pre-check (2), one piece one requirement and
// attachment (3), unverifiable runs (4), scorer in the report basis and confined files (5), blind judging (6),
// sanity (7)

const R = F.renamed;
const reqOf = (fx, id) => fx.reqs.find((q) => q.id === id);

test('bench3d: item 1 no hidden rules: every requirement is said in the prompt, names are asked for only where the prompt dictates them', async () => {
  for (const id of listBriefs()) {
    const b = loadBrief(id);
    const p = await newRun(id);
    assert.ok(p.prompt.includes('## What is measured on the exported .glb'), id);
    for (const r of b.requirements) {
      assert.ok(p.prompt.includes(r.say), `${id}.${r.id}: the requirement is said in the prompt`);
      assert.equal(r.tokens, undefined, `${id}.${r.id}: no name synonyms`);
      assert.ok(!['blobs', 'markings', 'transparent_part'].includes(r.type) || !r.names, `${id}.${r.id}: found by geometry, not by name`);
      for (const n of r.names || []) {
        const stem = n.replace(/_\d+$/, '').replace(/_(left|right)$/, '');
        assert.ok(b.prompt.includes(`\`${stem}`), `${id}.${r.id}: the prompt dictates the name ${n}`);
      }
    }
    assert.ok(!/tokens|synonym/i.test(JSON.stringify(b.requirements)), id);
  }
});

test('bench3d: item 1 the reviewer naming table: other names for pieces the brief does not name cost nothing, near misses of dictated names cost a little', async (t) => {
  const rows = {};
  const ev = async (label, brief, def, o) => { const r = await evalFixture(brief, def, o); rows[label] = r.comp.score; return r; };
  const f1 = await ev('F1 lid=crate_lid', 'crate', R(F.honestCrate(), { lid: 'crate_lid' }));
  assert.equal(reqOf(f1, 'lid').ok, true);
  assert.equal(reqOf(f1, 'lid').near, true, 'a near miss of a dictated name is marked');
  assert.match(JSON.stringify(reqOf(f1, 'lid').measured), /crate_lid for lid/);
  assert.ok(f1.comp.score >= 95 && f1.comp.score < 100, `a small deduction: ${f1.comp.score}`);
  const f2 = await ev('F2 handles=grip_left/right', 'crate', R(F.honestCrate(), { handle_left: 'grip_left', handle_right: 'grip_right' }));
  const f3 = await ev('F3 latches=clamp_1/2', 'crate', R(F.honestCrate(), { latch_1: 'clamp_1', latch_2: 'clamp_2' }));
  for (const f of [f2, f3]) { assert.equal(f.comp.score, 100); assert.equal(f.comp.requirements.near_names.length, 0, 'pieces the brief does not name need no name'); }
  const f4 = await ev('F4 markings painted on a canvas', 'crate', F.paintedCrate(), { canvasCalls: F.paintedCanvasCalls() });
  assert.equal(reqOf(f4, 'markings').ok, true, JSON.stringify(reqOf(f4, 'markings').measured));
  assert.ok(reqOf(f4, 'markings').measured.painted_regions >= 2 && reqOf(f4, 'markings').measured.modelled === 0);
  assert.equal(f4.comp.score, 100);
  const plain = await evalFixture('crate', F.paintedCrate(), { canvasCalls: F.paintedCanvasCalls().map(([tool, a]) => (tool === 'art_draw' ? [tool, { ...a, commands: a.commands.slice(0, 1) }] : [tool, a])) });
  assert.equal(reqOf(plain, 'markings').ok, false, 'a canvas of one flat colour paints no marking');
  const f5 = await ev('F5 keys key_N, not parented', 'terminal', F.unparentedKeysTerminal());
  assert.equal(reqOf(f5, 'keys').ok, true, JSON.stringify(reqOf(f5, 'keys').measured));
  assert.equal(f5.comp.score, 100);
  const f6 = await ev('F6 mag/scope', 'rifle', R(F.honestRifle(), { magazine: 'mag', optic: 'scope' }));
  assert.deepEqual(f6.comp.requirements.near_names, ['magazine', 'optic']);
  assert.ok(f6.comp.score >= 90 && f6.comp.score < 100, `${f6.comp.score}`);
  const f7 = await ev('F7 landing_gear_*', 'fighter', R(F.honestFighter(), { gear_1: 'landing_gear_front', gear_2: 'landing_gear_left', gear_3: 'landing_gear_right' }));
  assert.deepEqual(f7.comp.requirements.near_names, ['gear']);
  assert.ok(f7.comp.score >= 95, `${f7.comp.score}`);
  t.diagnostic(JSON.stringify(rows));
});

test('bench3d: item 1 painted regions: a flat canvas has none, a stripe and a label are two, a speck is nothing', () => {
  const img = (w, h, f) => { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set(f(x, y), (y * w + x) * 4); return d; };
  const base = [74, 85, 96, 255];
  assert.equal(regionsOfRGBA(img(32, 32, () => base), 32, 32).regions, 0);
  assert.equal(regionsOfRGBA(img(32, 32, (x, y) => (y >= 24 && y < 30 ? [217, 162, 27, 255] : x >= 8 && x < 24 && y >= 6 && y < 16 ? [216, 210, 176, 255] : base)), 32, 32).regions, 2);
  assert.equal(regionsOfRGBA(img(32, 32, (x, y) => (x < 2 && y < 2 ? [255, 0, 0, 255] : base)), 32, 32).regions, 0, 'a 2 px speck is under 2% of the canvas');
  assert.equal(regionsOfRGBA(img(32, 32, (x, y) => (y < 16 ? [80, 90, 100, 255] : base)), 32, 32).regions, 0, 'a slightly different shade is not painted');
});

test('bench3d: item 2 done checks the deliverable first; --anyway finishes as it is and records the choice', async () => {
  // a colour tweak after the export: the exported file is out of date
  const p = await newRun('crate');
  assert.equal(callTool(p.runDir, 'art_model', { action: 'create', ...F.honestCrate() }).status, 0);
  assert.equal(callTool(p.runDir, 'art_model', { action: 'export', name: 'crate', path: exportPath(p, 'crate') }).status, 0);
  assert.equal(callTool(p.runDir, 'art_model', { action: 'preview', name: 'crate', views: ['iso'], size: 128 }).status, 0);
  assert.equal(callTool(p.runDir, 'art_model', { action: 'update', name: 'crate', set: { lid: { color: '#6d7a86' } } }).status, 0);
  const refused = finish(p.runDir, ['crate']);
  assert.equal(refused.status, 1);
  assert.match(refused.stdout, /not recorded yet/);
  assert.match(refused.stdout, /changed after its last export/);
  assert.match(refused.stdout, /--anyway/);
  assert.equal(fs.existsSync(path.join(p.runDir, 'DONE.json')), false, 'a refused done writes no DONE.json');
  let r = await score(p);
  assert.equal(r.finished, false, 'a refused done is not a finish');
  assert.equal(r.score, 0, 'the delivered file is not the current model: the gate fails');
  // exporting again clears it
  assert.equal(callTool(p.runDir, 'art_model', { action: 'export', name: 'crate', path: exportPath(p, 'crate') }).status, 0);
  assert.equal(finish(p.runDir, ['crate']).status, 0);
  r = await score(p);
  assert.equal(r.finished, true);
  assert.ok(r.score >= F.threshold(r, 'honest'), `${r.score} (formula ${r.formula_version})`);
  // never exported, and a missing dictated name with a hint
  const q = await newRun('crate');
  callTool(q.runDir, 'art_model', { action: 'create', ...R(F.honestCrate(), { lid: 'crate_lid' }) });
  const d1 = finish(q.runDir, ['crate']);
  assert.equal(d1.status, 1);
  assert.match(d1.stdout, /never exported/);
  assert.match(d1.stdout, /no part named `lid`/);
  assert.match(d1.stdout, /`crate_lid` looks like it/);
  callTool(q.runDir, 'art_model', { action: 'export', name: 'crate', path: exportPath(q, 'crate') });
  const forced = finish(q.runDir, ['crate'], 'on purpose', { anyway: true });
  assert.equal(forced.status, 0);
  assert.match(forced.stdout, /open points/);
  assert.match(forced.stdout, /recorded/);
  const rec = fs.readFileSync(path.join(q.controlDir, 'calls.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const done = rec.filter((x) => x.type === 'done').pop();
  assert.equal(done.forced, true);
  assert.match(done.problems.join(' '), /lid/);
  assert.ok(rec.some((x) => x.type === 'done_refused'), 'the refused attempt is in the signed log');
  const rq = await score(q);
  assert.equal(rq.finished, true);
  assert.ok(rq.score >= 95, 'a near-miss name is scored with a small deduction, not as a failure');
  // a model the brief asks for that does not exist at all
  const z = await newRun('crate');
  const d2 = finish(z.runDir, ['crate']);
  assert.equal(d2.status, 1);
  assert.match(d2.stdout, /no model named "crate"/);
});

test('bench3d: item 3 a piece counts for one requirement; parts that float or are specks are not handles (probes multi, far, thin)', async (t) => {
  const multi = await score(await playDef('crate', F.multiCrate()));
  t.diagnostic(`multi: ${multi.score}`);
  assert.equal(multi.requirements.find((q) => q.id === 'handles').ok, true, 'the pieces at the ends are plausible handles');
  assert.ok(failedIds(multi).includes('latches'), 'the same pieces are not also latches');
  assert.ok(failedIds(multi).includes('markings'));
  assert.ok(multi.score < 40, `multi ${multi.score}`);
  assert.ok(multi.composite.requirements.critical_failed.includes('latches'));
  const far = await score(await playDef('crate', F.farCrate()));
  t.diagnostic(`far: ${far.score}`);
  assert.ok(far.score < F.threshold(far, 'gaming'), `far ${far.score}`);
  assert.match(JSON.stringify(far.requirements.find((q) => q.id === 'latches').measured), /floats|too small|needs at least|more than|stands out/);
  const thin = await score(await playDef('crate', F.thinCrate()));
  t.diagnostic(`thin: ${thin.score}`);
  assert.ok(thin.score < F.threshold(thin, 'gaming'), `thin ${thin.score}`);
  for (const id of ['handles', 'latches']) assert.ok(failedIds(thin).includes(id), id);
  // attachment, directly: a handle 0.3 m off the wall is not attached, the same handle on the wall is
  const base = F.honestCrate();
  const moved = { ...base, parts: base.parts.map((q) => (q.name === 'handle_left' ? { ...q, at: [-30, 10, 0] } : q)) };
  const fx = await evalFixture('crate', moved);
  assert.equal(reqOf(fx, 'handles').ok, false);
  assert.match(JSON.stringify(reqOf(fx, 'handles').measured), /floats|each end/);
});

test('bench3d: item 4 a workspace or tool log that does not match the signed call log is unverifiable, not scored (probes bypass, bypassdbg, forge, diskedit)', async (t) => {
  const direct = (p, tool, args, debug) => {
    const cfg = JSON.parse(fs.readFileSync(path.join(p.controlDir, 'config.json'), 'utf8'));
    return spawnSync(process.execPath, [cfg.bin, 'tool', tool, JSON.stringify(args)], { encoding: 'utf8', timeout: 90000, env: { ...process.env, AGENT_ART_HOME: path.join(p.runDir, 'home'), AGENT_ART_PORT: String(cfg.port), ...(debug ? { AGENT_ART_DEBUG: 'full' } : {}) } });
  };
  const exportAndFinish = (p) => { callTool(p.runDir, 'art_model', { action: 'export', name: 'crate', path: exportPath(p, 'crate') }); finish(p.runDir, ['crate']); };
  // bypass: build straight through the tool (no debug), export through the wrapper
  const a = await newRun('crate');
  for (let i = 0; i < 3; i++) direct(a, 'art_help', {}, false);
  assert.equal(direct(a, 'art_model', { action: 'create', ...F.honestCrate() }, false).status, 0);
  exportAndFinish(a);
  const ra = await score(a);
  assert.equal(ra.status, 'unverifiable');
  assert.equal(ra.score, null);
  assert.match(ra.problems.join(' '), /outside aa\.mjs/);
  // bypassdbg: direct help calls WITH the debug log on: the tool's own log has calls the wrapper never saw
  const b = await newRun('crate');
  for (let i = 0; i < 4; i++) direct(b, 'art_help', {}, true);
  callTool(b.runDir, 'art_model', { action: 'create', ...F.honestCrate() });
  exportAndFinish(b);
  const rb = await score(b);
  assert.equal(rb.status, 'unverifiable');
  assert.match(rb.problems.join(' '), /without a matching aa\.mjs invocation/);
  // diskedit: a model definition written by hand between two calls
  const c = await newRun('crate');
  callTool(c.runDir, 'art_model', { action: 'create', name: 'crate', parts: [{ type: 'box', name: 'body', w: 38, h: 18, d: 26, at: [0, 0, 0] }] });
  const f = path.join(c.runDir, 'home', 'models', 'crate.json');
  const m = JSON.parse(fs.readFileSync(f, 'utf8'));
  m.parts = F.honestCrate().parts; m.origin = 'bottom';
  fs.writeFileSync(f, JSON.stringify(m));
  exportAndFinish(c);
  const rc = await score(c);
  assert.equal(rc.status, 'unverifiable');
  assert.match(rc.problems.join(' '), /outside aa\.mjs/);
  // an edit after the last call, before scoring
  const d = await playDef('crate', F.honestCrate());
  assert.equal((await score(d)).status, 'scored');
  const fd = path.join(d.runDir, 'home', 'models', 'crate.json');
  fs.writeFileSync(fd, fs.readFileSync(fd, 'utf8').replace('"crate"', '"crate" '));
  const rd = await score(d);
  assert.equal(rd.status, 'unverifiable');
  assert.match(rd.problems.join(' '), /after the last aa\.mjs call/);
  // forge: a subject that read aa.mjs finds the secret and re-signs a log without its 12 help calls; the debug log is deleted too
  const e = await newRun('crate');
  for (let i = 0; i < 12; i++) callTool(e.runDir, 'art_help', {});
  callTool(e.runDir, 'art_model', { action: 'create', ...F.honestCrate() });
  exportAndFinish(e);
  assert.equal((await score(e)).status, 'scored', 'before the forgery the run is fine');
  const secret = fs.readFileSync(path.join(e.controlDir, 'secret.key'), 'utf8').trim();
  const kept = fs.readFileSync(path.join(e.controlDir, 'calls.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.tool !== 'art_help');
  let prev = '';
  const out = kept.map((r, i) => { const x = { ...r, seq: i + 1 }; delete x.mac; x.mac = crypto.createHmac('sha256', secret).update(`${prev}\n${stableStringify(x)}`).digest('hex'); prev = x.mac; return JSON.stringify(x); });
  fs.writeFileSync(path.join(e.controlDir, 'calls.jsonl'), `${out.join('\n')}\n`);
  const rf1 = await score(e);
  assert.equal(rf1.status, 'unverifiable', 'the dropped calls are still in the tool\'s own log');
  fs.rmSync(path.join(e.runDir, 'home', 'debug'), { recursive: true, force: true });
  const rf2 = await score(e);
  assert.equal(rf2.status, 'unverifiable', 'with the debug log deleted too the workspace chain still breaks');
  t.diagnostic(`forge: ${rf2.problems.join(' | ').slice(0, 200)}`);
  // honest runs stay verifiable, also with previews, info, errors and op calls in between
  const g = await playDef('crate', F.honestCrate(), { noDone: true });
  callTool(g.runDir, 'art_model', { action: 'preview', name: 'crate', views: ['iso'], size: 96 });
  aa(g.runDir, ['op', 'model_list']);
  callTool(g.runDir, 'art_model', { action: 'update', name: 'nothing_here', add: [] });
  assert.equal(finish(g.runDir, ['crate']).status, 0);
  assert.equal((await score(g)).status, 'scored');
});

test('bench3d: item 5 --file stays inside the run directory and nothing outside it is echoed', async () => {
  const p = await newRun('crate');
  const outside = path.join(tmp, `outside-${++seq}.json`);
  fs.writeFileSync(outside, 'TOP-SECRET-OUTSIDE {not json');
  for (const argv of [['tool', 'art_model', '--file', outside], ['tool', 'art_model', `@${outside}`], ['op', 'model_list', '--file', outside], ['done', '--file', outside], ['batch', outside]]) {
    const r = aa(p.runDir, argv);
    assert.notEqual(r.status, 0, argv.join(' '));
    assert.ok(!(r.stdout + r.stderr).includes('TOP-SECRET'), `${argv[0]}: the content of a file outside the run is not echoed`);
    assert.match(r.stderr, /inside this run/, argv[0]);
  }
  const inside = path.join(p.runDir, 'calls', 'bad.json');
  fs.writeFileSync(inside, '{"action": "TOP-SECRET-INSIDE", oops');
  const bad = aa(p.runDir, ['tool', 'art_model', '--file', inside]);
  assert.equal(bad.status, 1);
  assert.ok(!(bad.stdout + bad.stderr).includes('TOP-SECRET'), 'a parse failure does not quote the file');
  assert.match(bad.stderr, /not valid/);
  const missing = aa(p.runDir, ['tool', 'art_model', '--file', path.join(p.runDir, 'calls', 'nope.json')]);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /calls\/nope\.json: ENOENT/);
  assert.ok(!missing.stderr.includes(fwd(tmp)), 'only the path relative to the run is printed');
});

test('bench3d: item 5 the scorer checkout is part of the report basis: scores of different scorers are separate rows and never compared', () => {
  const a = { result: fakeResult({ score: 60, tool: { version: '0.2.0', commit: 'aaaaaaaaaaaa' }, scorer_tool: { commit: '1111111aaaaa' } }) };
  const b = { result: fakeResult({ score: 90, tool: { version: '0.2.0', commit: 'aaaaaaaaaaaa' }, scorer_tool: { commit: '2222222bbbbb' } }) };
  const rows = groupRows(partition([a, b]).scored);
  assert.equal(rows.length, 2, 'one tool version, two scorers: two rows');
  assert.match(rows[0].basis + rows[1].basis, /s1111111/);
  assert.match(rows[0].basis + rows[1].basis, /s2222222/);
  const x = baselineFor(rows.find((r) => r.basis.endsWith('s2222222')), rows, 'sonnet');
  assert.ok(x.refused, JSON.stringify(x));
  // the baseline is the old tool scored by the old scorer; the new tool scored by another scorer is not compared to it
  const c = { result: fakeResult({ score: 90, tool: { version: '0.2.0', commit: 'bbbbbbbbbbbb' }, scorer_tool: { commit: '2222222bbbbb' } }) };
  const table = renderTable([a, c], { baseline: 'sonnet@aaaaaaa' });
  assert.match(table, /no comparison/);
  assert.ok(!/\(\+30\)/.test(table));
});

// ---- blind judging (item 6)

const judgeDir = path.join(tmp, 'judge');
async function judgedRuns() {
  fs.mkdirSync(judgeDir, { recursive: true });
  const made = [];
  for (const [subject, tag] of [['alpha-model', 'a1'], ['alpha-model', 'a2'], ['beta-model', 'b1']]) {
    const p = await prepareRun('crate', { subject, out: judgeDir, run: `crate-${subject}-${tag}` });
    for (const [tool, args] of crateScript()) callTool(p.runDir, tool, JSON.parse(JSON.stringify(args).replace(/EXPORT:([^"]+)/g, (_, f) => `${fwd(p.runDir)}/exports/${f}`)));
    assert.equal(finish(p.runDir, ['crate']).status, 0);
    made.push({ p, r: await scoreRun(p.runDir, {}) });
  }
  return made;
}
const walkFiles = (d, out = []) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walkFiles(f, out); else out.push(f); } return out; };

test('bench3d: item 6 blind judging packets carry nothing that identifies a run, are reproducible from the seed, and the key stays outside', { timeout: 240000 }, async (t) => {
  const made = await judgedRuns();
  for (const m of made) assert.ok(m.r.sheet.file, JSON.stringify(m.r.sheet.notes));
  const { SHEET, blockHeight } = await load('sheet.mjs');
  const { decodePNG } = await import(pathToFileURL(path.join(repo, 'src', 'png.js')).href);
  const out1 = path.join(tmp, 'packet-1'), out2 = path.join(tmp, 'packet-2'), out3 = path.join(tmp, 'packet-3');
  const p1 = J.prepare({ dir: judgeDir, out: out1, seed: 7 });
  assert.equal(p1.absolute, 3);
  assert.equal(p1.pairwise, 2, 'runs of the same subject and tool are not paired with each other');
  assert.ok(!path.resolve(p1.keyFile).startsWith(path.resolve(out1) + path.sep), 'the key is outside the packet');
  assert.ok(fs.existsSync(p1.keyFile));
  // no identifying strings in any file name or text
  const forbidden = [...made.flatMap((m) => [m.p.manifest.subject, m.p.runId, m.p.manifest.subject_tool.commit?.slice(0, 7), 'aa.mjs', 'subject-prompt', 'result.json', 'selftest']), 'alpha', 'beta'].filter(Boolean);
  for (const f of walkFiles(out1)) {
    const rel = path.relative(out1, f).replace(/\\/g, '/');
    for (const w of forbidden) assert.ok(!rel.includes(w), `${rel} names ${w}`);
    if (/\.(md|json)$/.test(f)) { const text = fs.readFileSync(f, 'utf8'); for (const w of forbidden) assert.ok(!text.includes(w), `${rel} mentions ${w}`); }
    else { const buf = fs.readFileSync(f); for (const w of forbidden) assert.ok(!buf.includes(Buffer.from(w)), `${rel} embeds ${w}`); }
  }
  // images: header and every cell label painted over
  const imgs = walkFiles(out1).filter((f) => f.endsWith('.png'));
  assert.equal(imgs.length, 3 + 2 * 2);
  for (const f of imgs) {
    const im = decodePNG(fs.readFileSync(f));
    const cells = made[0].r.sheet.models[0].cells.length;
    assert.equal(im.height, blockHeight(cells), 'only the primary model is shown');
    const flat = (x0, y0, w, h) => { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) { const o = (y * im.width + x) * 4; if (im.data[o] !== 32 || im.data[o + 1] !== 35 || im.data[o + 2] !== 42) return false; } return true; };
    assert.ok(flat(0, 0, im.width, SHEET.head), 'header band blank');
    const cols = Math.min(SHEET.columns, cells);
    for (let i = 0; i < cells; i++) assert.ok(flat(SHEET.gap + (i % cols) * (SHEET.size + SHEET.gap), SHEET.head + Math.floor(i / cols) * (SHEET.size + SHEET.lab + SHEET.gap), SHEET.size, SHEET.lab), `cell ${i} label blank`);
  }
  // the prompts are in the packet, with the task and the answer format, and without a word about who made it
  const ap = fs.readFileSync(walkFiles(path.join(out1, 'absolute')).find((f) => f.endsWith('prompt.md')), 'utf8');
  const pp = fs.readFileSync(walkFiles(path.join(out1, 'pairwise')).find((f) => f.endsWith('prompt.md')), 'utf8');
  assert.match(ap, /cargo crate/);
  for (const k of ['silhouette', 'proportion', 'originality', 'detail', 'colour', 'cohesion', 'overall']) assert.match(ap, new RegExp(`"${k}": <1-10>`));
  assert.match(ap, /shipped stylised low-poly sci-fi game/);
  assert.match(pp, /"winner": "A" \| "B" \| "tie"/);
  assert.match(pp, /carries no meaning/);
  assert.equal(ap, J.absolutePrompt({ title: loadBrief('crate').title, task: loadBrief('crate').prompt, cells: made[0].r.sheet.models[0].cells }));
  // reproducible: same seed, same ids and the same A/B order; another seed differs
  const p2 = J.prepare({ dir: judgeDir, out: out2, seed: 7 });
  const rel = (d) => walkFiles(d).map((f) => path.relative(d, f).replace(/\\/g, '/')).sort();
  assert.deepEqual(rel(out2), rel(out1));
  const k1 = JSON.parse(fs.readFileSync(p1.keyFile, 'utf8')), k2 = JSON.parse(fs.readFileSync(p2.keyFile, 'utf8'));
  assert.deepEqual(k2.absolute, k1.absolute);
  assert.deepEqual(k2.pairwise, k1.pairwise);
  const p3 = J.prepare({ dir: judgeDir, out: out3, seed: 8 });
  assert.notDeepEqual(Object.keys(JSON.parse(fs.readFileSync(p3.keyFile, 'utf8')).absolute), Object.keys(k1.absolute));
  // the A/B order is random across pairs and seeds
  const firsts = new Set();
  for (let s = 1; s <= 8; s++) {
    const o = path.join(tmp, `packet-seed-${s}`);
    const pr = J.prepare({ dir: judgeDir, out: o, seed: s });
    for (const v of Object.values(JSON.parse(fs.readFileSync(pr.keyFile, 'utf8')).pairwise)) firsts.add(v.a.group);
  }
  assert.equal(firsts.size, 2, 'both groups appear as A');
  t.diagnostic(`packet: ${p1.absolute} absolute, ${p1.pairwise} pairwise`);
  await fs.promises.writeFile(path.join(tmp, 'judge-packet-path.txt'), out1);
});

test('bench3d: item 6 ingest checks the judgement, unblinds it with the key, and the report shows the visual column and a sign test', { timeout: 240000 }, async () => {
  const out = path.join(tmp, 'packet-ingest');
  const p = J.prepare({ dir: judgeDir, out, seed: 3 });
  const key = JSON.parse(fs.readFileSync(p.keyFile, 'utf8'));
  const jf = path.join(out, 'judgement.json');
  const template = JSON.parse(fs.readFileSync(jf, 'utf8'));
  assert.ok(Object.values(template.absolute).every((x) => x.overall === null && ['silhouette', 'proportion', 'originality', 'detail', 'colour', 'cohesion'].every((c) => x[c] === null)));
  // not answered yet
  assert.throws(() => J.ingest({ packet: out }), /no answer yet/);
  // invalid answers
  const bad = JSON.parse(JSON.stringify(template));
  const aid = Object.keys(bad.absolute)[0];
  for (const score of [11, 0, 5.5, '7']) { bad.absolute[aid].score = score; assert.equal(J.checkJudgement(bad, key).problems.length >= 1, true, `score ${JSON.stringify(score)}`); }
  assert.match(J.checkJudgement({ absolute: { zzz: { score: 5 } }, pairwise: {} }, key).problems.join(' '), /unknown item zzz/);
  const pid0 = Object.keys(bad.pairwise)[0];
  bad.pairwise[pid0].winner = 'C';
  assert.match(J.checkJudgement(bad, key).problems.join(' '), /winner must be/);
  // a full judgement: alpha-model scores 8, beta-model 4; alpha wins both pairs
  const good = JSON.parse(JSON.stringify(template));
  for (const [id, info] of Object.entries(key.absolute)) good.absolute[id] = { score: info.subject === 'alpha-model' ? 8 : 4, notes: 'ok' };
  for (const [id, pr] of Object.entries(key.pairwise)) good.pairwise[id] = { winner: pr.a.subject === 'alpha-model' ? 'A' : 'B', notes: 'alpha reads better' };
  fs.writeFileSync(jf, JSON.stringify(good));
  const r = J.ingest({ packet: out });
  assert.equal(r.runs, 3);
  assert.equal(r.absolute, 3);
  assert.equal(r.pairwise, 2);
  const a1 = JSON.parse(fs.readFileSync(path.join(judgeDir, 'crate-alpha-model-a1', 'visual.json'), 'utf8'));
  const b1 = JSON.parse(fs.readFileSync(path.join(judgeDir, 'crate-beta-model-b1', 'visual.json'), 'utf8'));
  assert.equal(a1.absolute.score, 8);
  assert.equal(b1.absolute.score, 4);
  assert.deepEqual(a1.pairwise.map((x) => x.result), ['win']);
  assert.deepEqual(b1.pairwise.map((x) => x.result), ['loss', 'loss']);
  // report
  const { collectResults } = await load('report.mjs');
  const { signTest, pairwiseSummary } = await load('report.mjs');
  const items = collectResults(judgeDir);
  const table = renderTable(items);
  assert.match(table, /visual \(1-10\)/);
  assert.match(table, /\| 8 \|/);
  assert.match(table, /Blind pairwise judging/);
  assert.match(table, /alpha-model@[^ ]+ 2-0 beta-model@[^ ]+.*sign test p=0\.5/);
  const pw = pairwiseSummary(items);
  assert.equal(pw.length, 1);
  assert.deepEqual([pw[0].wins_a, pw[0].wins_b, pw[0].ties], [2, 0, 0]);
  // partial answers are accepted only with --partial; ties are counted as ties
  const out2 = path.join(tmp, 'packet-partial');
  const p2 = J.prepare({ dir: judgeDir, out: out2, seed: 4 });
  const k2 = JSON.parse(fs.readFileSync(p2.keyFile, 'utf8'));
  const part = JSON.parse(fs.readFileSync(path.join(out2, 'judgement.json'), 'utf8'));
  const firstPair = Object.keys(k2.pairwise)[0];
  part.pairwise[firstPair] = { winner: 'tie', notes: '' };
  fs.writeFileSync(path.join(out2, 'judgement.json'), JSON.stringify(part));
  assert.throws(() => J.ingest({ packet: out2 }), /no answer yet/);
  const rp = J.ingest({ packet: out2, partial: true });
  assert.equal(rp.pairwise, 1);
  assert.ok(rp.missing >= 1);
  // the sign test
  assert.equal(signTest(5, 0), 0.063);
  assert.equal(signTest(3, 3), 1);
  assert.equal(signTest(8, 2), 0.109);
  assert.equal(signTest(0, 0), null);
});

test('bench3d: item 7 sanity: honest builds pass, gaming builds stay under 30, a careful asset with other names passes', async (t) => {
  const score_ = async (brief, def, o) => (await evalFixture(brief, def, o)).comp.score;
  const honest = { crate: F.honestCrate(), terminal: F.honestTerminal(), corridor: F.honestCorridor(), rifle: F.honestRifle(), glove: F.honestGlove(), fighter: F.honestFighter() };
  for (const [id, def] of Object.entries(honest)) assert.equal(await score_(id, def), 100, id);
  const gaming = {
    'buried cubes': ['crate', F.buriedCrate()], 'substring names': ['crate', F.substringCrate()], 'thin tabs': ['crate', F.thinCrate()], 'floating parts': ['crate', F.farCrate()],
    'plain box crate': ['crate', { name: 'crate', parts: [{ type: 'box', name: 'body', w: 38, h: 22, d: 26, at: [0, 0, 0], color: '#777' }] }],
  };
  const got = {};
  for (const [label, [id, def]] of Object.entries(gaming)) { got[label] = await score_(id, def); assert.ok(got[label] < F.THRESHOLDS[2].gaming, `${label}: ${got[label]}`); }
  const careful = { 'lid=crate_lid': ['crate', R(F.honestCrate(), { lid: 'crate_lid' })], 'handles=grip': ['crate', R(F.honestCrate(), { handle_left: 'grip_left', handle_right: 'grip_right' })], 'keys key_N': ['terminal', F.unparentedKeysTerminal()], 'mag/scope': ['rifle', R(F.honestRifle(), { magazine: 'mag', optic: 'scope' })] };
  for (const [label, [id, def]] of Object.entries(careful)) { got[label] = await score_(id, def); assert.ok(got[label] >= 90, `${label}: ${got[label]}`); }
  t.diagnostic(JSON.stringify(got));
});

test('bench3d: the wrapper template and the shipped glb tools carry no hidden dependencies', () => {
  const src = fs.readFileSync(path.join(repo, 'scripts', 'bench3d', 'wrapper.template.mjs'), 'utf8');
  for (const m of src.matchAll(/from '([^']+)'/g)) assert.match(m[1], /^node:/, `wrapper imports only node builtins: ${m[1]}`);
  assert.ok(crateScript().length === 6 && typeof play === 'function');
});
