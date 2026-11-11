#!/usr/bin/env node
// Score a finished run:
//   node scripts/bench3d/score.mjs <run dir> [--renderer software] [--no-sheet] [--json]
// Writes <run>/result.json (and <run>/sheet.png). Deterministic: scoring the same run directory twice
// gives the same result.json apart from `scored_at`. Works on a snapshot copy of the subject's
// workspace (<run>/score/home), never on the workspace itself.
import fs from 'node:fs';
import path from 'node:path';
import { Engine } from '../../src/engine.js';
import { parseArgs, isMain, readJSON, stableStringify, r2, clamp, primaryOf, fwd } from './common.mjs';
import { processMetrics } from './process.mjs';
import { snapshotHome, assetMetrics } from './metrics.mjs';
import { deliverableChecks, evalRequirement } from './checks.mjs';
import { runCritique, detectCritique } from './critique.mjs';
import { buildSheet } from './sheet.mjs';

export const FORMULA_VERSION = 1;
/** Weights of the composite; documented in README.md. Changing them does not need new subject runs: re-score. */
export const WEIGHTS = { critique_in_quality: 0.7, requirements_in_quality: 0.3, quality: 0.85, budget: 0.15 };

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
 *   gate          every gate deliverable check passes (primary model builds, .glb exported, valid, current); else score 0
 *   requirements  share of applicable hard requirements that pass (0-100)
 *   critique      the geometry critique score (0-100) when the engine has it, else null
 *   quality       critique available: 0.7 * critique + 0.3 * requirements; otherwise requirements
 *   budget        calls and minutes against the brief's budget (0-100)
 *   score         round(0.85 * quality + 0.15 * budget), 0 when the gate fails
 */
export function composite({ checks, requirements, critique, budget }) {
  const gateFails = checks.filter((c) => c.gate && !c.ok).map((c) => c.id);
  const applicable = requirements.filter((r) => r.ok !== null);
  const reqScore = applicable.length ? r2((100 * applicable.filter((r) => r.ok).length) / applicable.length) : 0;
  const crit = critique && critique.available && typeof critique.score === 'number' ? clamp(critique.score, 0, 100) : null;
  const quality = crit !== null ? r2(WEIGHTS.critique_in_quality * crit + WEIGHTS.requirements_in_quality * reqScore) : reqScore;
  const b = budget.score ?? 100;
  const raw = WEIGHTS.quality * quality + WEIGHTS.budget * b;
  return {
    formula_version: FORMULA_VERSION,
    weights: WEIGHTS,
    gate: { pass: gateFails.length === 0, failed: gateFails },
    requirements: { score: reqScore, passed: applicable.filter((r) => r.ok).length, applicable: applicable.length, not_applicable: requirements.length - applicable.length },
    critique: crit,
    critique_used: crit !== null,
    quality,
    budget: b,
    score: gateFails.length ? 0 : Math.round(raw),
  };
}

