// The home's broker: `agent-art tool|op|batch` through the broker give the same replies, stderr
// lines and files as in-process; parallel callers on one home; a crashed broker's lock is taken
// over; a broker with another set-up is never used; the server and --in-process paths stay as they were.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Admission, memoryClass, forwardedFlags, takeStartLock, lockFile, stopBroker, brokerStatus } from '../src/broker.js';
import { normalize } from '../scripts/perf/measure.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(ROOT, 'bin', 'agent-art.js');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-broker-'));
const homes = [];
after(async () => { for (const h of homes) await stopBroker(h); });

const envFor = (home, broker, extra = {}) => ({ ...process.env, AGENT_ART_HOME: home, AGENT_ART_NO_BROKER: broker ? '' : '1', AGENT_ART_DEBUG: '', AGENT_ART_OPEN: '', AGENT_ART_BROKER_IDLE_MS: '30000', ...extra });
function cli(home, args, { broker = true, cwd = ROOT, env = {}, input } = {}) {
  const r = spawnSync(process.execPath, [BIN, ...args, '--port', '1'], { cwd, env: envFor(home, broker, env), encoding: 'utf8', input, windowsHide: true });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
function cliAsync(home, args, { broker = true } = {}) {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [BIN, ...args, '--port', '1'], { cwd: ROOT, env: envFor(home, broker), windowsHide: true });
    let out = '', err = '';
    c.stdout.on('data', (d) => (out += d));
    c.stderr.on('data', (d) => (err += d));
    c.on('exit', (code) => resolve({ code, out, err }));
  });
}
const clean = (t, home, cwd) => normalize(normalize(t, home), cwd).replace(/\b1\d{12}\b/g, '<T>').replace(/"(\w*_)?ms":\s*[\d.]+/g, '"$1ms":<T>');

/** Every file under dir except cache/: JSON text with paths and times normalised, other files as bytes (base64). */
function treeOf(dir, home, cwd) {
  const out = {};
  for (const rel of fs.readdirSync(dir, { recursive: true })) {
    const p = path.join(dir, rel), k = String(rel).split(path.sep).join('/');
    if (k.startsWith('cache') || fs.statSync(p).isDirectory()) continue;
    out[k] = k.endsWith('.json') ? clean(fs.readFileSync(p, 'utf8'), home, cwd) : fs.readFileSync(p).toString('base64');
  }
  return out;
}
const hashTree = (h) => treeOf(h, h, h);

/** One sequence of calls over several families; returns every call's output plus the home's files. */
function sequence(home, broker) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-broker-cwd-'));
  const steps = [
    ['tool', 'art_create_canvas', '{"name":"c1","width":16,"height":16}'],
    ['tool', 'art_draw', '{"canvas":"c1","commands":[{"op":"rect","x":1,"y":1,"w":8,"h":6,"color":"#c03020"},{"op":"line","x0":0,"y0":15,"x1":15,"y1":0,"color":"#20a040"}]}'],
    ['tool', 'art_view', '{"canvas":"c1","scale":2}', '--out', path.join(cwd, 'v.png')],
    ['tool', 'art_info', '{"canvas":"c1"}'],
    ['tool', 'art_undo', '{"canvas":"c1"}'], // fresh state per call: nothing to undo, as in-process
    ['tool', 'art_export', '{"canvas":"c1","path":"./out/c1.png"}'], // "./" resolves against the caller's folder
    ['tool', 'art_export', '{"canvas":"c1","path":"bare.png","scale":2}'],
    ['tool', 'art_list', '{}'],
    ['tool', 'art_nope', '{}'],
    ['op', 'info', '{"canvas":"c1"}'],
    ['op', 'render', '{"canvas":"c1","scale":3}', '--out', path.join(cwd, 'r.png')],
    ['op', 'nope_op', '{}'],
    ['batch', '-', '--keep-going', '--out-dir', cwd],
    ['tool', 'art_list', '{}', '--profile', 'nonsense'],
    // no --keep-going: item 1's image cannot be written (its path is a folder), so the batch stops
    // there and item 2 never runs; the home must not get canvas b2
    ['batch', '-', '--out-dir', cwd],
    ['tool', 'art_list', '{}'],
  ];
  fs.mkdirSync(path.join(cwd, 'taken.png'));
  const batch = ['{"op":"create","name":"b1","width":4,"height":4}', '{"op":"draw","canvas":"b1","commands":[{"op":"pixel","x":1,"y":1,"color":"#fff"}]}', '{"op":"undo","canvas":"b1"}', '{"op":"bogus"}', '{"op":"render","canvas":"b1","out":"b1.png"}'].join('\n');
  const stop = ['{"op":"create","name":"b2a","width":4,"height":4}', '{"op":"render","canvas":"b2a","out":"taken.png"}', '{"op":"create","name":"b2","width":4,"height":4}'].join('\n');
  let batches = 0;
  const outs = steps.map((s) => {
    const r = cli(home, s, { broker, cwd, input: s[1] === '-' ? (batches++ ? stop : batch) : undefined });
    return { step: s.slice(0, 2).join(' '), code: r.code, out: clean(r.out, home, cwd), err: clean(r.err, home, cwd) };
  });
  const files = { ...treeOf(home, home, cwd), ...Object.fromEntries(Object.entries(treeOf(cwd, home, cwd)).map(([k, v]) => [`cwd/${k}`, v])) };
  return { outs, files };
}

