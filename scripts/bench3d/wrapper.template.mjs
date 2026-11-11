#!/usr/bin/env node
// aa.mjs: the only command a benchmark subject is given. It fixes the environment of every call
// (workspace, port, debug logging, no inherited AGENT_ART_DEBUG_FILE), checks the JSON before it reaches
// the tool, calls the Agent Art CLI bridge, and appends one signed record per invocation (command,
// exit code, time, parse failure, reply size) to a log in the run's control directory, so the call
// count and the errors do not depend on the subject's own logging or on what the tool decides to log.
// Self-contained on purpose (node builtins only): generated into the run directory by prepare.mjs.
//
//   node aa.mjs tool <art_tool> [--file call.json | - | '<json>' | @call.json] [--out view.png]
//   node aa.mjs tools | help [topic [section]] [--full] | op <op> [json...] | batch <file.jsonl|-> [--keep-going]
//   node aa.mjs done [--file done.json | '<json>']     finish: {"models": ["name"], "notes": "..."}
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const runId = path.basename(here);
const control = path.join(path.dirname(here), '.control', runId);
const fwd = (p) => String(p).replace(/\\/g, '/');
let cfg, secret;
try {
  cfg = JSON.parse(fs.readFileSync(path.join(control, 'config.json'), 'utf8'));
  secret = fs.readFileSync(path.join(control, 'secret.key'), 'utf8').trim();
} catch (e) {
  console.error(`error: this run is not set up correctly (${e.message.split('\n')[0]}); ask the person who started it`);
  process.exit(3);
}
const home = path.join(here, 'home');

// ---- signed, chained log ----
const stable = (v) => {
  const sort = (x) => (Array.isArray(x) ? x.map(sort) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, sort(x[k])])) : x);
  return JSON.stringify(sort(v), null, 2) + '\n';
};
const hmac = (text) => crypto.createHmac('sha256', secret).update(text).digest('hex');
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function append(rec) {
  const lock = path.join(control, 'calls.lock');
  const t0 = Date.now();
  for (;;) {
    try { fs.mkdirSync(lock); break; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let age = 0; try { age = Date.now() - fs.statSync(lock).mtimeMs; } catch { /* gone */ }
      if (age > 30000 || Date.now() - t0 > 15000) { try { fs.rmdirSync(lock); } catch { /* raced */ } continue; }
      sleep(15);
    }
  }
  try {
    const file = path.join(control, 'calls.jsonl');
    const lines = (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '').split(/\r?\n/).filter((l) => l.trim());
    let prev = '';
    if (lines.length) { try { prev = JSON.parse(lines[lines.length - 1]).mac || ''; } catch { prev = ''; } }
    const r = { seq: lines.length + 1, ...rec };
    r.mac = hmac(`${prev}\n${stable(r)}`);
    fs.appendFileSync(file, JSON.stringify(r) + '\n');
  } finally { try { fs.rmdirSync(lock); } catch { /* already gone */ } }
}

