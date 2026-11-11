// The critique metric source. `art_asset {action:"critique", name}` (op `asset_critique`; geometry checks,
// a 0-100 score, issues with fixes) is built on another branch and is not on every checkout. This module
// only calls it when the engine exposes it at run time; it never copies or reimplements it. When it is
// absent the harness records `critique: {available:false, reason, score:null}` and scores without it.
// When it is present and fails, scoring fails loudly: a silent fallback would change what the score means.
//
// Reply shape (art_asset critique): {model, style, class, thresholds, score: 0-100|null,
// verdict: pass|needs_work|fail|incomplete|not_scored, issues:[{id, severity, part?|parts?, message, fix,
// fix_kind}], more?, metrics:{<check>:{..., penalty?}, model:{...}}, checked:[ids], skipped:[{id, why}],
// incomplete?:[ids], partial_score?}. incomplete and not_scored carry no score.
import { OP_NAMES } from '../../src/engine.js';
import { TOOLS, runTool } from '../../src/mcp.js';

/** What the checkout under test offers: {available, source, op, tool, reason}. */
export function detectCritique() {
  const op = OP_NAMES.includes('asset_critique');
  const tool = TOOLS.some((t) => t.name === 'art_asset');
  if (op) return { available: true, source: 'op:asset_critique', op: true, tool, reason: null };
  if (tool) return { available: true, source: 'tool:art_asset', op: false, tool: true, reason: null };
  return { available: false, source: null, op: false, tool: false, reason: 'this build has no asset_critique op and no art_asset tool' };
}

const VERDICTS = ['pass', 'needs_work', 'fail', 'incomplete', 'not_scored'];
const short = (s, n = 240) => (s === undefined || s === null ? undefined : String(s).slice(0, n));

/** Normalise a critique reply; throws when it is not in the documented shape or the score is off the 0-100 scale. */
export function normaliseCritique(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('the critique returned no object');
  const verdict = raw.verdict;
  if (!VERDICTS.includes(verdict)) throw new Error(`the critique returned verdict ${JSON.stringify(verdict)} (expected ${VERDICTS.join(' | ')})`);
  const noScore = verdict === 'incomplete' || verdict === 'not_scored';
  let score = null;
  if (!noScore) {
    if (typeof raw.score !== 'number' || !Number.isFinite(raw.score) || raw.score < 0 || raw.score > 100) throw new Error(`the critique score ${JSON.stringify(raw.score)} is not a number from 0 to 100`);
    score = raw.score;
  } else if (raw.score !== null && raw.score !== undefined) throw new Error(`the critique gave a score with verdict ${verdict}`);
  const metrics = raw.metrics && typeof raw.metrics === 'object' ? raw.metrics : {};
  const checks = (Array.isArray(raw.checked) ? raw.checked : []).map((id) => ({ id, penalty: typeof metrics[id]?.penalty === 'number' ? metrics[id].penalty : 0, metrics: Object.fromEntries(Object.entries(metrics[id] || {}).filter(([k, v]) => k !== 'ms' && k !== 'penalty' && typeof v === 'number')) }));
  const issues = (Array.isArray(raw.issues) ? raw.issues : []).slice(0, 20).map((i) => ({ id: i.id ?? null, severity: i.severity ?? undefined, part: i.part ?? (Array.isArray(i.parts) ? i.parts.join(',') : undefined), message: short(i.message), fix: short(i.fix) }));
  return {
    score, verdict, reason: noScore ? (verdict === 'incomplete' ? `incomplete: ${(raw.incomplete || []).join(', ')}` : `not scored (${raw.style ?? 'style'})`) : null,
    ...(typeof raw.partial_score === 'number' ? { partial_score: raw.partial_score } : {}),
    // the parts the model allows to float (art_asset allow): how many findings they turned to info, and their names
    ...(raw.allowed && typeof raw.allowed === 'object' ? { allowed: { count: Number(raw.allowed.findings) || 0, names: [].concat(raw.allowed.floating || []).map(String).slice(0, 40) } } : {}),
    class: raw.class ?? null, style: raw.style ?? null, checks, checked: raw.checked || [], skipped: (raw.skipped || []).map((s) => ({ id: s.id, why: short(s.why, 120) })), issues, more: raw.more,
  };
}

/**
 * The time the bench gives the critique (ms): a generous first budget (the tool's own default of 8 s
 * is for an agent waiting on a reply, not for scoring) and one retry with a larger one when checks
 * stopped at the budget. A critique still incomplete after the retry is scored by score.mjs with its
 * unfinished checks counted as failed (never dropped to formula 2).
 */
export const CRITIQUE_BUDGET_MS = 120000;
export const CRITIQUE_RETRY_BUDGET_MS = 300000;

/** Run the critique of one model on an engine. {available:false, reason, score:null} when this build has none; throws when it fails. */
export async function runCritique(engine, name, brief = {}, cap = detectCritique(), budgets = [CRITIQUE_BUDGET_MS, CRITIQUE_RETRY_BUDGET_MS]) {
  if (!cap.available) return { available: false, reason: cap.reason, score: null };
  const opts = brief.critique || {};
  const once = async (budget_ms) => {
    const args = { name, ...opts, budget_ms: Math.max(Number(opts.budget_ms) || 0, budget_ms) };
    if (cap.op) return engine.run('asset_critique', args, 'agent');
    const content = await runTool('art_asset', { action: 'critique', ...args }, (op, a) => engine.run(op, a, 'agent'));
    return JSON.parse(content.find((c) => c.type === 'text')?.text);
  };
  const attempts = [];
  let raw;
  for (const b of budgets) {
    raw = await once(b);
    // (no wall time here: scoring the same run twice must give the same result)
    attempts.push({ budget_ms: b, verdict: raw?.verdict });
    // only checks that stopped at the time budget can finish with more time (a triangle limit or a failure cannot)
    const outOfTime = raw?.verdict === 'incomplete' && (raw.skipped || []).some((s) => /budget_ms/.test(String(s.why)) && (raw.incomplete || []).includes(s.id));
    if (!outOfTime) break;
  }
  const n = normaliseCritique(raw);
  return { available: true, source: cap.source, options: opts, ...n, attempts, ...(n.verdict === 'incomplete' ? { incomplete: Array.isArray(raw.incomplete) ? raw.incomplete.map(String) : [] } : {}) };
}
