#!/usr/bin/env node
// Score a finished run:
//   node scripts/bench3d/score.mjs <run dir> [--control <dir>] [--layout lit|classic] [--renderer <id>] [--no-sheet] [--json]
// Writes <run>/result.json (and <run>/sheet.png). Deterministic: scoring the same run (or a copy of it
// with its control directory) twice gives a byte-identical result.json; every time in it comes from the
// signed control log.
//
// What is trusted: the repository's briefs/<id>.json (requirements and budget), the control directory
// (signed manifest, hash-chained call log written by the wrapper). What is not: anything inside the run
// directory the subject could edit. A run whose manifest, call log, wrapper or prompt does not verify is
// reported as TAMPERED and not scored. The asset that is scored is the delivered .glb, which must be
// byte for byte what the tool's export call wrote and must match the scorer's own export of the
// workspace model, so a file swapped in after the fact fails the gate.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { parseArgs, isMain, stableStringify, r2, clamp, primaryOf, fwd, loadBrief, hashOf, toolVersion, isInside } from './common.mjs';
import { controlDirFor, readControl, readLog, digestDir } from './control.mjs';
import { processMetrics } from './process.mjs';
import { snapshotHome, deliveredMetrics } from './metrics.mjs';
import { deliverableChecks, geometryContext, evalRequirements, NEAR_FACTOR } from './checks.mjs';
import { readModel } from './glbread.mjs';
import { detectCritique, CRITIQUE_BUDGET_MS, CRITIQUE_RETRY_BUDGET_MS } from './critique.mjs';
import { detailCamera, sheetFlags, rendererOf } from './sheet.mjs';
import { runJob, DEFAULT_TIMEOUT_S } from './jobs.mjs';

/** Formula 2: requirements (critical ones count double and each failed one halves the score) + budget. Formula 3: the critique enters quality. */
export const FORMULA_VERSION = 2;
/** The mechanical composite measures task completion (does the delivered file have what was asked for), not how good it looks: the blind visual judging (judge.mjs) measures that. */
export const FORMULA_WITH_CRITIQUE = 3;
/** Documented in README.md. Changing them needs a new formula version and a re-score of old runs. */
export const WEIGHTS = { critique_in_quality: 0.7, requirements_in_quality: 0.3, quality: 0.85, budget: 0.15, critical_weight: 2, critical_failure_factor: 0.5 };
/** Formula 3, a critique that did not finish: each unfinished check counts as failed and halves the partial score (like a failed critical requirement). */
export const UNFINISHED_CHECK_FACTOR = 0.5;

/**
 * The critique number formula 3 uses: {score, incomplete, unfinished}. score is null only when the
 * scoring build has no critique (formula 2: runs recorded before the critique existed). A critique that
 * ran out of time is never dropped: its partial score (100 when no check finished) times 0.5 per
 * unfinished check. A critique that scored nothing (not_scored) is an error, not a silent fallback.
 */
export function critiqueScore(critique) {
  if (!critique || !critique.available) return { score: null, incomplete: false, unfinished: [] };
  if (typeof critique.score === 'number' && critique.verdict !== 'incomplete') return { score: clamp(critique.score, 0, 100), incomplete: false, unfinished: [] };
  if (critique.verdict === 'incomplete') {
    const unfinished = Array.isArray(critique.incomplete) && critique.incomplete.length ? critique.incomplete : String(critique.reason || '').replace(/^incomplete:\s*/, '').split(',').map((s) => s.trim()).filter(Boolean);
    const partial = typeof critique.partial_score === 'number' ? clamp(critique.partial_score, 0, 100) : 100;
    return { score: r2(partial * UNFINISHED_CHECK_FACTOR ** Math.max(1, unfinished.length)), incomplete: true, unfinished };
  }
  throw new Error(`the critique gave no score (verdict ${critique.verdict ?? '?'}${critique.reason ? `: ${critique.reason}` : ''}); scoring stops rather than drop to formula 2`);
}
/** Score bands (README.md): what a number means. */
export const BANDS = [[80, 'strong'], [60, 'usable'], [30, 'weak'], [0, 'fail']];
export const bandOf = (score) => (score === null || score === undefined ? null : BANDS.find(([min]) => score >= min)[1]);
const MAX_GEOMETRY_TRIANGLES = 1500000;

const sha12 = (buf) => crypto.createHash('sha1').update(buf).digest('hex').slice(0, 12);