// ---- argument handling ----
const argv = process.argv.slice(2);
const sub = argv[0];
const VALUE_FLAGS = new Set(['--out', '--file', '--out-dir']);
const SWITCHES = new Set(['--keep-going', '--full', '--anyway']);
const pos = [];
const flags = {};
let argProblem = null;
for (let i = 1; i < argv.length; i++) {
  const a = argv[i];
  if (VALUE_FLAGS.has(a)) { flags[a.slice(2)] = argv[++i]; if (flags[a.slice(2)] === undefined) argProblem = `${a} needs a value`; }
  else if (SWITCHES.has(a)) flags[a.slice(2)] = true;
  else if (a.startsWith('--') && a !== '-') argProblem = `${a} is not allowed here (the workspace, port and logging are set for you)`;
  else pos.push(a);
}
// ---- state of the workspace: every record carries the digest before and after the call, so a change made
// outside the wrapper (a direct call of the tool, a hand edit of a model or canvas) breaks the chain ----
const SKIP_HOME = new Set(['debug', 'views']);
function digestDir(dir, skip = SKIP_HOME) {
  const h = crypto.createHash('sha1');
  const walk = (d, rel) => {
    let names = [];
    try { names = fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1)); } catch { return; }
    for (const e of names) {
      if (!rel && skip.has(e.name)) continue;
      const p = path.join(d, e.name), r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { h.update(`d:${r}\0`); walk(p, r); }
      else { h.update(`f:${r}\0`); try { h.update(fs.readFileSync(p)); } catch { /* unreadable */ } h.update('\0'); }
    }
  };
  walk(dir, '');
  return h.digest('hex').slice(0, 20);
}
/** Signature of a model as it would be exported: its definition (without the edit time), mesh, and the canvases. */
function modelSig(name) {
  const f = path.join(home, 'models', `${name}.json`);
  if (!fs.existsSync(f)) return null;
  const h = crypto.createHash('sha1');
  try { const def = JSON.parse(fs.readFileSync(f, 'utf8')); delete def.updated; h.update(stable(def)); } catch { return 'unreadable'; }
  const mesh = path.join(home, 'models', `${name}.mesh.bin`);
  if (fs.existsSync(mesh)) h.update(fs.readFileSync(mesh));
  h.update(digestDir(path.join(home, 'canvases'), new Set()));
  return h.digest('hex').slice(0, 16);
}
const t0 = Date.now();
const rec = { type: 'call', sub: sub ?? null, tool: null, action: null, t0: new Date(t0).toISOString(), reached: false, exit: 0, args_chars: 0, reply_chars: 0, images: 0, home_before: digestDir(home) };
function finish(code, message) {
  if (message) { process.stderr.write(message.endsWith('\n') ? message : `${message}\n`); if (code) rec.error = message.replace(/^error: /, '').slice(0, 300); }
  rec.exit = code;
  rec.t1 = new Date().toISOString();
  rec.ms = Date.now() - t0;
  rec.home_after = rec.reached ? digestDir(home) : rec.home_before;
  try { append(rec); } catch (e) { process.stderr.write(`warning: could not write the call log (${e.message})\n`); }
  process.exit(code);
}
const usage = 'usage: node aa.mjs tool <art_tool> --file <call.json>  |  tools  |  help [topic]  |  op <op> --file <args.json>  |  batch <file.jsonl>  |  done --file <done.json>';
if (!['tool', 'tools', 'help', 'op', 'batch', 'done'].includes(sub)) finish(2, `error: unknown command ${JSON.stringify(sub ?? '')}\n${usage}`);
if (argProblem) finish(2, `error: ${argProblem}`);

const inRun = (p) => { const r = path.resolve(p), b = path.resolve(here); const n = (x) => (process.platform === 'win32' ? x.toLowerCase() : x); return n(r) === n(b) || n(r).startsWith(n(b) + path.sep); };
let out = flags.out ? path.resolve(flags.out) : path.join(here, 'views', 'view.png');
if (!inRun(out)) finish(2, `error: --out must be inside this run's folder (${fwd(here)})`);
if (flags['out-dir'] && !inRun(flags['out-dir'])) finish(2, `error: --out-dir must be inside this run's folder (${fwd(here)})`);

/** The JSON text of a call: --file, '-' (stdin), '@file', inline, or {}. */
function jsonText(arg) {
  let text;
  // files are read only from inside this run's folder, and their content is never echoed in a message
  const readIn = (p) => {
    if (!inRun(p)) finish(2, `error: JSON files must be inside this run's folder (${fwd(here)})`);
    try { return fs.readFileSync(p, 'utf8'); } catch (e) { return finish(1, `error: cannot read ${fwd(path.relative(here, path.resolve(p)))}: ${e.code || 'unreadable'}`); }
  };
  if (flags.file) text = readIn(flags.file);
  else if (arg === '-') { try { text = fs.readFileSync(0, 'utf8'); } catch { text = ''; } }
  else if (arg && arg.startsWith('@')) text = readIn(arg.slice(1));
  else text = arg ?? '{}';
  // Windows PowerShell 5.1 puts a byte order mark in front of piped text and of files saved as "UTF8": not part of the JSON
  text = text.replace(/^﻿/, '');
  rec.args_chars = text.length;
  let v;
  try { v = JSON.parse(text.trim() || '{}'); } catch (e) { rec.parse_failure = true; const at = /position (\d+)/.exec(e.message); finish(1, `error: the JSON is not valid${at ? ` (near character ${at[1]})` : ''}. Put it in a file and pass --file <path>: quotes inside inline JSON are changed by some shells.`); }
  if (!v || typeof v !== 'object' || Array.isArray(v)) { rec.parse_failure = true; finish(1, 'error: the JSON must be an object like {"action":"list"}'); }
  rec.args_hash = crypto.createHash('sha1').update(stable(v)).digest('hex').slice(0, 10);
  return { text, value: v };
}

/** The options of an export call (everything except where it was written), so the scorer can rebuild the same export. */
function exportArgs(a) {
  const o = {};
  for (const [k, v] of Object.entries(a || {})) if (!['action', 'path', 'name', 'out'].includes(k)) o[k] = v;
  return JSON.stringify(o).length <= 2000 ? o : { too_large: true };
}

function actionOf(tool, a) {
  if (tool === 'art_help') return a.skill ? `skill:${a.skill}` : a.op ? `op:${a.op}` : a.topic ? `topic:${a.topic}` : 'index';
  if (tool === 'art_draw' && Array.isArray(a.commands)) return [...new Set(a.commands.map((c) => c?.op))].slice(0, 4).join('+') || null;
  return a.action ?? a.op ?? null;
}

