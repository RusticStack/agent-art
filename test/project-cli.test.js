// Project per folder on the CLI and the broker: a folder with `.agent-art.json` binds the call to
// <home>/spaces/<project>; two project folders and one unbound folder run the broker sequence at
// once through one broker, each sees only its own store, and each matches its in-process run.
// `agent-art project where|use`; a bad config refuses tool calls and never falls back to the flat home.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { stopBroker, lockFile } from '../src/broker.js';
import { normalize } from '../scripts/perf/measure.mjs';
import { resolveBinding, whereText } from '../src/project.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(ROOT, 'bin', 'agent-art.js');
const tmp = (p = 'agent-art-proj-') => fs.mkdtempSync(path.join(os.tmpdir(), p));
const homes = [];
after(async () => { for (const h of homes) await stopBroker(h); });

const envFor = (home, broker) => {
  const e = { ...process.env, AGENT_ART_HOME: home, AGENT_ART_NO_BROKER: broker ? '' : '1', AGENT_ART_DEBUG: '', AGENT_ART_OPEN: '', AGENT_ART_BROKER_IDLE_MS: '30000' };
  delete e.AGENT_ART_PROJECT;
  delete e.CLAUDE_PROJECT_DIR;
  return e;
};
function run(home, args, { broker = true, cwd, input } = {}) {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [BIN, ...args, '--port', '1'], { cwd, env: envFor(home, broker), windowsHide: true });
    let out = '', err = '';
    c.stdout.on('data', (d) => (out += d));
    c.stderr.on('data', (d) => (err += d));
    c.on('exit', (code) => resolve({ code, out, err }));
    c.stdin.end(input ?? '');
  });
}
const runSync = (home, args, { broker = false, cwd } = {}) => {
  const r = spawnSync(process.execPath, [BIN, ...args, '--port', '1'], { cwd, env: envFor(home, broker), encoding: 'utf8', windowsHide: true });
  return { code: r.status, out: r.stdout, err: r.stderr };
};
const clean = (t, store, home, cwd) => normalize(normalize(normalize(t, store), home), cwd).replace(/\b1\d{12}\b/g, '<T>').replace(/"(\w*_)?ms":\s*[\d.]+/g, '"$1ms":<T>');
function treeOf(dir, norm) {
  const out = {};
  if (!fs.existsSync(dir)) return out;
  for (const rel of fs.readdirSync(dir, { recursive: true })) {
    const p = path.join(dir, rel), k = String(rel).split(path.sep).join('/');
    if (k.startsWith('cache') || k.startsWith('spaces') || fs.statSync(p).isDirectory()) continue;
    out[k] = k.endsWith('.json') ? norm(fs.readFileSync(p, 'utf8')) : fs.readFileSync(p).toString('base64');
  }
  return out;
}

/** A folder: bound to `project` through its own config (null = no config). */
function folder(project) {
  const dir = tmp('agent-art-proj-cwd-');
  if (project) fs.writeFileSync(path.join(dir, '.agent-art.json'), JSON.stringify({ version: 1, project }));
  fs.mkdirSync(path.join(dir, 'taken.png'));
  return dir;
}

