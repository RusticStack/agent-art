// Runs a built standalone executable the way a user without Node would (package P0.10 proof).
//
//   node scripts/standalone/run-proof.mjs --build <folder with the executable and agent-art-res> --work <empty work folder> [--sheet-browsers <dir>]
//
// Copies the executable and its resource folder to <work>/app/, starts every command from the empty
// folder <work>/cwd/ with PATH reduced to the Windows system folders (only inside the child process),
// AGENT_ART_HOME set to <work>/home, and prints one line per check. This harness itself runs on Node;
// the executable never sees Node, Bun or npm.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const BUILD = path.resolve(opt('build'));
const WORK = path.resolve(opt('work'));
const SHEET_BROWSERS = opt('sheet-browsers');
const isWin = process.platform === 'win32';
const exeName = isWin ? 'agent-art.exe' : 'agent-art';

fs.rmSync(WORK, { recursive: true, force: true });
const APP = path.join(WORK, 'app'), CWD = path.join(WORK, 'cwd'), HOME = path.join(WORK, 'home');
for (const d of [APP, CWD, HOME]) fs.mkdirSync(d, { recursive: true });
fs.copyFileSync(path.join(BUILD, exeName), path.join(APP, exeName));
if (fs.existsSync(path.join(BUILD, 'agent-art-res'))) fs.cpSync(path.join(BUILD, 'agent-art-res'), path.join(APP, 'agent-art-res'), { recursive: true });
const EXE = path.join(APP, exeName);

const sysPath = isWin ? [path.join(process.env.SystemRoot || 'C:\\Windows', 'System32'), process.env.SystemRoot || 'C:\\Windows'].join(';') : '/usr/bin:/bin';
const baseEnv = () => {
  const e = {};
  for (const k of ['SystemRoot', 'SYSTEMROOT', 'windir', 'TEMP', 'TMP', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'LOCALAPPDATA', 'APPDATA', 'ComSpec', 'PATHEXT', 'HOME']) if (process.env[k]) e[k] = process.env[k];
  return { ...e, PATH: sysPath, AGENT_ART_HOME: HOME, AGENT_ART_PORT: '1', AGENT_ART_PROFILE: '' };
};

// 0. the reduced PATH finds no runtime
for (const tool of ['node', 'bun', 'npm']) {
  const r = isWin ? spawnSync('where.exe', [tool], { env: baseEnv(), encoding: 'utf8' }) : spawnSync('/bin/sh', ['-c', `command -v ${tool}`], { env: baseEnv(), encoding: 'utf8' });
  console.log(`PATH check: ${tool} ${r.status === 0 ? `FOUND (${r.stdout.trim()})` : 'not found'}`);
}

function run(cmdArgs, { env = {}, input } = {}) {
  return new Promise((resolve) => {
    const t0 = performance.now();
    const p = spawn(EXE, cmdArgs, { cwd: CWD, env: { ...baseEnv(), ...env }, windowsHide: true });
    let out = '', err = '', first = 0;
    p.stdout.on('data', (d) => { if (!first) first = performance.now() - t0; out += d; });
    p.stderr.on('data', (d) => { err += d; });
    if (input !== undefined) { p.stdin.write(input); p.stdin.end(); } else p.stdin.end();
    const kill = setTimeout(() => p.kill(), 180000);
    p.on('close', (code) => { clearTimeout(kill); resolve({ code, out, err, ms: performance.now() - t0, firstMs: first }); });
  });
}

const released = /RELEASED_SHA256 = '([0-9a-f]{64})'/.exec(fs.readFileSync(path.join(ROOT, 'test', 'toollist-snapshot.test.js'), 'utf8'))[1];
async function listTools(profile) {
  const r = await run(['mcp'], { env: { AGENT_ART_PROFILE: profile }, input: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) + '\n' });
  const line = r.out.split('\n').find((l) => l.includes('"id":1'));
  const tools = line ? JSON.parse(line).result?.tools : undefined;
  const json = JSON.stringify(tools ?? null);
  return { ...r, tools, sha: crypto.createHash('sha256').update(json).digest('hex'), chars: json.length };
}

const times = [];
for (let i = 0; i < 3; i++) {
  const r = await listTools('');
  times.push(r.firstMs.toFixed(0));
  if (i === 0) console.log(`default profile: exit ${r.code}, ${r.tools?.length} tools, ${r.chars} chars, sha256 ${r.sha === released ? 'matches the released list' : `DIFFERS (${r.sha})`}${r.code ? `; stderr ${r.err.slice(0, 300)}` : ''}`);
}
console.log(`start to tools/list reply, default profile, runs 1 (cold: first start of a fresh copy) to 3: ${times.join(', ')} ms`);
const d3 = await listTools('3d');
console.log(`3d profile: exit ${d3.code}, ${d3.tools?.length} tools (${(d3.tools ?? []).map((t) => t.name).join(', ') || 'none registered on this branch'})`);

for (const what of ['where', 'probe', 'cad', 'mesh', 'picture']) {
  const ts = [];
  let last;
  for (let i = 0; i < (['where', 'probe'].includes(what) ? 1 : 3); i++) { last = await run(['selftest', what]); ts.push(last.ms.toFixed(0)); }
  console.log(`selftest ${what}: exit ${last.code}; ${(last.out.trim() || last.err.trim()).split('\n').slice(0, 3).join(' | ').slice(0, 1500)}; process wall ${ts.join(', ')} ms`);
}

const tool = await run(['tool', 'art_list', '{}']);
console.log(`cli bridge (tool art_list {}): exit ${tool.code}; ${(tool.out.trim() || tool.err.trim()).split('\n')[0].slice(0, 200)}; ${tool.ms.toFixed(0)} ms`);
const t3 = await run(['tool', 'art_model', '{"action":"list"}', '--profile', '3d']);
console.log(`cli bridge (tool outside the profile): exit ${t3.code}; ${(t3.out.trim() || t3.err.trim()).split('\n')[0].slice(0, 200)}`);

// sheet: first with no browser anywhere, then with the browsers folder if given
const sheetMissing = await run(['selftest', 'sheet', path.join(CWD, 'sheet-missing.png')], { env: { PLAYWRIGHT_BROWSERS_PATH: path.join(WORK, 'no-browsers') } });
console.log(`sheet without a browser: exit ${sheetMissing.code}; ${(sheetMissing.out + sheetMissing.err).trim().split('\n').slice(0, 2).join(' | ').slice(0, 400)}`);
if (SHEET_BROWSERS) {
  // the existing browser folder is named through PLAYWRIGHT_BROWSERS_PATH (no link is made into it,
  // so cleaning the work folder can never reach it)
  const out = path.join(CWD, 'sheet.png');
  const s = await run(['selftest', 'sheet', out], { env: { PLAYWRIGHT_BROWSERS_PATH: path.resolve(SHEET_BROWSERS) } });
  console.log(`sheet with the browser named by PLAYWRIGHT_BROWSERS_PATH: exit ${s.code}; ${(s.out + s.err).trim().split('\n').slice(0, 3).join(' | ').slice(0, 500)}; ${s.ms.toFixed(0)} ms`);
}
const size = (p) => { const st = fs.statSync(p); return st.isDirectory() ? fs.readdirSync(p).reduce((n, f) => n + size(path.join(p, f)), 0) : st.size; };
console.log(`sizes: executable ${(size(EXE) / 1048576).toFixed(1)} MB, agent-art-res ${fs.existsSync(path.join(APP, 'agent-art-res')) ? (size(path.join(APP, 'agent-art-res')) / 1048576).toFixed(1) : 0} MB`);
