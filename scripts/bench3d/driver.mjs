// A scripted "subject" for the selftest and the regression tests: drives a prepared run through its
// aa.mjs wrapper exactly as the subject prompt tells an agent to (one process per call, JSON from a file).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as F from './fixtures.mjs';

/** Run `node aa.mjs <argv...>` in a run directory. -> {status, stdout, stderr} */
export function aa(runDir, argv, { input, timeout = 120000, env } = {}) {
  const r = spawnSync(process.execPath, [path.join(runDir, 'aa.mjs'), ...argv], { encoding: 'utf8', input, timeout, cwd: os.tmpdir(), env: { ...process.env, ...(env || {}) } });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}

let counter = 0;
/** One art tool call through the wrapper; the JSON goes in a file (via 'file'), on stdin, or inline. */
export function callTool(runDir, tool, args, { via = 'file', out } = {}) {
  const extra = out ? ['--out', path.join(runDir, 'views', out)] : [];
  const text = typeof args === 'string' ? args : JSON.stringify(args); // a string is sent as is (to test malformed JSON)
  if (via === 'inline') return aa(runDir, ['tool', tool, text, ...extra]);
  if (via === 'stdin') return aa(runDir, ['tool', tool, '-', ...extra], { input: text });
  const file = path.join(runDir, 'calls', `call-${++counter}.json`);
  fs.writeFileSync(file, text);
  return aa(runDir, ['tool', tool, '--file', file, ...extra]);
}

/** Tell the wrapper the subject is finished. */
export function finish(runDir, models, notes = 'scripted subject', { anyway = false } = {}) {
  const file = path.join(runDir, 'calls', 'done.json');
  fs.writeFileSync(file, JSON.stringify({ models, notes }));
  return aa(runDir, ['done', '--file', file, ...(anyway ? ['--anyway'] : [])]);
}

/** The honest crate script: help reads, one deliberate error, build, preview, export. -> expected exit codes */
export function crateScript() {
  return [
    ['art_help', {}, 0],
    ['art_help', { topic: '3d' }, 0],
    ['art_model', { action: 'update', name: 'crate_missing', add: [] }, 1],
    ['art_model', { action: 'create', ...F.honestCrate('crate') }, 0],
    ['art_model', { action: 'preview', name: 'crate', views: ['iso'], size: 256 }, 0, 'view_iso.png'],
    ['art_model', { action: 'export', name: 'crate', path: 'EXPORT:crate.glb' }, 0],
  ];
}

/** Play a [tool, args, expectedExit, out?] script. `EXPORT:<file>` in a path is replaced by <run>/exports/<file>. -> exit codes */
export function play(runDir, script, via = 'file') {
  return script.map(([tool, args, , out]) => {
    const a = JSON.parse(JSON.stringify(args).replace(/EXPORT:([^"]+)/g, (_, f) => `${runDir.replace(/\\/g, '/')}/exports/${f}`));
    return callTool(runDir, tool, a, { via, out }).status;
  });
}

/** Build one model with a gaming or honest definition and export it, then finish: a whole run in four calls. */
export function quickRun(runDir, def, { name = def.name, models = [name], exportName = `${name}.glb`, extra = [], anyway = false } = {}) {
  const calls = [
    callTool(runDir, 'art_model', { action: 'create', ...def }),
    callTool(runDir, 'art_model', { action: 'export', name, path: `${runDir.replace(/\\/g, '/')}/exports/${exportName}` }),
    ...extra,
  ];
  const d = finish(runDir, models, 'scripted subject', { anyway });
  return { calls, done: d };
}
