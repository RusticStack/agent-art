// Process metrics of a run, from the signed call log the wrapper (aa.mjs) wrote to the control directory.
// The control log is the source of truth: it holds every invocation (also help reads, `op` and `batch`,
// malformed JSON and refused flags), with its own timestamps, so counts and times do not depend on the
// subject's logging, on AGENT_ART_DEBUG, or on when the scoring happens (re-scoring a copy of the run
// gives the same numbers). The tool's own debug usage log (home/debug, written by the CLI when
// AGENT_ART_DEBUG is on) is only used to enrich token estimates and is cross-checked against the control
// log: a call the wrapper saw that the tool did not log, or the reverse, is reported under `crosscheck`.
import fs from 'node:fs';
import path from 'node:path';
import { readUsage } from '../../src/usage.js';
import { r2 } from './common.mjs';

const keyOf = (c) => `${c.tool}${c.action ? ' ' + c.action : ''}`;
const count = (xs, f) => xs.reduce((m, x) => { const k = f(x); m[k] = (m[k] || 0) + 1; return m; }, {});
const sortKeys = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
const sum = (xs) => xs.reduce((s, x) => s + (x || 0), 0);
const TOKEN_CHARS = 3.5; // characters per token for the control-log estimate (same order as src/usage.js)

/**
 * Cross-check the control log against the tool's debug usage records in the run's workspace (every record counts: the
 * workspace is the run's own, so a record the wrapper did not make is a call made outside it).
 * Only `tool` invocations that reached the tool are logged by the CLI as calls (`op`, `batch`, `help`
 * and `tools` are not), so those are what is compared. -> {matched:[[controlRecord, debugRecord]], flags:[], ...}
 */
export function crosscheck(calls, debugRecs, { slackMs = 1500 } = {}) {
  const dbg = debugRecs.filter((r) => r.type === 'call');
  const mine = calls.filter((c) => c.sub === 'tool' && c.reached);
  const used = new Set();
  const matched = [];
  const missing = [];
  for (const c of mine) {
    const a = Date.parse(c.t0) - slackMs, b = Date.parse(c.t1) + slackMs;
    const i = dbg.findIndex((d, k) => !used.has(k) && d.tool === c.tool && Date.parse(d.ts) >= a && Date.parse(d.ts) <= b);
    if (i < 0) { if (!c.timed_out) missing.push(c); } else { used.add(i); matched.push([c, dbg[i]]); } // a call that timed out may or may not have been logged
  }
  const extra = dbg.filter((_, k) => !used.has(k));
  const flags = [];
  if (missing.length) flags.push(`${missing.length} tool call(s) went through aa.mjs but are not in the tool's debug log (seq ${missing.slice(0, 5).map((c) => c.seq).join(', ')}): the log was disabled, redirected or edited`);
  if (extra.length) flags.push(`${extra.length} call(s) are in the tool's debug log without a matching aa.mjs invocation: calls outside the wrapper or a duplicated log`);
  return { matched, flags, debug_calls: dbg.length, control_tool_calls: mine.length, missing: missing.length, extra: extra.length };
}

/**
 * -> {calls, by_tool, by_action, errors, tokens_est, wall, previews, help, repeats, retries, finished, crosscheck, ...}
 * records: the verified control log; manifest: the signed manifest; home: the subject's workspace (for the debug log).
 */
