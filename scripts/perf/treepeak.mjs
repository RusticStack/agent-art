// Runs one command and reports its wall time and the peak memory of its whole process tree
// (Windows tree monitor, treemon.ps1). For commands that are not perf cases, such as a test run.
// Use: node scripts/perf/treepeak.mjs [--json out.json] -- <command> [args ...]
import fs from 'node:fs';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { startMonitor } from './measure.mjs';

export async function treePeak(cmd, args, { cwd = process.cwd(), env = process.env } = {}) {
  const free_mb_at_start = Math.round(os.freemem() / 1048576);
  const child = spawn(cmd, args, { cwd, env, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true, shell: process.platform === 'win32' && !/\.exe$/i.test(cmd) && cmd !== process.execPath });
  const exited = new Promise((r) => child.on('exit', (code) => r(code)));
  const mon = startMonitor(child.pid);
  const t0 = performance.now();
  const code = await exited;
  const wall_ms = Math.round(performance.now() - t0);
  const tree = await mon.done;
  return { command: [cmd, ...args].join(' '), code, wall_ms, free_mb_at_start, tree_peak_ws_mb: tree.tree_peak_ws_mb, tree_sum_own_peak_mb: tree.tree_sum_own_peak_mb, processes: tree.by_name_peak_mb, note: tree.note };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const a = process.argv.slice(2);
  const sep = a.indexOf('--');
  if (sep < 0 || sep === a.length - 1) { console.error('usage: node scripts/perf/treepeak.mjs [--json out.json] -- <command> [args ...]'); process.exit(2); }
  const j = a.indexOf('--json');
  const [cmd, ...rest] = a.slice(sep + 1);
  const r = await treePeak(cmd === 'node' ? process.execPath : cmd, rest);
  const { processes, ...line } = r;
  console.error(JSON.stringify(line));
  if (j >= 0 && j < sep) fs.writeFileSync(a[j + 1], JSON.stringify(r, null, 1) + '\n');
  process.exitCode = r.code ?? 1;
}