/** 0-100: how well the run stayed inside its call and time budgets (an over-budget run loses points in proportion). */
export function budgetScore(process_, budget) {
  const over = (used, max) => (used == null || !max ? null : used <= max ? 100 : clamp(100 - (100 * (used - max)) / max, 0, 100));
  const calls = over(process_.calls, budget.max_calls);
  const minutes = over(process_.wall.first_call_to_end_s == null ? null : process_.wall.first_call_to_end_s / 60, budget.max_minutes);
  const parts = [calls, minutes].filter((v) => v !== null);
  return { score: parts.length ? r2(parts.reduce((s, v) => s + v, 0) / parts.length) : null, calls_score: calls, time_score: minutes, calls: process_.calls, max_calls: budget.max_calls, minutes: process_.wall.first_call_to_end_s == null ? null : r2(process_.wall.first_call_to_end_s / 60), max_minutes: budget.max_minutes };
}

/**
 * Composite 0-100, every component kept separate:
 *   gate          every gate deliverable check passes (model builds, .glb written by the tool, valid, unmodified, current); else score 0
 *   requirements  weighted share of passing requirements (critical ones weigh 2), 0-100
 *   f_critical    0.5 ^ (number of failed critical requirements)
 *   critique      the geometry critique score (0-100) when the scoring engine has it, else null; a
 *                 critique that did not finish counts (critiqueScore: partial score, unfinished checks
 *                 as failed) and the row says critique_incomplete
 *   quality       critique used: 0.7 * critique + 0.3 * requirements; otherwise requirements
 *   budget        calls and minutes against the brief's budget (0-100)
 *   score         round(f_critical * (0.85 * quality + 0.15 * budget)), 0 when the gate fails
 * formula_version is 2 without the critique and 3 with it: scores of different versions are never averaged.
 */
export function composite({ checks, requirements, critique, budget }) {
  const gateFails = checks.filter((c) => c.gate && !c.ok).map((c) => c.id);
  const w = (r) => r.weight ?? (r.critical ? WEIGHTS.critical_weight : 1);
  const credit = (r) => (r.ok ? (r.near ? NEAR_FACTOR : 1) : 0);
  const total = requirements.reduce((s, r) => s + w(r), 0);
  const okW = requirements.reduce((s, r) => s + w(r) * credit(r), 0);
  const reqScore = total ? r2((100 * okW) / total) : 0;
  const failedCritical = requirements.filter((r) => r.critical && !r.ok);
  const fCritical = WEIGHTS.critical_failure_factor ** failedCritical.length;
  const { score: crit, incomplete: critIncomplete, unfinished } = critiqueScore(critique);
  const quality = crit !== null ? r2(WEIGHTS.critique_in_quality * crit + WEIGHTS.requirements_in_quality * reqScore) : reqScore;
  const b = budget.score ?? 100;
  const raw = fCritical * (WEIGHTS.quality * quality + WEIGHTS.budget * b);
  const score = gateFails.length ? 0 : Math.round(raw);
  return {
    formula_version: crit !== null ? FORMULA_WITH_CRITIQUE : FORMULA_VERSION,
    weights: WEIGHTS,
    gate: { pass: gateFails.length === 0, failed: gateFails },
    requirements: { score: reqScore, passed: requirements.filter((r) => r.ok).length, total: requirements.length, critical_failed: failedCritical.map((r) => r.id), near_names: requirements.filter((r) => r.ok && r.near).map((r) => r.id) },
    f_critical: fCritical,
    critique: crit,
    critique_used: crit !== null,
    ...(critIncomplete ? { critique_incomplete: true, critique_unfinished: unfinished } : {}),
    quality,
    budget: b,
    score,
    completion: score,
    band: gateFails.length ? 'fail' : bandOf(score),
  };
}

/** The last successful export call per model, from the control log. */
export function exportsOf(records) {
  const by = {};
  for (const r of records) {
    if (r.type !== 'call' || r.exit !== 0) continue;
    for (const e of [...(r.export ? [r.export] : []), ...(r.exports || [])]) {
      const model = e.model || (e.file ? path.basename(e.file).replace(/\.glb$/i, '') : null);
      if (model) by[model] = { ...e, model, seq: r.seq };
    }
  }
  return by;
}

