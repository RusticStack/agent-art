// The entry bin/agent-art.js: Node version check, compile cache folder, Node's switches respected.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ENTRY = path.join(ROOT, 'bin', 'agent-art.js');
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aa-boot-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

/** Runs the entry with a cache base folder of its own (LOCALAPPDATA / XDG_CACHE_HOME / HOME). */
function run(args, { base, env = {}, pre = [] } = {}) {
  const e = { ...process.env, AGENT_ART_HOME: path.join(tmp, 'home'), AGENT_ART_PORT: '1', NODE_COMPILE_CACHE: '', NODE_DISABLE_COMPILE_CACHE: '', ...env };
  delete e.NODE_COMPILE_CACHE; delete e.NODE_DISABLE_COMPILE_CACHE;
  Object.assign(e, env);
  if (base) Object.assign(e, { LOCALAPPDATA: base, XDG_CACHE_HOME: base, HOME: base, USERPROFILE: base });
  return spawnSync(process.execPath, [...pre, ENTRY, ...args], { env: e, encoding: 'utf8', timeout: 60_000 });
}
const cacheOf = (base) => (process.platform === 'darwin' ? path.join(base, 'Library', 'Caches') : base);

test('bootstrap: an old Node prints one line and exits 1', () => {
  const stub = `data:text/javascript,Object.defineProperty(process.versions,'node',{value:'24.1.0'});Object.defineProperty(process,'version',{value:'v24.1.0'})`;
  const r = run(['tools'], { pre: ['--import', stub], env: { NODE_DISABLE_COMPILE_CACHE: '1' } });
  assert.equal(r.status, 1);
  assert.equal(r.stderr, 'Agent Art needs Node.js 26.13 or newer. This is v24.1.0. Install the current LTS from nodejs.org.\n');
  assert.equal(r.stdout, '');
});

test('bootstrap: creates the version cache folder and removes other versions', () => {
  const base = path.join(tmp, 'c1');
  const root = path.join(cacheOf(base), 'agent-art', 'compile-cache');
  fs.mkdirSync(path.join(root, '0.0.1'), { recursive: true });
  fs.writeFileSync(path.join(root, '0.0.1', 'x'), 'old');
  const r = run(['tools'], { base });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(path.join(root, VERSION)), 'version folder made');
  assert.ok(fs.readdirSync(path.join(root, VERSION), { recursive: true }).length > 0, 'cache entries written');
  assert.ok(!fs.existsSync(path.join(root, '0.0.1')), 'old version folder removed');
  const again = run(['tools'], { base });
  assert.equal(again.stdout, r.stdout, 'same output with a warm cache');
});

test('bootstrap: NODE_DISABLE_COMPILE_CACHE=1 makes no folder', () => {
  const base = path.join(tmp, 'c2');
  const r = run(['tools'], { base, env: { NODE_DISABLE_COMPILE_CACHE: '1' } });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!fs.existsSync(path.join(cacheOf(base), 'agent-art')));
});

test('bootstrap: a cache folder that cannot be made does not stop the run', () => {
  const base = path.join(tmp, 'c3-file');
  fs.writeFileSync(base, 'not a folder');
  const r = run(['tools'], { base });
  const ok = run(['tools'], { env: { NODE_DISABLE_COMPILE_CACHE: '1' } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, ok.stdout);
});