export function processMetrics({ records, manifest, home }) {
  const calls = records.filter((r) => r.type === 'call');
  const done = records.filter((r) => r.type === 'done').pop() || null;
  const errs = calls.filter((c) => c.exit !== 0);
  const dir = path.join(home, 'debug');
  let debugRecs = [];
  try { debugRecs = fs.existsSync(dir) ? readUsage([dir]) : []; } catch { debugRecs = []; }
  const cx = crosscheck(calls, debugRecs);
  const toolCalls = calls.filter((c) => c.sub === 'tool' && c.reached);
  if (!debugRecs.length && toolCalls.length) cx.flags.unshift('the tool wrote no debug usage log for this run (home/debug is missing or empty): token enrichment is unavailable');
  // tokens: text from the control log (always available), image tokens from the matched debug records
  const tOut = Math.ceil(sum(calls.map((c) => c.args_chars)) / TOKEN_CHARS);
  const tIn = Math.ceil(sum(calls.map((c) => c.reply_chars)) / TOKEN_CHARS);
  const tImg = cx.matched.length ? sum(cx.matched.map(([, d]) => d.reply_image_tokens)) : null;
  const t = (c) => Date.parse(c);
  const firstStart = calls.length ? t(calls[0].t0) : null;
  const lastEnd = records.length ? Math.max(...records.map((r) => t(r.t1 || r.t0))) : null;
  const end = done ? t(done.t1 || done.t0) : lastEnd;
  const help = calls.filter((c) => c.tool === 'art_help');
  const helpActions = help.map((c) => String(c.action || 'index'));
  const topics = [...new Set(helpActions.filter((a) => a.startsWith('topic:')).map((a) => a.slice(6)))].sort();
  const skills = [...new Set(helpActions.filter((a) => a.startsWith('skill:')).map((a) => a.slice(6)))].sort();
  const ops = [...new Set(helpActions.filter((a) => a.startsWith('op:')).map((a) => a.slice(3)))].sort();
  // repeats (identical tool + arguments again) and retries (a call right after a failed one of the same tool)
  const seen = new Map();
  let repeats = 0, retries = 0;
  calls.forEach((c, i) => {
    if (c.args_hash) { const k = `${c.sub}|${c.tool}|${c.args_hash}`; if (seen.has(k)) repeats++; seen.set(k, true); }
    const prev = calls[i - 1];
    if (c.exit === 0 && prev && prev.exit !== 0 && prev.tool === c.tool) retries++;
  });
  return {
    records: records.length,
    calls: calls.length,
    by_tool: sortKeys(count(calls, (c) => c.tool || 'unknown')),
    by_action: sortKeys(count(calls, keyOf)),
    by_command: sortKeys(count(calls, (c) => c.sub || 'none')),
    errors: {
      count: errs.length,
      rate: calls.length ? r2(errs.length / calls.length) : 0,
      parse_failures: calls.filter((c) => c.parse_failure).length,
      refused_before_the_tool: calls.filter((c) => !c.reached && c.exit !== 0).length,
      timeouts: calls.filter((c) => c.timed_out).length,
      first: errs.slice(0, 10).map((c) => `${keyOf(c)}: ${String(c.error || 'error').replace(/\s+/g, ' ').slice(0, 240)}`),
    },
    tokens_est: {
      out: tOut,
      in_text: tIn,
      in_image: tImg,
      in: tIn + (tImg ?? 0),
      total: tOut + tIn + (tImg ?? 0),
      note: `estimates of the tool traffic only (arguments written, replies read; ${TOKEN_CHARS} chars per token from the wrapper's counts; image tokens from the tool's debug log when it is intact). The subject's own reasoning is not included: pass real usage in subject-usage.json.`,
    },
    wall: {
      first_call_to_end_s: firstStart != null && end != null ? r2((end - firstStart) / 1000) : null,
      run_s: manifest.created && end != null ? r2((end - t(manifest.created)) / 1000) : null,
      tool_time_s: r2(sum(calls.map((c) => c.ms)) / 1000),
      basis: 'timestamps in the signed control log',
    },
    finished: !!done,
    finished_models: done ? done.models || [] : [],
    previews: calls.filter((c) => c.tool === 'art_model' && c.action === 'preview').length,
    images_returned: calls.filter((c) => (c.images || 0) > 0).length,
    help: {
      calls: help.length,
      reply_tokens: Math.ceil(sum(help.map((c) => c.reply_chars)) / TOKEN_CHARS),
      topics, skills, ops,
      index_reads: helpActions.filter((a) => a === 'index').length,
      listed_tools: calls.some((c) => c.sub === 'tools'),
    },
    repeats,
    retries,
    crosscheck: { ok: cx.flags.length === 0, flags: cx.flags, debug_calls: cx.debug_calls, control_tool_calls: cx.control_tool_calls, unmatched_control: cx.missing, unmatched_debug: cx.extra },
  };
}