const head = (manifest, extra) => ({ schema: 2, run_id: manifest?.run_id ?? null, brief: manifest?.brief ?? null, subject: manifest?.subject ?? null, tool: manifest?.subject_tool ?? null, ...extra });

/** Everything that must verify before a run may be scored. -> problems[] */
export function tamperProblems({ runDir, manifest, ctlProblems, logProblems }) {
  const problems = [...ctlProblems, ...logProblems];
  const wrapper = path.join(runDir, 'aa.mjs'), prompt = path.join(runDir, 'subject-prompt.md');
  try { if (sha12(fs.readFileSync(wrapper)) !== manifest.wrapper_hash) problems.push('aa.mjs (the wrapper) was changed after prepare'); } catch { problems.push('aa.mjs (the wrapper) is missing from the run directory'); }
  try { if (sha12(fs.readFileSync(prompt, 'utf8')) !== manifest.prompt_hash) problems.push('subject-prompt.md was changed after prepare'); } catch { problems.push('subject-prompt.md is missing from the run directory'); }
  return problems;
}

export async function scoreRun(runDir, opts = {}) {
  runDir = path.resolve(runDir);
  const controlDir = opts.control ? path.resolve(opts.control) : controlDirFor(runDir);
  const writeResult = (result) => { fs.writeFileSync(path.join(runDir, 'result.json'), stableStringify(result)); return result; };
  let ctl;
  try { ctl = readControl(controlDir); } catch (e) {
    return writeResult({ schema: 2, status: 'unverifiable', score: null, run_id: path.basename(runDir), problems: [e.message], note: 'no control record: the run cannot be verified, so it is not scored' });
  }
  const { manifest, secret } = ctl;
  const log = readLog(controlDir, secret, { home0: manifest.home0 });
  const problems = tamperProblems({ runDir, manifest, ctlProblems: ctl.problems, logProblems: log.problems });
  if (problems.length) return writeResult(head(manifest, { status: 'tampered', score: null, problems, note: 'the run was changed after it was prepared or logged: reported as tampered, not scored' }));

  // the rules come from this repository, never from the run directory
  const brief = loadBrief(manifest.brief);
  const flags = [];
  const briefHash = hashOf(brief);
  if (briefHash !== manifest.brief_hash) flags.push(`the brief changed since the run was prepared (prepared against ${manifest.brief_hash}, scored against ${briefHash}): the score is not comparable with runs of the other version`);
  const home = path.join(runDir, 'home');
  const records = log.records;
  const proc = processMetrics({ records, manifest, home });
  // a run whose workspace or tool log does not match the signed call log cannot be verified: not scored (the evidence is in the problems)
  const unverifiable = [...log.workspace];
  const finalHome = digestDir(home);
  if (log.last_home !== null && finalHome !== log.last_home) unverifiable.push('the workspace changed after the last aa.mjs call (a direct call of the tool or a hand edit of a model or canvas)');
  for (const f of proc.crosscheck.flags) unverifiable.push(`process log: ${f}`);
  if (unverifiable.length) return writeResult(head(manifest, { status: 'unverifiable', score: null, problems: unverifiable, note: 'the workspace or the tool log does not match the signed call log, so the run cannot be verified and is not scored' }));
  const done = records.filter((r) => r.type === 'done').pop() || null;
  const doneFile = path.join(runDir, 'DONE.json');
  proc.done_file_present = fs.existsSync(doneFile);
  const usageFile = path.join(runDir, 'subject-usage.json');
  let subjectUsage = null;
  try { subjectUsage = fs.existsSync(usageFile) ? JSON.parse(fs.readFileSync(usageFile, 'utf8')) : null; } catch { subjectUsage = null; }

  const exportsBy = exportsOf(records);
  const primary = primaryOf(brief).name;
  const names = [...new Set([...brief.deliverables.models.map((m) => m.name), ...(done?.models || [])])].slice(0, 8);
  const timeoutS = Number(opts.timeoutS || DEFAULT_TIMEOUT_S);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'bench3d-score-'));
  try {
    // measurements run on a snapshot of the workspace, in a worker with a timeout
    const snap = snapshotHome(home, path.join(scratch, 'home'));
    const exportDir = path.join(scratch, 'exports');
    fs.mkdirSync(exportDir, { recursive: true });
    const exportArgs = Object.fromEntries(Object.entries(exportsBy).map(([k, v]) => [k, v.args || {}]));
    let ws;
    try {
      // (the stage holds the critique and its one retry: its timeout leaves room for both)
      ws = await runJob('workspace', { snap, names, exportDir, primary, wantWalk: false, brief, exportArgs }, { timeoutS: Math.max(timeoutS, (CRITIQUE_BUDGET_MS + CRITIQUE_RETRY_BUDGET_MS) / 1000 + 60) });
    } catch (e) {
      if (!e.timeout) throw e;
      flags.push(`scoring stage "workspace" ${e.message}`);
      // a timed-out stage still had a critique when the build has one: it counts as unfinished, never as absent (formula 2)
      const cap = detectCritique();
      ws = { metrics: Object.fromEntries(names.map((n) => [n, { name: n, exists: true, builds: false, error: `scoring timed out after ${timeoutS} s` }])), critique: cap.available ? { available: true, source: cap.source, score: null, verdict: 'incomplete', reason: 'incomplete: the scoring stage timed out', incomplete: ['all checks'] } : null, critique_error: null };
    }
    if (ws.critique_error) throw new Error(`the geometry critique failed on the primary model (${ws.critique_error}); scoring stops rather than score without it silently`);
    const metricsByModel = ws.metrics;
    const critique = ws.critique || { available: false, reason: 'the scoring build has no asset critique', score: null };

    // the delivered files and the scorer's own export of each model
    const delivered = {}, current = {}, deliveredErrors = {};
    for (const d of brief.deliverables.exports || []) {
      const rec = exportsBy[d.model];
      if (rec?.file_rel) {
        const file = path.resolve(runDir, rec.file_rel);
        if (isInside(file, runDir) && fs.existsSync(file)) {
          try { delivered[d.model] = readModel(fs.readFileSync(file)); } catch (e) { deliveredErrors[d.model] = String(e.message).slice(0, 200); }
        }
      }
      const cur = path.join(exportDir, `${d.model}.glb`);
      if (metricsByModel[d.model]?.builds && fs.existsSync(cur)) { try { current[d.model] = readModel(fs.readFileSync(cur)); } catch { /* compared as missing */ } }
    }
    const checks = deliverableChecks({ brief, runDir, exportsBy, metricsByModel, delivered, current });
    for (const [m, why] of Object.entries(deliveredErrors)) flags.push(`the delivered file of ${m} could not be read: ${why}`);

    // requirements are measured on the delivered primary model
    const model = delivered[primary] || null;
    let ctx = null;
    if (model && model.triangles > MAX_GEOMETRY_TRIANGLES) flags.push(`the delivered ${primary} has ${model.triangles} triangles: too many for the geometry checks (limit ${MAX_GEOMETRY_TRIANGLES}); its requirements are not measured`);
    else if (model) { ctx = geometryContext(model, brief); ctx.painted = ws.painted || []; }
    const requirements = evalRequirements(brief.requirements, ctx);
    // the budget is the signed one from prepare (--calls / --minutes may override the brief's default); a difference is flagged
    const runBudget = manifest.budget || brief.budget;
    if (runBudget.max_calls !== brief.budget.max_calls || runBudget.max_minutes !== (brief.budget.max_minutes ?? runBudget.max_minutes)) flags.push(`the run budget (${runBudget.max_calls} calls, ${runBudget.max_minutes} min) differs from the brief's (${brief.budget.max_calls} calls, ${brief.budget.max_minutes} min): budget scores are not comparable with default runs`);
    const budget = budgetScore(proc, runBudget);
    const comp = composite({ checks, requirements, critique, budget: { ...budget, score: budget.score } });
    const sub = manifest.subject_critique || { available: false };
    const scorerTool = toolVersion();

    // contact sheet
    let sheet = { file: null, notes: ['sheet skipped (--no-sheet)'] };
    if (!opts.noSheet) {
      const finalNames = [primary, ...(done?.models || []).filter((m) => m !== primary)].filter((n, i, a) => metricsByModel[n] && a.indexOf(n) === i);
      const sheetModels = finalNames.map((n) => {
        const m = metricsByModel[n];
        const ppu = m.px_per_unit || 32;
        const rec = exportsBy[n];
        const glbFile = rec?.file_rel ? path.resolve(runDir, rec.file_rel) : null;
        const glb = glbFile && isInside(glbFile, runDir) && fs.existsSync(glbFile) ? glbFile : null;
        return { name: n, builds: m.builds, error: m.error, triangles: m.triangles, glb, ppu, flags: sheetFlags(brief), detail: n === primary && ctx ? detailCamera(ctx, brief.detail_focus, ppu) : null, atlas: m.unwrap?.state === 'atlas' ? { canvas: m.unwrap.canvas, size: (m.unwrap.size || []).join('x') } : null };
      });
      try { sheet = await runJob('sheet', { snap, models: sheetModels, outFile: path.join(scratch, 'sheet.png'), renderer: rendererOf(opts) }, { timeoutS }); } catch (e) { sheet = { file: null, notes: [`sheet failed: ${String(e.message).split('\n')[0]}`] }; }
      if (sheet.file) fs.copyFileSync(sheet.file, path.join(runDir, 'sheet.png'));
    }

    const assets = {};
    for (const n of names) assets[n] = { ...metricsByModel[n], delivered: delivered[n] ? deliveredMetrics(delivered[n], fs.statSync(path.join(runDir, exportsBy[n].file_rel)).size) : null };
    const result = head(manifest, {
      status: 'scored',
      primary,
      brief_hash: briefHash,
      prepared_brief_hash: manifest.brief_hash,
      prompt_hash: manifest.prompt_hash,
      score: comp.score,
      band: comp.band,
      formula_version: comp.formula_version,
      critique_used: comp.critique_used,
      composite: comp,
      finished: proc.finished,
      scorer_tool: scorerTool,
      critique_capability: { subject: sub.available ? sub.source || true : false, scorer: critique.available ? critique.source || true : false },
      flags,
      deliverables: { checks, exports: Object.fromEntries(Object.entries(exportsBy).map(([k, v]) => [k, { file: v.file_rel, seq: v.seq, options: v.args || {} }])), final_models: done?.models || [], notes: done?.notes },
      requirements,
      process: proc,
      subject_usage: subjectUsage,
      assets,
      critique,
      budget,
      sheet: { file: sheet.file ? 'sheet.png' : null, width: sheet.width ?? 0, height: sheet.height ?? 0, bytes: sheet.bytes ?? 0, renderer: sheet.renderer ?? rendererOf(opts), models: sheet.models, notes: sheet.notes },
    });
    return writeResult(result);
  } finally {
    try { fs.rmSync(scratch, { recursive: true, force: true }); } catch { /* temp folder */ }
  }
}