export async function scoreRun(runDir, opts = {}) {
  runDir = path.resolve(runDir);
  const manifest = readJSON(path.join(runDir, 'run.json'));
  const brief = readJSON(path.join(runDir, 'brief.json'));
  const home = path.join(runDir, 'home');
  const doneFile = path.join(runDir, 'DONE.json');
  let done = null, doneMs = null, doneError = null;
  if (fs.existsSync(doneFile)) {
    try {
      const d = readJSON(doneFile);
      if (!Array.isArray(d.models) || d.models.some((m) => typeof m !== 'string')) throw new Error('"models" must be an array of model names');
      done = { models: d.models, notes: typeof d.notes === 'string' ? d.notes.slice(0, 500) : undefined };
      doneMs = fs.statSync(doneFile).mtimeMs;
    } catch (e) { doneError = e.message; }
  }
  const createdMs = Date.parse(manifest.created);
  const proc = processMetrics({ runDir, home, runId: manifest.run_id, createdMs: null, doneMs });
  if (doneError) proc.done_error = doneError;
  const usageFile = path.join(runDir, 'subject-usage.json');
  const subjectUsage = fs.existsSync(usageFile) ? (() => { try { return readJSON(usageFile); } catch { return null; } })() : null;

  // measurements run on a snapshot of the workspace
  const snap = snapshotHome(home, path.join(runDir, 'score', 'home'));
  const engine = new Engine({ home: snap });
  const names = [...new Set([...brief.deliverables.models.map((m) => m.name), ...(done?.models || [])])].slice(0, 8);
  const wantWalk = brief.requirements.some((r) => r.type === 'walk_check');
  const metricsByModel = {};
  const modelUpdated = {};
  try {
    for (const n of names) {
      metricsByModel[n] = await assetMetrics(engine, n, { exportDir: path.join(snap, 'exports'), wantWalk: wantWalk && n === primaryOf(brief).name });
      try { modelUpdated[n] = readJSON(path.join(home, 'models', `${n}.json`)).updated || null; } catch { modelUpdated[n] = null; }
    }
    const primary = primaryOf(brief).name;
    const checks = deliverableChecks({ brief, runDir, home, done, metricsByModel, modelUpdated });
    const requirements = brief.requirements.map((r) => evalRequirement(r, metricsByModel[primary]));
    const caps = detectCritique();
    const critique = metricsByModel[primary]?.builds ? await runCritique(engine, primary, brief) : { available: caps.available, reason: caps.available ? 'the primary model does not build' : caps.reason, score: null };
    if (!critique.available) critique.score = null;
    const budget = budgetScore(proc, manifest.budget);
    const comp = composite({ checks, requirements, critique, budget });
    let sheet = { file: null, notes: ['sheet skipped (--no-sheet)'] };
    if (!opts.noSheet) {
      const finalNames = [primary, ...(done?.models || []).filter((m) => m !== primary)].filter((n) => metricsByModel[n]);
      sheet = await buildSheet({ engine, models: finalNames.map((n) => ({ name: n, metrics: metricsByModel[n] })), brief, outFile: path.join(runDir, 'sheet.png'), renderer: opts.renderer || 'software' });
    }
    const result = {
      schema: 1,
      run_id: manifest.run_id,
      brief: manifest.brief,
      subject: manifest.subject,
      scored_at: new Date().toISOString(),
      tool: manifest.tool,
      brief_hash: manifest.brief_hash,
      prompt_hash: manifest.prompt_hash,
      score: comp.score,
      composite: comp,
      finished: !!done,
      deliverables: { checks, final_models: done?.models || [], notes: done?.notes },
      requirements,
      process: proc,
      subject_usage: subjectUsage,
      assets: metricsByModel,
      critique,
      budget,
      sheet: { file: sheet.file ? fwd(path.relative(runDir, sheet.file)) : null, width: sheet.width ?? 0, height: sheet.height ?? 0, bytes: sheet.bytes ?? 0, renderer: sheet.renderer ?? opts.renderer ?? 'software', models: sheet.models, notes: sheet.notes },
    };
    fs.writeFileSync(path.join(runDir, 'result.json'), stableStringify(result));
    return result;
  } finally {
    try { engine.flush(); } catch { /* nothing to flush */ }
  }
}

export function summaryLine(r) {
  const c = r.composite;
  return `${r.brief} / ${r.subject}: score ${r.score} (gate ${c.gate.pass ? 'pass' : 'FAIL ' + c.gate.failed.join(',')}; requirements ${c.requirements.passed}/${c.requirements.applicable}; critique ${r.critique.score ?? 'n/a'}; budget ${c.budget}; ${r.process.calls} calls, ${r.process.errors.count} errors)`;
}

if (isMain(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2), { bools: ['no-sheet', 'json'] });
  try {
    if (!args._[0]) throw new Error('usage: score.mjs <run dir> [--renderer software] [--no-sheet] [--json]');
    const r = await scoreRun(args._[0], { renderer: args.renderer, noSheet: !!args['no-sheet'] });
    if (args.json) console.log(JSON.stringify(r)); else {
      console.log(summaryLine(r));
      console.log(`  result: ${path.join(path.resolve(args._[0]), 'result.json')}`);
      if (r.sheet.file) console.log(`  sheet : ${path.join(path.resolve(args._[0]), r.sheet.file)} (${r.sheet.width}x${r.sheet.height})`);
      for (const n of r.sheet.notes || []) console.log(`  note  : ${n}`);
    }
  } catch (e) {
    console.error(`error: ${e.message}`);
    process.exit(1);
  }
}