test('broker and in-process give the same replies, stderr, exit codes and files', async () => {
  const a = tmp(), b = tmp();
  homes.push(a);
  const inproc = sequence(b, false);
  const broker = sequence(a, true);
  assert.ok(fs.existsSync(lockFile(a)), 'the broker ran');
  assert.ok(!fs.existsSync(lockFile(b)), 'in-process made no broker');
  for (let i = 0; i < inproc.outs.length; i++) assert.deepEqual(broker.outs[i], inproc.outs[i], `step ${inproc.outs[i].step}`);
  assert.deepEqual(broker.files, inproc.files);
  // the sequence covers images, errors and the fresh-state undo
  assert.match(inproc.outs[2].out, /image written to/);
  assert.match(inproc.outs[4].err, /nothing to undo/);
  // the batch without --keep-going stopped at the failed write: b2 was never made, in either mode
  const stopped = inproc.outs[inproc.outs.length - 2];
  assert.match(stopped.out, /\[1\] render FAILED[\s\S]*stopped at item 1 of 3/);
  assert.equal(stopped.code, 1);
  for (const files of [inproc.files, broker.files]) {
    assert.ok(Object.keys(files).some((k) => k.startsWith('canvases/b2a')), 'b2a was made');
    assert.ok(!Object.keys(files).some((k) => k.startsWith('canvases/b2.') || k.startsWith('canvases/b2/')), 'b2 was never made');
  }
  assert.ok(inproc.outs.some((o) => o.code !== 0) && inproc.outs.some((o) => o.code === 0));
  const st = await brokerStatus(a);
  assert.ok(st.calls >= inproc.outs.length - 1, `broker served the calls (${st.calls})`);
});

test('two callers write different canvases at once through one broker', async () => {
  const home = tmp(), ref = tmp();
  homes.push(home);
  const make = (h, broker, n) => Promise.all(['x', 'y'].map(async (who) => {
    const rs = [];
    for (let i = 0; i < n; i++) {
      rs.push(await cliAsync(h, ['tool', 'art_create_canvas', JSON.stringify({ name: `${who}${i}`, width: 8, height: 8 })], { broker }));
      rs.push(await cliAsync(h, ['tool', 'art_draw', JSON.stringify({ canvas: `${who}${i}`, commands: [{ op: 'rect', x: 0, y: 0, w: 4 + i, h: 3, color: who === 'x' ? '#ff0000' : '#0000ff' }] })], { broker }));
    }
    return rs;
  }));
  const got = await make(home, true, 4);
  const want = await make(ref, false, 4);
  for (const rs of got) for (const r of rs) assert.equal(r.code, 0, r.err);
  assert.deepEqual(got.map((rs) => rs.map((r) => clean(r.out, home, home))), want.map((rs) => rs.map((r) => clean(r.out, ref, ref))));
  const canv = (h) => Object.fromEntries(Object.entries(hashTree(h)).filter(([k]) => k.startsWith('canvases/')));
  assert.deepEqual(canv(home), canv(ref));
  assert.equal(Object.keys(canv(home)).length, 8);
  // a fresh in-process call sees every canvas
  assert.deepEqual(clean(cli(home, ['tool', 'art_list', '{}'], { broker: false }).out, home, home), clean(cli(ref, ['tool', 'art_list', '{}'], { broker: false }).out, ref, ref));
});

test("a crashed broker's lock and start lock are taken over", async () => {
  const home = tmp();
  homes.push(home);
  fs.mkdirSync(path.join(home, 'cache'), { recursive: true });
  const dead = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' });
  const deadPid = Number(dead.stdout);
  fs.writeFileSync(lockFile(home), JSON.stringify({ pid: deadPid, port: 1, token: 'x'.repeat(48), version: '0', stamp: 'old' }));
  fs.writeFileSync(path.join(home, 'cache', 'broker.lock'), JSON.stringify({ pid: deadPid, at: Date.now() }));
  const r = cli(home, ['tool', 'art_list', '{}']);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.err, '');
  const b = JSON.parse(fs.readFileSync(lockFile(home), 'utf8'));
  assert.notEqual(b.pid, deadPid);
  assert.ok((await brokerStatus(home))?.pid === b.pid);
  assert.ok(!fs.existsSync(path.join(home, 'cache', 'broker.lock')), 'start lock released');
  // a live start lock is not taken over
  fs.writeFileSync(path.join(home, 'cache', 'broker.lock'), JSON.stringify({ pid: process.pid, at: Date.now() }));
  assert.equal(takeStartLock(home), false);
  fs.rmSync(path.join(home, 'cache', 'broker.lock'));
});

