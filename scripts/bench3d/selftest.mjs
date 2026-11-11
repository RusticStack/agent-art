#!/usr/bin/env node
// Proves the harness without any LLM: a scripted "subject" plays the `crate` brief through the real CLI
// bridge (one process per call, debug logging on, one deliberate error), writes DONE.json, then
// score.mjs runs and the result is checked.
//   node scripts/bench3d/selftest.mjs [--no-sheet] [--keep] [--sheet-out <file.png>]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { parseArgs, isMain, BIN, readJSON, fwd } from './common.mjs';
import { prepareRun } from './prepare.mjs';
import { scoreRun, summaryLine } from './score.mjs';
import { collectResults, renderTable, publish } from './report.mjs';
import { decodePNG } from '../../src/png.js';

/** The scripted subject's calls: [tool, args, note]. The 3rd is meant to fail. */
export function crateScript() {
  const P = (type, name, w, h, d, at, color) => ({ type, name, w, h, d, at, color });
  const parts = [
    P('box', 'body', 38, 18, 26, [0, 0, 0], '#4a5560'),
    P('box', 'lid', 40, 3, 28, [0, 18, 0], '#5d6a76'),
    P('box', 'corner_1', 3, 21, 3, [-19, 0, -12.5], '#2c3238'), P('box', 'corner_2', 3, 21, 3, [19, 0, -12.5], '#2c3238'),
    P('box', 'corner_3', 3, 21, 3, [-19, 0, 12.5], '#2c3238'), P('box', 'corner_4', 3, 21, 3, [19, 0, 12.5], '#2c3238'),
    P('box', 'handle_left', 2, 4, 10, [-20.5, 10, 0], '#1d2125'), P('box', 'handle_right', 2, 4, 10, [20.5, 10, 0], '#1d2125'),
    P('box', 'latch_1', 4, 6, 2, [-8, 12, 14], '#9aa3ab'), P('box', 'latch_2', 4, 6, 2, [8, 12, 14], '#9aa3ab'),
    P('box', 'label_plate', 12, 6, 0.5, [0, 6, 13.25], '#d8d2b0'), P('box', 'hazard_stripe', 38, 2, 0.5, [0, 2, 13.25], '#d9a21b'),
  ];
  return [
    ['art_help', {}, 'read the help index'],
    ['art_help', { topic: '3d' }, 'read the 3d guide'],
    ['art_model', { action: 'update', name: 'crate_missing', add: [] }, 'deliberate error: the model does not exist yet'],
    ['art_model', { action: 'create', name: 'crate', origin: 'bottom', parts }, 'build the crate'],
    ['art_model', { action: 'preview', name: 'crate', views: ['iso'], size: 256 }, 'look at it', 'view_iso.png'],
    ['art_model', { action: 'export', name: 'crate' }, 'export the glb'],
  ];
}

/** Play a script through the CLI bridge exactly as the prepared prompt tells a subject to. */
export function playScript(runDir, manifest, script) {
  const results = [];
  for (const [i, [tool, args, note, out]] of script.entries()) {
    const argv = [BIN, 'tool', tool, JSON.stringify(args), '--out', path.join(runDir, 'views', out || `view_${i}.png`)];
    const r = spawnSync(process.execPath, argv, { encoding: 'utf8', timeout: 90000, env: { ...process.env, ...manifest.cli.env } });
    results.push({ tool, note, code: r.status, stderr: (r.stderr || '').slice(0, 300) });
  }
  fs.writeFileSync(path.join(runDir, 'DONE.json'), JSON.stringify({ models: ['crate'], notes: 'scripted selftest subject' }));
  return results;
}