/** The broker test's sequence, with canvas names of the folder's own (tag). */
async function sequence(home, broker, project, tag) {
  const cwd = folder(project);
  const store = project ? path.join(home, 'spaces', project) : home;
  const c = `c_${tag}`;
  const steps = [
    ['tool', 'art_create_canvas', JSON.stringify({ name: c, width: 16, height: 16 })],
    ['tool', 'art_draw', JSON.stringify({ canvas: c, commands: [{ op: 'rect', x: 1, y: 1, w: 8, h: 6, color: '#c03020' }] })],
    ['tool', 'art_view', JSON.stringify({ canvas: c, scale: 2 }), '--out', path.join(cwd, 'v.png')],
    ['tool', 'art_info', JSON.stringify({ canvas: c })],
    ['tool', 'art_undo', JSON.stringify({ canvas: c })],
    ['tool', 'art_export', JSON.stringify({ canvas: c, path: './out/c.png' })],
    ['tool', 'art_export', JSON.stringify({ canvas: c, path: 'bare.png', scale: 2 })],
    ['op', 'info', JSON.stringify({ canvas: c })],
    ['op', 'render', JSON.stringify({ canvas: c, scale: 3 }), '--out', path.join(cwd, 'r.png')],
    ['batch', '-', '--keep-going', '--out-dir', cwd],
    ['batch', '-', '--out-dir', cwd],
    ['tool', 'art_list', '{}'],
  ];
  const b = `b_${tag}`;
  const batches = [
    [`{"op":"create","name":"${b}","width":4,"height":4}`, `{"op":"draw","canvas":"${b}","commands":[{"op":"pixel","x":1,"y":1,"color":"#fff"}]}`, '{"op":"bogus"}', `{"op":"render","canvas":"${b}","out":"b1.png"}`].join('\n'),
    [`{"op":"create","name":"${b}a","width":4,"height":4}`, `{"op":"render","canvas":"${b}a","out":"taken.png"}`, `{"op":"create","name":"${b}z","width":4,"height":4}`].join('\n'),
  ];
  let n = 0;
  const outs = [];
  for (const s of steps) {
    const r = await run(home, s, { broker, cwd, input: s[1] === '-' ? batches[n++] : undefined });
    outs.push({ step: s.slice(0, 2).join(' '), code: r.code, out: clean(r.out, store, home, cwd), err: clean(r.err, store, home, cwd) });
  }
  const norm = (t) => clean(t, store, home, cwd);
  return { outs, files: treeOf(store, norm), cwdFiles: treeOf(cwd, norm), cwd };
}

test('two project folders and one unbound folder at once through one broker: each sees only its own', async () => {
  const home = tmp(), ref = tmp();
  homes.push(home);
  const kinds = [['alpha', 'a'], ['beta', 'b'], [null, 'u']];
  const got = await Promise.all(kinds.map(([p, t]) => sequence(home, true, p, t)));
  assert.ok(fs.existsSync(lockFile(home)), 'one broker in the top home');
  for (const p of ['alpha', 'beta']) assert.ok(!fs.existsSync(lockFile(path.join(home, 'spaces', p))), `no broker in the store of ${p}`);
  const want = [];
  for (const [p, t] of kinds) want.push(await sequence(ref, false, p, t)); // in-process, one after another
  for (let k = 0; k < kinds.length; k++) {
    for (let i = 0; i < want[k].outs.length; i++) assert.deepEqual(got[k].outs[i], want[k].outs[i], `${kinds[k][0] ?? '(home)'}: ${want[k].outs[i].step}`);
    assert.deepEqual(got[k].files, want[k].files, `${kinds[k][0] ?? '(home)'} store files`);
    assert.deepEqual(got[k].cwdFiles, want[k].cwdFiles);
  }
  // each list names only its own canvases
  for (let k = 0; k < kinds.length; k++) {
    const list = got[k].outs.at(-1).out;
    const tag = kinds[k][1];
    assert.match(list, new RegExp(`c_${tag}`));
    for (const [, other] of kinds) if (other !== tag) assert.doesNotMatch(list, new RegExp(`[cb]_${other}`), `${tag} sees ${other}`);
  }
  // the stores are where the binding says
  assert.ok(fs.existsSync(path.join(home, 'spaces', 'alpha', 'canvases')));
  assert.ok(fs.existsSync(path.join(home, 'spaces', 'beta', 'canvases')));
  const flat = fs.readdirSync(path.join(home, 'canvases')).join(' ');
  assert.match(flat, /c_u/);
  assert.doesNotMatch(flat, /c_a|c_b/);
});