test('a broker with another set-up is never used: in-process with one stderr note, same reply', () => {
  const home = tmp(), ref = tmp();
  homes.push(home);
  assert.equal(cli(home, ['tool', 'art_list', '{}'], { env: { AGENT_ART_MEMORY_MB: '64' } }).code, 0);
  const pid = JSON.parse(fs.readFileSync(lockFile(home), 'utf8')).pid;
  const r = cli(home, ['tool', 'art_create_canvas', '{"name":"m","width":4,"height":4}'], { env: { AGENT_ART_MEMORY_MB: '65' } });
  const w = cli(ref, ['tool', 'art_create_canvas', '{"name":"m","width":4,"height":4}'], { broker: false });
  assert.equal(r.code, 0);
  assert.equal(clean(r.out, home, home), clean(w.out, ref, ref));
  assert.match(r.err, /^note: the broker of .* this call runs in-process/);
  assert.equal(r.err.trim().split('\n').length, 1);
  assert.equal(JSON.parse(fs.readFileSync(lockFile(home), 'utf8')).pid, pid, 'the other broker was left alone');
  // a broker of another version: same rule
  const b = JSON.parse(fs.readFileSync(lockFile(home), 'utf8'));
  assert.ok(b.version && b.stamp);
});

test('--in-process and AGENT_ART_NO_BROKER keep the old path; a server on the port is used as before', async () => {
  const home = tmp();
  const r1 = spawnSync(process.execPath, [BIN, '--in-process', 'tool', 'art_list', '{}', '--port', '1'], { env: envFor(home, true), encoding: 'utf8' });
  assert.equal(r1.status, 0, r1.stderr);
  assert.equal(cli(home, ['tool', 'art_list', '{}'], { broker: false }).code, 0);
  assert.ok(!fs.existsSync(lockFile(home)));
  // `serve` on a port with this home: the CLI goes to it, not to a broker (the MCP server path)
  const port = 7563;
  const srv = spawn(process.execPath, [BIN, 'serve', '--port', String(port)], { env: envFor(home, true), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  try {
    await new Promise((res, rej) => { srv.stdout.on('data', (d) => { if (/Agent Art UI/.test(String(d))) res(); }); srv.on('exit', () => rej(new Error('serve exited'))); });
    const r = spawnSync(process.execPath, [BIN, 'tool', 'art_create_canvas', '{"name":"s","width":4,"height":4}', '--port', String(port)], { env: envFor(home, true), encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(!fs.existsSync(lockFile(home)), 'no broker while a server serves the home');
    const h = await (await fetch(`http://127.0.0.1:${port}/api/health`)).json();
    assert.equal(h.canvases, 1);
  } finally {
    srv.kill();
  }
});

test('memory classes and the admission budget', async () => {
  assert.equal(memoryClass({ kind: 'tool', name: 'art_list' }), 'small');
  assert.equal(memoryClass({ kind: 'tool', name: 'art_model', args: { action: 'render' } }), 'render');
  assert.equal(memoryClass({ kind: 'tool', name: 'art_model', args: { action: 'list' } }), 'small');
  assert.equal(memoryClass({ kind: 'tool', name: 'art_solid' }), 'heavy3d');
  assert.equal(memoryClass({ kind: 'batch', items: [{ op: 'info' }, { op: 'model_render' }] }), 'render');
  const adm = new Admission({ budgetMb: 300, threads: 8 });
  const order = [];
  await adm.admit(256); order.push('a');
  const b = adm.admit(256).then(() => order.push('b'));
  const c = adm.admit(64).then(() => order.push('c'));
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(order, ['a'], 'over budget: b waits, and c waits behind it (first in, first out)');
  adm.release(256);
  await b;
  assert.deepEqual(order, ['a', 'b'], 'c (64 MB) still over the budget beside b');
  adm.release(256);
  await c;
  assert.deepEqual(order, ['a', 'b', 'c']);
  const one = new Admission({ budgetMb: 10, threads: 1 });
  await one.admit(9999); // nothing runs: always admitted
  assert.equal(one.running, 1);
  // threads scale with demand: one per two calls running or waiting, up to the ceiling
  const scaled = (n) => { const s = new Admission({ budgetMb: 1e6, threads: 8, perThread: 2 }); for (let i = 0; i < n; i++) s.admit(1); return s.running; };
  assert.deepEqual([1, 2, 4, 8, 16, 32].map(scaled), [1, 1, 2, 4, 8, 8]);
  assert.deepEqual(forwardedFlags(['--import', 'x.mjs', '--no-warnings', '--import=y', '--inspect', '--max-old-space-size=99', '--stack-size=900']), ['--no-warnings', '--stack-size=900']);
});
