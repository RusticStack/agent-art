// Process metrics of a run: everything the subject did, from the debug usage log the CLI bridge
// wrote (src/usage.js: one JSONL record per call with estimated tokens, time, errors, help reads).
import fs from 'node:fs';
import path from 'node:path';
import { readUsage, summarizeUsage } from '../../src/usage.js';
import { r2 } from './common.mjs';

const keyOf = (c) => `${c.tool}${c.action ? ' ' + c.action : ''}`;
const count = (xs, f) => xs.reduce((m, x) => { const k = f(x); m[k] = (m[k] || 0) + 1; return m; }, {});
const sortKeys = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
const sum = (xs) => xs.reduce((s, x) => s + (x || 0), 0);

/**
 * -> {calls, by_tool, by_action, errors:{count, first}, tokens_est, wall, previews, help, ...}
 * runId filters the log by AGENT_ART_DEBUG_SESSION; when no record carries it (the subject dropped the
 * variable) every record in the run's home is used and `session_match` says so.
 */
export function processMetrics({ runDir, home, runId, createdMs, doneMs }) {
  const dir = path.join(home, 'debug');
  const all = fs.existsSync(dir) ? readUsage([dir]) : [];
  let recs = all.filter((r) => r.session === runId);
  let sessionMatch = true;
  if (!recs.length && all.length) { recs = all; sessionMatch = false; }
  recs = recs.map((r, i) => ({ r, i })).sort((a, b) => (String(a.r.ts) < String(b.r.ts) ? -1 : String(a.r.ts) > String(b.r.ts) ? 1 : a.i - b.i)).map((x) => x.r);
  const calls = recs.filter((r) => r.type === 'call');
  const errs = calls.filter((c) => !c.ok);
  const rep = summarizeUsage(recs);
  const tIn = sum(calls.map((c) => (c.reply_text_tokens || 0))), tImg = sum(calls.map((c) => c.reply_image_tokens));
  const tOut = sum(calls.map((c) => c.args_tokens));
  // wall time: from the start of the first call to DONE.json (else the end of the last call)
  const t = (c) => Date.parse(c.ts);
  const firstStart = calls.length ? t(calls[0]) - (calls[0].ms || 0) : null;
  const lastEnd = calls.length ? t(calls[calls.length - 1]) : null;
  const end = doneMs ? Math.max(doneMs, lastEnd ?? 0) : lastEnd;
  const help = calls.filter((c) => c.tool === 'art_help');
  const helpActions = help.map((c) => String(c.action || 'index'));
  const topics = [...new Set(helpActions.filter((a) => a.startsWith('topic:')).map((a) => a.slice(6)))].sort();
  const skills = [...new Set(helpActions.filter((a) => a.startsWith('skill:')).map((a) => a.slice(6)))].sort();
  const ops = [...new Set(helpActions.filter((a) => a.startsWith('op:')).map((a) => a.slice(3)))].sort();
  const sessionRec = recs.filter((r) => r.type === 'session').pop();
  const previews = calls.filter((c) => c.tool === 'art_model' && c.action === 'preview');
  return {
    session_match: sessionMatch,
    records: recs.length,
    calls: calls.length,
    by_tool: sortKeys(count(calls, (c) => c.tool)),
    by_action: sortKeys(count(calls, keyOf)),
    errors: {
      count: errs.length,
      rate: calls.length ? r2(errs.length / calls.length) : 0,
      first: errs.slice(0, 10).map((c) => `${keyOf(c)}: ${String(c.error || 'error').replace(/\s+/g, ' ').slice(0, 240)}`),
    },
    tokens_est: {
      out: tOut,
      in_text: tIn,
      in_image: tImg,
      in: tIn + tImg,
      total: tOut + tIn + tImg,
      note: 'estimates of the tool traffic only (arguments written, replies read; images by the 1568 px / w*h/750 rule). The subject\'s own reasoning is not included: pass real usage in subject-usage.json.',
    },
    wall: {
      first_call_to_end_s: firstStart && end ? r2((end - firstStart) / 1000) : null,
      run_s: createdMs && end ? r2((end - createdMs) / 1000) : null,
      tool_time_s: r2(sum(calls.map((c) => c.ms)) / 1000),
    },
    previews: previews.length,
    images_returned: calls.filter((c) => (c.reply_image_tokens || 0) > 0).length,
    help: {
      calls: help.length,
      tokens_read: sum(help.map((c) => (c.reply_text_tokens || 0))),
      topics,
      skills,
      ops,
      index_reads: helpActions.filter((a) => a === 'index').length,
      listed_tools: recs.some((r) => r.type === 'list' && r.method === 'cli/tools'),
      overhead_tokens: sessionRec ? (sessionRec.instructions_tokens || 0) + (sessionRec.tools_tokens || 0) : null,
    },
    repeats: rep.repeats || 0,
    retries: rep.retries || 0,
  };
}