const sha1File = (abs) => { try { return crypto.createHash('sha1').update(fs.readFileSync(abs)).digest('hex'); } catch { return null; } };
const env = { ...process.env, AGENT_ART_HOME: home, HOME: home, USERPROFILE: home, AGENT_ART_PORT: String(cfg.port), AGENT_ART_DEBUG: 'full', AGENT_ART_DEBUG_SESSION: cfg.session };
for (const k of ['AGENT_ART_DEBUG_FILE', 'AGENT_ART_OPEN']) delete env[k];

if (sub === 'done') {
  const { value } = jsonText(pos[0]);
  if (!Array.isArray(value.models) || value.models.some((m) => typeof m !== 'string')) finish(1, 'error: done needs {"models": ["<model name>", ...], "notes": "optional"}');
  // Feedback about the state of the deliverable, not about quality: a model that changed after its last
  // export, was never exported, or lacks a part name the brief dictates would score on an old or missing file.
  const records = [];
  try { for (const l of fs.readFileSync(path.join(control, 'calls.jsonl'), 'utf8').split(/\r?\n/)) if (l.trim()) { try { records.push(JSON.parse(l)); } catch { /* skip */ } } } catch { /* empty */ }
  const lastExport = {};
  for (const r of records) if (r.type === 'call' && r.exit === 0) for (const e of [...(r.export ? [r.export] : []), ...(r.exports || [])]) if (e.model) lastExport[e.model] = e;
  const dictated = cfg.dictated || {};
  const wanted = [...new Set([...(cfg.deliverables || []), ...value.models])];
  const problems = [];
  const toks = (s) => String(s).replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z]+/).filter(Boolean);
  for (const m of wanted) {
    const mf = path.join(home, 'models', `${m}.json`);
    if (!fs.existsSync(mf)) { problems.push(`there is no model named "${m}" in the workspace${(cfg.deliverables || []).includes(m) ? ' (the brief asks for a model with exactly that name)' : ''}.`); continue; }
    const ex = lastExport[m];
    if (!ex) problems.push(`"${m}" was never exported as a .glb: export it with art_model export, then run done again.`);
    else if (ex.model_sig && ex.model_sig !== modelSig(m)) problems.push(`"${m}" was changed after its last export, so the exported .glb is out of date: export it again, then run done again.`);
    else if (ex.sha1 && ex.file_rel && sha1File(path.join(here, ex.file_rel)) !== ex.sha1) problems.push(`the exported file of "${m}" (${ex.file_rel}) was changed or removed after the tool wrote it: export "${m}" again.`);
    let def = null;
    try { def = JSON.parse(fs.readFileSync(mf, 'utf8')); } catch { /* unreadable */ }
    const d = dictated[m];
    if (def && d) {
      const parts = new Set((def.parts || []).map((p) => p && p.name).filter(Boolean));
      const socks = new Set(Object.keys(def.sockets || {}));
      for (const want of d.parts || []) if (!parts.has(want.name)) {
        const close = [...parts].filter((n) => toks(n).some((t) => (want.hints || []).includes(t)));
        problems.push(`"${m}" has no part named \`${want.name}\` (the brief asks for exactly that name)${close.length ? `; \`${close[0]}\` looks like it: rename it to \`${want.name}\`` : ''}.`);
      }
      for (const want of d.sockets || []) if (!socks.has(want.name)) {
        const close = [...socks].filter((n) => toks(n).some((t) => (want.hints || []).includes(t)));
        problems.push(`"${m}" has no socket named \`${want.name}\` (the brief asks for exactly that name)${close.length ? `; \`${close[0]}\` looks like it: rename it to \`${want.name}\`` : ''}.`);
      }
    }
  }
  if (problems.length && !flags.anyway) {
    rec.type = 'done_refused'; rec.models = value.models; rec.problems = problems.map((p) => p.slice(0, 300)).slice(0, 12);
    process.stdout.write(`not recorded yet: ${problems.length} thing(s) about the deliverable:\n${problems.map((p) => `- ${p}`).join('\n')}\nFix them and run done again, or run done with --anyway to finish as it is (this is recorded).\n`);
    rec.reached = false;
    finish(1);
  }
  if (problems.length) process.stdout.write(`open points:\n${problems.map((p) => `- ${p}`).join('\n')}\n`);
  fs.writeFileSync(path.join(here, 'DONE.json'), JSON.stringify({ models: value.models, notes: value.notes ?? '' }));
  rec.type = 'done'; rec.models = value.models; rec.notes = typeof value.notes === 'string' ? value.notes.slice(0, 500) : '';
  if (problems.length) { rec.forced = true; rec.problems = problems.map((p) => p.slice(0, 300)).slice(0, 12); }
  process.stdout.write(`recorded: finished with ${value.models.join(', ') || 'no models'}${problems.length ? ' (with the open points above; recorded)' : ''}\n`);
  finish(0);
}

let args = [cfg.bin, sub];
let input;
let model = null;
let parsed = null;
if (sub === 'tool' || sub === 'op') {
  const name = pos[0];
  if (!name) finish(2, `error: ${sub} needs a name\n${usage}`);
  rec.tool = name; rec.action = sub === 'op' ? name : null;
  const j = jsonText(pos[1]);
  parsed = j.value; input = j.text;
  rec.action = sub === 'tool' ? actionOf(name, parsed) : name;
  model = typeof parsed.name === 'string' ? parsed.name : null;
  args.push(name, '-');
  if (sub === 'tool') args.push('--out', out);
} else if (sub === 'batch') {
  let file = pos[0];
  if (!file) finish(2, `error: batch needs a file\n${usage}`);
  if (file === '-') { try { input = fs.readFileSync(0, 'utf8'); } catch { input = ''; } input = input.replace(/^﻿/, ''); rec.args_chars = input.length; }
  else {
    if (!inRun(file)) finish(2, `error: the batch file must be inside this run's folder (${fwd(here)})`);
    try { rec.args_chars = fs.statSync(file).size; } catch (e) { finish(1, `error: cannot read ${fwd(path.relative(here, path.resolve(file)))}: ${e.code || 'unreadable'}`); }
  }
  rec.tool = 'batch'; rec.action = 'batch';
  args.push(file, '--out-dir', flags['out-dir'] ? path.resolve(flags['out-dir']) : path.join(here, 'views'));
  if (flags['keep-going']) args.push('--keep-going');
} else if (sub === 'help') {
  rec.tool = 'art_help'; rec.action = pos[0] ? `topic:${pos[0]}` : 'index';
  args.push(...pos); if (flags.full) args.push('--full');
} else { rec.tool = 'tools'; rec.action = 'tools'; }
args.push('--home', home, '--port', String(cfg.port));