export function summaryLine(r) {
  if (r.status !== 'scored') return `${r.brief ?? r.run_id} / ${r.subject ?? '?'}: ${String(r.status).toUpperCase()} (not scored): ${(r.problems || []).join('; ')}`;
  const c = r.composite;
  return `${r.brief} / ${r.subject}: completion ${r.score} ${r.band} (gate ${c.gate.pass ? 'pass' : 'FAIL ' + c.gate.failed.join(',')}; requirements ${c.requirements.passed}/${c.requirements.total}${c.requirements.critical_failed.length ? ', critical failed: ' + c.requirements.critical_failed.join(',') : ''}; critique ${r.critique.score ?? 'n/a'}; budget ${c.budget}; ${r.process.calls} calls, ${r.process.errors.count} errors; formula ${c.formula_version}; finished ${r.finished})`;
}

if (isMain(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2), { bools: ['no-sheet', 'json'] });
  try {
    if (!args._[0]) throw new Error('usage: score.mjs <run dir> [--control <dir>] [--layout lit|classic] [--renderer <id>] [--no-sheet] [--json]');
    const r = await scoreRun(args._[0], { renderer: args.renderer, layout: args.layout, noSheet: !!args['no-sheet'], control: args.control });
    if (args.json) console.log(JSON.stringify(r)); else {
      console.log(summaryLine(r));
      console.log(`  result: ${fwd(path.join(path.resolve(args._[0]), 'result.json'))}`);
      if (r.sheet?.file) console.log(`  sheet : ${fwd(path.join(path.resolve(args._[0]), r.sheet.file))} (${r.sheet.width}x${r.sheet.height})`);
      for (const f of r.flags || []) console.log(`  flag  : ${f}`);
      for (const n of r.sheet?.notes || []) console.log(`  note  : ${n}`);
    }
    if (r.status !== 'scored') process.exitCode = 3;
  } catch (e) {
    console.error(`error: ${e.message}`);
    process.exit(1);
  }
}
