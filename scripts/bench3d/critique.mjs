// The critique metric source. `art_asset {action:"critique", name}` (op `asset_critique`: 5 geometry
// checks, a 0-100 score, issues with fixes) is built on another branch and is not on every checkout.
// This module only calls it when the engine exposes it at run time; it never copies or reimplements it.
// When it is absent the harness records `critique: null` with a reason and scores without it.
import { OP_NAMES } from '../../src/engine.js';
import { TOOLS, runTool } from '../../src/mcp.js';

/** What the checkout under test offers: {available, op, tool, reason}. */
export function detectCritique() {
  const op = OP_NAMES.includes('asset_critique');
  const tool = TOOLS.some((t) => t.name === 'art_asset');
  if (op) return { available: true, source: 'op:asset_critique', op: true, tool, reason: null };
  if (tool) return { available: true, source: 'tool:art_asset', op: false, tool: true, reason: null };
  return { available: false, source: null, op: false, tool: false, reason: 'this build has no asset_critique op and no art_asset tool' };
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const short = (s, n = 240) => (s === undefined || s === null ? undefined : String(s).slice(0, n));

/** Normalise whatever the critique returns to {score, pass, checks, issues}; unknown shapes keep their top-level keys. */
export function normaliseCritique(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const score = num(r.score) ?? num(r.total) ?? num(r.summary?.score);
  const checkList = Array.isArray(r.checks) ? r.checks : r.checks && typeof r.checks === 'object' ? Object.entries(r.checks).map(([id, v]) => ({ id, ...(v && typeof v === 'object' ? v : { score: num(v) }) })) : [];
  const checks = checkList.map((c) => ({ id: c.id ?? c.name ?? null, score: num(c.score), pass: typeof c.pass === 'boolean' ? c.pass : undefined, ...(c.metrics && typeof c.metrics === 'object' ? { metrics: c.metrics } : {}) }));
  const issues = (Array.isArray(r.issues) ? r.issues : []).slice(0, 20).map((i) => ({ id: i.id ?? null, level: i.level ?? undefined, detail: short(i.detail ?? i.message), fix: short(i.fix) }));
  return { score, pass: typeof r.pass === 'boolean' ? r.pass : undefined, checks, issues, keys: Object.keys(r).sort() };
}

/** Run the critique of one model on an engine: {available, ...normalised} | {available:false, reason} | {available:true, error}. */
export async function runCritique(engine, name, brief = {}) {
  const cap = detectCritique();
  if (!cap.available) return { available: false, reason: cap.reason, score: null };
  const call = async (extra) => {
    if (cap.op) return engine.run('asset_critique', { name, ...extra }, 'agent');
    const content = await runTool('art_asset', { action: 'critique', name, ...extra }, (op, a) => engine.run(op, a, 'agent'));
    const text = content.find((c) => c.type === 'text')?.text;
    return JSON.parse(text);
  };
  try {
    let raw;
    try { raw = await call(brief.critique || {}); } catch (e) { if (!brief.critique || !Object.keys(brief.critique).length) throw e; raw = await call({}); }
    return { available: true, source: cap.source, ...normaliseCritique(raw) };
  } catch (e) {
    return { available: true, source: cap.source, error: String(e.message || e).slice(0, 300), score: null };
  }
}