test('project where and project use', () => {
  const home = tmp();
  const dir = tmp('agent-art-proj-cwd-');
  let r = runSync(home, ['project', 'where'], { cwd: dir });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^project: \(home\)/);
  assert.match(r.out, new RegExp(`store: ${home.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}`));
  assert.match(r.out, /rule: cwd/);
  r = runSync(home, ['project', 'use', 'gamma'], { cwd: dir });
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, '.agent-art.json'), 'utf8')), { version: 1, project: 'gamma' });
  assert.match(r.out, /^project: gamma/);
  // a sub folder inherits it
  const sub = path.join(dir, 'a', 'b');
  fs.mkdirSync(sub, { recursive: true });
  assert.equal(runSync(home, ['tool', 'art_create_canvas', '{"name":"g","width":4,"height":4}'], { cwd: sub }).code, 0);
  assert.ok(fs.existsSync(path.join(home, 'spaces', 'gamma', 'canvases')));
  assert.ok(!fs.existsSync(path.join(home, 'canvases')), 'the flat home got nothing');
  // --project names a store without a file
  r = runSync(home, ['project', 'where', '--project', 'delta'], { cwd: dir });
  assert.match(r.out, /^project: delta/);
  assert.match(r.out, /rule: --project/);
  // bad names are refused
  r = runSync(home, ['project', 'use', 'Bad Name'], { cwd: dir });
  assert.notEqual(r.code, 0);
  assert.match(r.err, /not a valid name/);
  // (home) removes this folder's config
  r = runSync(home, ['project', 'use', '(home)'], { cwd: dir });
  assert.equal(r.code, 0, r.err);
  assert.ok(!fs.existsSync(path.join(dir, '.agent-art.json')));
  assert.match(r.out, /^project: \(home\)/);
});

test('a bad config refuses tool calls and never falls back to the flat home; where still answers', () => {
  const home = tmp();
  const dir = tmp('agent-art-proj-cwd-');
  fs.writeFileSync(path.join(dir, '.agent-art.json'), '{ not json');
  for (const args of [['tool', 'art_list', '{}'], ['op', 'list', '{}'], ['tool', 'art_create_canvas', '{"name":"x","width":4,"height":4}']]) {
    for (const broker of [false, true]) {
      const r = runSync(home, args, { cwd: dir, broker });
      assert.equal(r.code, 1);
      assert.match(r.err, /^error: project config .* does not parse/);
    }
  }
  assert.ok(!fs.existsSync(path.join(home, 'canvases')), 'nothing written to the flat home');
  const w = runSync(home, ['project', 'where'], { cwd: dir });
  assert.equal(w.code, 0, w.err);
  assert.match(w.out, /error: project config/);
  fs.writeFileSync(path.join(dir, '.agent-art.json'), JSON.stringify({ version: 1, project: 'UPPER' }));
  assert.match(runSync(home, ['tool', 'art_list', '{}'], { cwd: dir }).err, /not a valid name/);
  // use repairs it
  assert.equal(runSync(home, ['project', 'use', 'fixed'], { cwd: dir }).code, 0);
  assert.equal(runSync(home, ['tool', 'art_list', '{}'], { cwd: dir }).code, 0);
});

test('art_project where / use through the CLI tool bridge, in-process and with the broker: the MCP reply text', () => {
  for (const broker of [false, true]) {
    const home = tmp();
    homes.push(home);
    const dir = tmp('agent-art-proj-cwd-');
    // where: the folder's binding; use: rebound from its start folder, as the MCP server does
    const expect = (used) => whereText(resolveBinding({ home, ...(used ? { dir } : {}), env: {}, cwd: dir, client: 'cli' }), home);
    let r = runSync(home, ['tool', 'art_project', '{"action":"where"}'], { cwd: dir, broker });
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out.trimEnd(), expect());
    assert.match(r.out, /^project: \(home\)/);
    r = runSync(home, ['tool', 'art_project', '{"action":"use","name":"gamma"}'], { cwd: dir, broker });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, '.agent-art.json'), 'utf8')), { version: 1, project: 'gamma' });
    assert.equal(r.out.trimEnd(), expect(true));
    assert.match(r.out, /^project: gamma/);
    r = runSync(home, ['tool', 'art_project', '{"action":"use","name":"Bad Name"}'], { cwd: dir, broker });
    assert.notEqual(r.code, 0);
    assert.match(r.err, /not a valid name/);
    // a bad config: where still answers, use repairs it
    fs.writeFileSync(path.join(dir, '.agent-art.json'), '{ not json');
    r = runSync(home, ['tool', 'art_project', '{"action":"where"}'], { cwd: dir, broker });
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out.trimEnd(), expect());
    assert.match(r.out, /error: project config/);
    r = runSync(home, ['tool', 'art_project', '{"action":"use","name":"(home)"}'], { cwd: dir, broker });
    assert.equal(r.code, 0, r.err);
    assert.ok(!fs.existsSync(path.join(dir, '.agent-art.json')));
    assert.equal(r.out.trimEnd(), expect(true));
    assert.ok(!fs.existsSync(path.join(home, 'canvases')), 'nothing written to the flat home');
  }
});