export async function runSelftest({ sheet = true, keep = false, log = () => {}, base } = {}) {
  const tmp = base || fs.mkdtempSync(path.join(os.tmpdir(), 'aa-bench3d-'));
  try {
    const { runDir, manifest } = prepareRun('crate', { subject: 'scripted-selftest', out: tmp, run: 'selftest-crate' });
    // the prompt carries the brief and the operating note
    const prompt = fs.readFileSync(path.join(runDir, 'subject-prompt.md'), 'utf8');
    assert.match(prompt, /cargo crate/);
    assert.match(prompt, /DONE\.json/);
    assert.ok(prompt.includes(fwd(path.join(runDir, 'home'))), 'the prompt names this run\'s workspace');
    assert.ok(!fs.readdirSync(path.join(runDir, 'home')).length, 'the workspace starts empty');

    const played = playScript(runDir, manifest, crateScript());
    assert.deepEqual(played.map((p) => p.code), [0, 0, 1, 0, 0, 0], `scripted calls: ${JSON.stringify(played)}`);
    assert.ok(fs.existsSync(path.join(runDir, 'DONE.json')));

    const r = await scoreRun(runDir, { noSheet: !sheet });
    const second = await scoreRun(runDir, { noSheet: !sheet });
    log(summaryLine(r));

    // process metrics from the debug log
    assert.equal(r.process.session_match, true);
    assert.equal(r.process.calls, 6);
    assert.equal(r.process.by_tool.art_help, 2);
    assert.equal(r.process.by_tool.art_model, 4);
    assert.equal(r.process.by_action['art_model preview'], 1);
    assert.equal(r.process.previews, 1);
    assert.equal(r.process.errors.count, 1);
    assert.match(r.process.errors.first[0], /crate_missing/);
    assert.deepEqual(r.process.help.topics, ['3d']);
    assert.equal(r.process.help.index_reads, 1);
    assert.ok(r.process.tokens_est.total > 0 && r.process.tokens_est.out > 0 && r.process.tokens_est.in_image > 0);
    assert.ok(r.process.wall.first_call_to_end_s > 0);

    // deliverables and requirements
    const byId = Object.fromEntries(r.deliverables.checks.map((c) => [c.id, c]));
    for (const id of ['model:crate', 'export_exists:crate', 'export_valid:crate', 'export_current:crate', 'listed:crate', 'done_file']) assert.equal(byId[id]?.ok, true, `${id}: ${JSON.stringify(byId[id])}`);
    const req = Object.fromEntries(r.requirements.map((x) => [x.id, x]));
    assert.equal(req.lid_node.ok, true, JSON.stringify(req.lid_node));
    assert.equal(req.handle_node.ok, true, JSON.stringify(req.handle_node));
    assert.equal(req.latch_node.ok, true);
    assert.equal(req.size_longest.ok, true, JSON.stringify(req.size_longest));
    assert.equal(req.size_height.ok, true, JSON.stringify(req.size_height));
    assert.equal(req.materials.ok, true);

    // asset metrics
    const a = r.assets.crate;
    assert.equal(a.builds, true);
    assert.equal(a.triangles, 12 * 12);
    assert.equal(a.parts, 12);
    assert.ok(a.rig.nodes.some((n) => n.name === 'lid'));
    assert.ok(a.longest_m > 1.1 && a.longest_m < 1.4, `longest ${a.longest_m}`);
    assert.ok(['atlas', 'per_part', 'none'].includes(a.unwrap.state));
    assert.ok(a.uv_check.score >= 0 && a.uv_check.score <= 100, JSON.stringify(a.uv_check));
    assert.ok(a.export.bytes > 1000);

    // critique: used when this build has it, an explicit null with a reason otherwise
    if (r.critique.available) assert.equal(typeof r.critique.score, 'number'); else { assert.equal(r.critique.score, null); assert.ok(r.critique.reason); }

    // composite
    assert.equal(r.composite.gate.pass, true);
    assert.ok(Number.isInteger(r.score) && r.score > 0 && r.score <= 100, `score ${r.score}`);
    assert.equal(r.budget.calls, 6);

    // the sheet
    if (sheet) {
      assert.ok(r.sheet.file, JSON.stringify(r.sheet.notes));
      const png = fs.readFileSync(path.join(runDir, r.sheet.file));
      const dec = decodePNG(png);
      assert.ok(png.length > 20000, `sheet is ${png.length} bytes`);
      assert.ok(dec.width >= 1500 && dec.height >= 512, `sheet is ${dec.width}x${dec.height}`);
      assert.deepEqual(r.sheet.models[0].cells.slice(0, 5), ['iso', 'front', 'side', 'back', 'top']);
      assert.ok(r.sheet.models[0].cells.length >= 6, `cells ${r.sheet.models[0].cells}`);
      let colours = new Set();
      for (let i = 0; i < dec.data.length; i += 4 * 97) colours.add(dec.data[i] << 16 | dec.data[i + 1] << 8 | dec.data[i + 2]);
      assert.ok(colours.size > 20, 'the sheet has content, not a flat fill');
    }

    // determinism: the same run scored twice differs only in scored_at
    const strip = (x) => JSON.stringify({ ...x, scored_at: null });
    assert.equal(strip(second), strip(r), 'scoring twice gives the same result');
    assert.equal(fs.readFileSync(path.join(runDir, 'result.json'), 'utf8').includes('"scored_at"'), true);

    // a run that never finished and built nothing fails the gate and scores 0
    const empty = prepareRun('crate', { subject: 'scripted-empty', out: tmp, run: 'selftest-empty' });
    const e = await scoreRun(empty.runDir, { noSheet: true });
    assert.equal(e.score, 0);
    assert.equal(e.composite.gate.pass, false);
    assert.equal(e.finished, false);
    assert.equal(e.process.calls, 0);

    // report: table with a baseline delta, compact publish into a temp folder
    const items = collectResults(tmp);
    assert.equal(items.length, 2);
    const table = renderTable(items, { baseline: 'scripted-selftest' });
    assert.match(table, /\| crate \| scripted-selftest \(baseline\) \| 9\d \|/);
    assert.match(table, /\| crate \| scripted-empty \| 0 \(-\d+/);
    const pub = publish(items, { label: 'selftest', date: '2026-01-01', outDir: path.join(tmp, 'published') });
    const pj = readJSON(pub.file);
    assert.equal(pj.runs.length, 2);
    assert.ok(pj.runs[0].process.calls !== undefined && !JSON.stringify(pj).includes(tmp.replace(/\\/g, '/')), 'published record holds no local paths');
    if (sheet) {
      assert.equal(pub.sheets.length, 1);
      const small = fs.statSync(path.join(tmp, 'published', pub.sheets[0])).size;
      assert.ok(small < 400000, `published sheet is ${small} bytes`);
    }

    const keepSheet =sheet && r.sheet.file ? path.join(runDir, r.sheet.file) : null;
    return { result: r, runDir, sheetFile: keepSheet, tmp, kept: keep };
  } finally {
    if (!keep && !base) { /* removal happens in the caller after the sheet was copied */ }
  }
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