rec.reached = true;
const r = spawnSync(process.execPath, args, { input, env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: (cfg.call_timeout_s || 180) * 1000, cwd: here });
const stdout = r.stdout || '', stderr = r.stderr || '';
process.stdout.write(stdout);
process.stderr.write(stderr);
rec.reply_chars = stdout.length;
rec.images = (stdout.match(/\[image written to /g) || []).length;
let code = r.status;
if (code === null) { code = 124; rec.timed_out = true; }
if (code !== 0) rec.error = (stderr.trim() || stdout.trim() || `exit ${code}`).replace(/^error: /, '').slice(0, 300);
// the file an export wrote, as the tool reported it
if (code === 0 && ((sub === 'tool' && rec.tool === 'art_model' && rec.action === 'export') || (sub === 'op' && rec.tool === 'model_export'))) {
  try {
    const line = stdout.trim().startsWith('{') && sub === 'op' ? stdout.trim() : stdout.split(/\r?\n/).find((l) => l.startsWith('{'));
    const reply = JSON.parse(line);
    if (typeof reply.file === 'string') {
      const abs = path.resolve(reply.file);
      rec.export = { model, file: fwd(reply.file), file_rel: inRun(abs) ? fwd(path.relative(here, abs)) : null, sha1: sha1File(abs), model_sig: model ? modelSig(model) : null, args: exportArgs(parsed) };
    }
  } catch { /* the reply was not the export summary */ }
}
if (sub === 'batch' && code === 0) {
  const exps = [];
  // the export items of the batch, in order, give the model name and the options of each export
  let items = [];
  try {
    const text = (input ?? fs.readFileSync(pos[0], 'utf8')).trim();
    items = text.startsWith('[') ? JSON.parse(text) : text.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('//')).map((l) => JSON.parse(l));
  } catch { items = []; }
  const exportItems = items.filter((it) => it && it.op === 'model_export').map((it) => it.args ?? Object.fromEntries(Object.entries(it).filter(([k]) => k !== 'op' && k !== 'out')));
  let k = 0;
  for (const m of stdout.matchAll(/model_export ok .*?"file":"([^"]+)"/g)) {
    const abs = path.resolve(m[1]);
    const a = exportItems[k++] || {};
    exps.push({ model: typeof a.name === 'string' ? a.name : null, file: fwd(m[1]), file_rel: inRun(abs) ? fwd(path.relative(here, abs)) : null, sha1: sha1File(abs), model_sig: typeof a.name === 'string' ? modelSig(a.name) : null, args: exportArgs(a) });
  }
  if (exps.length) rec.exports = exps;
}
finish(code);
