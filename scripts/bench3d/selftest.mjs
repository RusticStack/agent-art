#!/usr/bin/env node
// Proves the harness without any LLM: a scripted "subject" plays the `crate` brief through the real
// wrapper (aa.mjs, one process per call, JSON from a file), including a deliberate tool error and a
// malformed-JSON call, then score.mjs runs on the delivered .glb and the result is checked.
//   node scripts/bench3d/selftest.mjs [--no-sheet] [--keep] [--sheet-out <file.png>]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { parseArgs, isMain, readJSON, fwd, REPO } from './common.mjs';
import { prepareRun } from './prepare.mjs';
import { scoreRun, summaryLine } from './score.mjs';
import { collectResults, renderTable, publish } from './report.mjs';
import { aa, callTool, finish, crateScript, play } from './driver.mjs';
import { controlDirFor } from './control.mjs';
import { runBench02 } from './selftest02.mjs';
import { decodePNG } from '../../src/png.js';
import { Engine } from '../../src/engine.js';
import { assetMetrics } from './metrics.mjs';
import * as F from './fixtures.mjs';

export { crateScript };

export async function runSelftest({ sheet = true, keep = false, log = () => {}, base } = {}) {
  const tmp = base || fs.mkdtempSync(path.join(os.tmpdir(), 'aa-bench3d-'));
  const { runDir, manifest, prompt } = await prepareRun('crate', { subject: 'scripted-selftest', out: tmp, run: 'selftest-crate' });
  // the prompt carries the brief and one command; it names no repository path and no control directory
  assert.match(prompt, /cargo crate/);
  assert.match(prompt, /aa\.mjs/);
  assert.ok(!prompt.includes(fwd(REPO)), 'the prompt does not print the repository path');
  assert.ok(!prompt.includes('.control'), 'the prompt does not name the control directory');
  assert.ok(!fs.readdirSync(path.join(runDir, 'home')).length, 'the workspace starts empty');
  assert.ok(manifest.port > 1023 && manifest.port !== 7420);

  // the play: 6 scripted calls (one error), a call with malformed inline JSON, an `op` call, then done
  const script = crateScript();
  const codes = play(runDir, script);
  assert.deepEqual(codes, script.map((s) => s[2]), `scripted calls: ${codes}`);
  const bad = callTool(runDir, 'art_model', '{action:"info"', { via: 'inline' });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /not valid/);
  const op = aa(runDir, ['op', 'model_list']);
  assert.equal(op.status, 0, op.stderr);
  assert.equal(finish(runDir, ['crate']).status, 0);

  const r = await scoreRun(runDir, { noSheet: !sheet });
  const second = fs.readFileSync(path.join(runDir, 'result.json'), 'utf8');
  const r2 = await scoreRun(runDir, { noSheet: !sheet });
  log(summaryLine(r));
  assert.equal(r.status, 'scored');

  // process metrics from the wrapper's signed log: every invocation counts, also the bad JSON, the error and the op call
  assert.equal(r.process.calls, 8);
  assert.equal(r.process.by_tool.art_help, 2);
  assert.equal(r.process.by_tool.art_model, 5);
  assert.equal(r.process.by_tool.model_list, 1);
  assert.equal(r.process.by_action['art_model preview'], 1);
  assert.equal(r.process.errors.count, 2);
  assert.equal(r.process.errors.parse_failures, 1);
  assert.match(r.process.errors.first.join(' '), /crate_missing/);
  assert.deepEqual(r.process.help.topics, ['3d']);
  assert.equal(r.process.help.index_reads, 1);
  assert.equal(r.process.finished, true);
  assert.ok(r.process.tokens_est.total > 0 && r.process.tokens_est.out > 0);
  assert.ok(r.process.wall.first_call_to_end_s > 0);
  assert.equal(r.process.crosscheck.ok, true, JSON.stringify(r.process.crosscheck));

  // deliverables: the file the tool wrote, valid, unmodified, current
  const byId = Object.fromEntries(r.deliverables.checks.map((c) => [c.id, c]));
  for (const id of ['model:crate', 'export_exists:crate', 'export_unmodified:crate', 'export_valid:crate', 'export_matches:crate']) assert.equal(byId[id]?.ok, true, `${id}: ${JSON.stringify(byId[id])}`);
  const req = Object.fromEntries(r.requirements.map((x) => [x.id, x]));
  for (const x of r.requirements) assert.equal(x.ok, true, `${x.id}: ${JSON.stringify(x.measured)}`);
  assert.equal(req.lid.measured.passing, 1);

  // asset metrics: workspace and delivered file
  const a = r.assets.crate;
  assert.equal(a.builds, true);
  // (twelve bevelled boxes: more than twelve plain ones; the delivered file has what the workspace built)
  assert.ok(a.triangles > 12 * 12, `triangles ${a.triangles}`);
  assert.equal(a.delivered.triangles, a.triangles);
  assert.ok(a.delivered.longest_m > 1.1 && a.delivered.longest_m < 1.4, `longest ${a.delivered.longest_m}`);
  assert.ok(a.delivered.materials >= 1 && a.delivered.draw_calls >= 1);
  assert.ok(a.export.bytes > 1000);

  // critique: used when this build has it, an explicit null with a reason otherwise
  if (r.critique.available) { assert.equal(typeof r.critique.score, 'number'); assert.equal(r.formula_version, 3); } else { assert.equal(r.critique.score, null); assert.ok(r.critique.reason); assert.equal(r.formula_version, 2); }
  // the honest crate is clean: the critique agrees (formula 3)
  if (r.critique.available) assert.ok(r.critique.score >= F.threshold(r, 'critique_min'), `critique ${r.critique.score}: ${JSON.stringify((r.critique.issues || []).slice(0, 3))}`);

  // composite (thresholds per formula version: fixtures.mjs THRESHOLDS)
  assert.equal(r.composite.gate.pass, true);
  assert.equal(r.composite.f_critical, 1);
  assert.ok(Number.isInteger(r.score) && r.score >= F.threshold(r, 'honest') && r.score <= 100, `score ${r.score} (formula ${r.formula_version})`);
  assert.equal(r.budget.calls, 8);

  // the sheet
  if (sheet) {
    assert.ok(r.sheet.file, JSON.stringify(r.sheet.notes));
    const png = fs.readFileSync(path.join(runDir, r.sheet.file));
    const dec = decodePNG(png);
    assert.ok(png.length > 20000, `sheet is ${png.length} bytes`);
    assert.ok(dec.width >= 1500 && dec.height >= 400, `sheet is ${dec.width}x${dec.height}`);
    assert.deepEqual(r.sheet.models[0].cells.slice(0, 5), ['iso', 'front', 'side', 'back', 'top']);
    assert.ok(r.sheet.models[0].cells.some((c) => c.startsWith('detail')), `cells ${r.sheet.models[0].cells}`);
    const colours = new Set();
    for (let i = 0; i < dec.data.length; i += 4 * 97) colours.add(dec.data[i] << 16 | dec.data[i + 1] << 8 | dec.data[i + 2]);
    assert.ok(colours.size > 20, 'the sheet has content, not a flat fill');
  }

  // determinism: the same run scored twice, and a copy of the run with its control record, give the same bytes
  assert.equal(JSON.stringify(r2), JSON.stringify(r), 'scoring twice gives the same result');
  assert.equal(fs.readFileSync(path.join(runDir, 'result.json'), 'utf8'), second);
  const copyBase = path.join(tmp, 'copy');
  const copyRun = path.join(copyBase, 'selftest-crate');
  fs.cpSync(runDir, copyRun, { recursive: true });
  fs.cpSync(controlDirFor(runDir), controlDirFor(copyRun), { recursive: true });
  const rc = await scoreRun(copyRun, { noSheet: !sheet });
  assert.equal(fs.readFileSync(path.join(copyRun, 'result.json'), 'utf8'), second, 'a copied run scores identically');
  assert.equal(rc.score, r.score);

  // a run that never started fails the gate and scores 0
  const empty = await prepareRun('crate', { subject: 'scripted-empty', out: tmp, run: 'selftest-empty' });
  const e = await scoreRun(empty.runDir, { noSheet: true });
  assert.equal(e.score, 0);
  assert.equal(e.composite.gate.pass, false);
  assert.equal(e.finished, false);
  assert.equal(e.process.calls, 0);

  // report: table with n, a baseline delta, compact publish into a temp folder
  const items = collectResults(tmp).filter((x) => !x.dir.includes(`${path.sep}copy${path.sep}`));
  assert.equal(items.length, 2);
  const table = renderTable(items, { baseline: 'scripted-empty' });
  // the empty run built nothing, so no critique ran on it: formula 2. The selftest run is formula 3 when
  // this checkout has the critique, and scores of different formulas are never compared (no delta)
  if (r.formula_version === 3) {
    assert.match(table, /\| crate \| scripted-selftest \| [0-9a-f]{7}(\+dirty)? \| 1 \(n<3\) \| \d+ \|/);
    assert.match(table, /no comparison: the baseline was scored on [0-9a-f]{6}\/f2\/\S+, this row on [0-9a-f]{6}\/f3\+critique\//);
  } else assert.match(table, /\| crate \| scripted-selftest \| [0-9a-f]{7}(\+dirty)? \| 1 \(n<3\) \| \d+ \(\+\d+/);
  const pub = publish(items, { label: 'selftest', date: '2026-01-01', outDir: path.join(tmp, 'published') });
  const pj = readJSON(pub.file);
  assert.equal(pj.runs.length, 2);
  assert.ok(pj.runs[0].process.calls !== undefined && !JSON.stringify(pj).includes(tmp.replace(/\\/g, '/')), 'published record holds no local paths');
  if (sheet) {
    assert.equal(pub.sheets.length, 1);
    const small = fs.statSync(path.join(tmp, 'published', pub.sheets[0])).size;
    assert.ok(small < 600000, `published sheet is ${small} bytes`);
  }

  // benchmark 0.2: sheet options, six-mark and multi-judge judging, sameness, the new check kinds and briefs
  if (sheet) assert.equal(r.sheet.renderer, 'lit', 'the default sheet is the lit layout');
  const b02 = path.join(tmp, 'b02');
  fs.mkdirSync(b02, { recursive: true });
  await runBench02({ tmp: b02, sheetFile: sheet && r.sheet.file ? path.join(runDir, r.sheet.file) : null, log });
  await smoothMetricsCheck();
  return { result: r, runDir, sheetFile: sheet && r.sheet.file ? path.join(runDir, r.sheet.file) : null, tmp, kept: keep };
}

/** Style smooth (P0.1): size from size_m, texel density from the model's texel_density (per-part and atlas). */
export async function smoothMetricsCheck() {
  // its own temp home (the engine's debounced canvas saves may land after the run folder is removed)
  const e = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'aa-bench3d-smooth-')) });
  e.run('create', { name: 'tex', width: 16, height: 16 });
  e.run('model_create', { name: 'pp', unwrap: false, style: 'smooth', texel_density: 256, parts: [{ type: 'box', w: 1.2, h: 0.6, d: 0.8, texture: 'tex' }] });
  e.run('model_create', { name: 'at', style: 'smooth', texel_density: 128, parts: [{ type: 'box', w: 1.2, h: 0.6, d: 0.8, texture: 'tex' }] });
  const exportDir = path.join(e.home, 'export');
  const pp = await assetMetrics(e, 'pp', { exportDir }), at = await assetMetrics(e, 'at', { exportDir });
  assert.deepEqual(pp.size_m, [1.2, 0.6, 0.8]);
  assert.equal(pp.texel_density_per_m, 256);
  assert.equal(at.unwrap.state, 'atlas');
  assert.equal(at.texel_density_per_m, 128);
  assert.match(pp.texel_density_basis, /style smooth/);
}

if (isMain(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2), { bools: ['no-sheet', 'keep'] });
  try {
    const t0 = Date.now();
    const s = await runSelftest({ sheet: !args['no-sheet'], keep: !!args.keep, log: console.log });
    if (args['sheet-out'] && s.sheetFile) { fs.mkdirSync(path.dirname(path.resolve(args['sheet-out'])), { recursive: true }); fs.copyFileSync(s.sheetFile, args['sheet-out']); console.log(`sheet copied to ${path.resolve(args['sheet-out'])}`); }
    if (args.keep) console.log(`kept ${s.runDir}`); else fs.rmSync(s.tmp, { recursive: true, force: true });
    console.log(`bench3d selftest passed in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  } catch (e) {
    console.error(`selftest FAILED: ${e.stack || e.message}`);
    process.exit(1);
  }
}
