// Reaching outside the session's store (OPT18 A5): art_list {scope:"all"} reads only index files
// and folder listings; art_project import copies the named assets and their graph closure;
// project use --adopt plans then moves a flat-home project into its store, copying what the
// flat home still uses, and restore in the flat home gives back the same files.
import { test, after } from 'node:test';
import http from 'node:http';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Engine } from '../src/engine.js';
import { storePath } from '../src/project.js';
import { stopBroker } from '../src/broker.js';

const brokerHomes = [];
after(async () => { for (const h of brokerHomes) await stopBroker(h); });

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-reach-'));
const store = (home, p) => { const s = storePath(home, p); fs.mkdirSync(s, { recursive: true }); return new Engine({ home: s, sharedHome: home }); };

/** Flat home: project "ships" (palette, three canvases, a review note), a model outside it textured by one of them, a shared dependency. */
function flatHome() {
  const home = tmp();
  const e = new Engine({ home });
  e.run('project_create', { name: 'ships', palette: { hull: '#335577' } });
  for (const n of ['ship_a', 'ship_b', 'shared_tex']) e.run('create', { name: n, width: 8, project: 'ships' });
  e.run('create', { name: 'common', width: 8 });
  e.run('create', { name: 'other', width: 8 });
  e.run('model_create', { name: 'outsider', parts: [{ type: 'box', size: [16, 16, 16], texture: 'shared_tex' }] });
  e.run('graph_link', { from: 'ship_b', rel: 'depends_on', to: 'common' });
  e.run('graph_link', { from: 'ship_a', rel: 'variant_of', to: 'ship_b' });
  e.run('graph_tag', { node: 'ship_a', add: ['hero'] });
  e.run('graph_group', { name: 'fleet', note: 'capital ships', members: ['ship_b'] });
  e.run('review_add', { asset: 'ship_a', note: 'brighter hull' });
  e.flush();
  return { home, e };
}

/** sha1 of every asset file of the flat home (not caches, trash, stores, or the graph file itself). */
function hashes(home) {
  const out = {};
  const walk = (d) => {
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, f.name), rel = path.relative(home, p).replace(/\\/g, '/');
      if (/^(cache|trash|spaces|debug)(\/|$)/.test(rel) || rel === 'graph.json' || rel === 'ui-state.json') continue;
      if (f.isDirectory()) walk(p);
      else out[rel] = crypto.createHash('sha1').update(fs.readFileSync(p)).digest('hex');
    }
  };
  walk(home);
  return out;
}
const graphOf = (home) => {
  const g = JSON.parse(fs.readFileSync(path.join(home, 'graph.json'), 'utf8'));
  const sortObj = (o) => Object.fromEntries(Object.entries(o || {}).sort(([a], [b]) => a.localeCompare(b)));
  return { edges: g.edges, nodes: sortObj(g.nodes), groups: sortObj(g.groups), reviews: g.reviews };
};

test('list scope:"all": every store with counts, no canvas file opened', () => {
  const { home } = flatHome();
  const a = store(home, 'alpha');
  a.run('create', { name: 'x', width: 4 });
  a.run('create', { name: 'y', width: 4 });
  a.flush();
  // count the opens of canvas and model files while listing
  const opened = [];
  const orig = fs.readFileSync;
  fs.readFileSync = function (f, ...r) { const s = String(f).replace(/\\/g, '/'); if (/\/(canvases|models|audio)\//.test(s)) opened.push(s); return orig.call(this, f, ...r); };
  let r;
  try { r = a.run('list', { scope: 'all' }); } finally { fs.readFileSync = orig; }
  assert.deepEqual(r.stores.map((s) => s.store), ['(home)', 'alpha']);
  assert.equal(r.stores[0].canvases, fs.readdirSync(path.join(home, 'canvases')).length);
  assert.equal(r.stores[0].models, 1);
  assert.equal(r.stores[0].projects, 1);
  assert.equal(r.stores[1].canvases, 2);
  assert.equal(r.bound, 'alpha');
  assert.deepEqual(opened, []); // no asset file of any store was opened
  // without scope the list is the store's own, as before
  assert.deepEqual(a.run('list').canvases.map((c) => c.name).sort(), ['x', 'y']);
});

test('import copies the named asset and its closure; the source is untouched', () => {
  const { home } = flatHome();
  const before = hashes(home);
  const a = store(home, 'alpha');
  const r = a.run('project_import', { from: '(home)', names: ['ship_b'] });
  // ship_b needs common (depends_on) and the ships project (part_of + palette); ship_a is not needed
  assert.equal(r.imported, 3);
  assert.deepEqual(new Set(a.run('list').canvases.map((c) => c.name)), new Set(['ship_b', 'common']));
  assert.ok(a.projects.has('ships'));
  assert.ok(a.graph.data.edges.some((ed) => ed.from === 'canvas:ship_b' && ed.rel === 'depends_on' && ed.to === 'canvas:common'));
  assert.ok(!a.graph.data.edges.some((ed) => ed.from === 'canvas:ship_a')); // edge to an asset not carried stays behind
  // group membership travels with the asset; the group is made here
  assert.ok(a.graph.data.edges.some((ed) => ed.from === 'canvas:ship_b' && ed.rel === 'part_of' && ed.to === 'group:fleet'));
  assert.equal(a.graph.data.groups.fleet.note, 'capital ships');
  a.flush();
  for (const f of ['canvases/ship_b.json', 'canvases/common.json', 'projects/ships.json']) {
    assert.equal(fs.readFileSync(path.join(a.home, f), 'utf8'), fs.readFileSync(path.join(home, f), 'utf8'));
  }
  assert.deepEqual(hashes(home), before); // copy, never a move
  // a named asset already here refuses the whole import
  assert.throws(() => a.run('project_import', { from: '(home)', names: ['ship_b'] }), /already in this store/);
  // a dependency already here is kept, the rest is copied (with the review note)
  const r2 = a.run('project_import', { from: '(home)', names: ['ship_a'] });
  assert.equal(r2.imported, 1);
  assert.ok(r2.kept.some((x) => x.startsWith('canvas:ship_b')));
  assert.equal(a.graph.data.reviews.filter((x) => x.asset === 'canvas:ship_a').length, 1);
  assert.deepEqual(a.graph.data.nodes['canvas:ship_a'].tags, ['hero']);
  // another store as the source, and bad sources
  const b = store(home, 'beta');
  assert.equal(b.run('project_import', { from: 'alpha', names: ['common'] }).imported, 1);
  assert.throws(() => b.run('project_import', { from: 'nope', names: ['x'] }), /no store "nope"/);
  assert.throws(() => b.run('project_import', { from: 'beta', names: ['common'] }), /own store/);
  assert.throws(() => b.run('project_import', { from: '(home)', names: ['missing'] }), /unknown node|no /);
});

test('adopt: plan, apply, shared asset copied not moved, restore gives the same flat-home files', () => {
  const { home } = flatHome();
  const before = hashes(home), graphBefore = graphOf(home);
  const s = store(home, 'ships');
  const p = s.run('project_adopt', { name: 'ships' });
  // shared_tex textures a model outside the project: copied; common is not a member: copied
  assert.deepEqual(p.moves, ['canvas:ship_a', 'canvas:ship_b']);
  assert.ok(p.copies.some((x) => x.startsWith('canvas:shared_tex (used by model:outsider')));
  assert.ok(p.copies.some((x) => x.startsWith('canvas:common')));
  assert.ok(p.copies.some((x) => x.startsWith('project:ships'))); // shared_tex stays in it
  assert.deepEqual(hashes(home), before); // the plan changes nothing
  assert.throws(() => s.run('project_adopt', { name: 'ships', confirm: true }), /plan_id/);
  assert.throws(() => s.run('project_adopt', { name: 'ships', plan_id: 'a0', confirm: true }), /out of date/);
  const r = s.run('project_adopt', { name: 'ships', plan_id: p.plan_id, confirm: true });
  assert.equal(r.moved, 2);
  assert.equal(r.copied, 3);
  s.flush();
  assert.deepEqual(s.run('list').canvases.map((c) => c.name).sort(), ['common', 'shared_tex', 'ship_a', 'ship_b']);
  assert.equal(s.graph.data.reviews.length, 1);
  // the flat home keeps what it still uses, the moved ones are in its trash
  const h = new Engine({ home });
  assert.deepEqual(h.run('list').canvases.map((c) => c.name).sort(), ['common', 'other', 'outsider_uv', 'shared_tex']);
  assert.ok(!fs.existsSync(path.join(home, 'canvases', 'ship_a.json')));
  assert.equal(h.graph.data.reviews.length, 0);
  h.run('cleanup_restore', { ids: [r.trash] });
  h.flush();
  assert.deepEqual(hashes(home), before);
  const g = graphOf(home);
  assert.deepEqual(g.edges, graphBefore.edges);
  assert.deepEqual(g.nodes, graphBefore.nodes);
  assert.deepEqual(g.reviews, graphBefore.reviews);
  // guards
  assert.throws(() => new Engine({ home }).run('project_adopt', { name: 'ships' }), /bound session/);
  assert.throws(() => store(home, 'other').run('project_adopt', { name: 'ships' }), /bound to other/);
  assert.throws(() => store(home, 'nothing').run('project_adopt', { name: 'nothing' }), /no project "nothing"/);
});

for (const broker of [false, true]) test(`CLI${broker ? ' (broker)' : ''}: project use <name> --adopt plans, --apply moves; tool art_list scope all and art_project import`, () => {
  const { home } = flatHome();
  if (broker) brokerHomes.push(home);
  const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'agent-art.js');
  const env = { ...process.env, AGENT_ART_HOME: home, AGENT_ART_NO_BROKER: broker ? '' : '1', AGENT_ART_DEBUG: '', AGENT_ART_OPEN: '', AGENT_ART_BROKER_IDLE_MS: '30000' };
  delete env.AGENT_ART_PROJECT;
  delete env.CLAUDE_PROJECT_DIR;
  const dir = tmp();
  const cli = (...args) => spawnSync(process.execPath, [BIN, ...args, '--port', '1'], { cwd: dir, env, encoding: 'utf8', windowsHide: true });
  const plan = cli('project', 'use', 'ships', '--adopt');
  assert.equal(plan.status, 0, plan.stderr);
  const p = JSON.parse(plan.stdout.split('\nadopt: ')[1]);
  assert.equal(p.move, 2);
  assert.ok(fs.existsSync(path.join(home, 'canvases', 'ship_a.json')));
  const r = cli('project', 'use', 'ships', '--adopt', '--apply', p.plan_id);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /"moved":2/);
  assert.ok(!fs.existsSync(path.join(home, 'canvases', 'ship_a.json')));
  assert.ok(fs.existsSync(path.join(storePath(home, 'ships'), 'canvases', 'ship_a.json')));
  const all = cli('tool', 'art_list', '{"scope":"all"}');
  assert.match(all.stdout, /"store":"ships","canvases":4/);
  const imp = cli('tool', 'art_project', '{"action":"import","from":"(home)","names":["other"]}');
  assert.equal(imp.status, 0, imp.stderr);
  assert.ok(fs.existsSync(path.join(storePath(home, 'ships'), 'canvases', 'other.json')));
});
test('MCP: use {adopt:true} plans, plan_id + confirm moves through the hosted server; list scope all; import', async () => {
  const { home } = flatHome();
  const dir = tmp();
  const env = { ...process.env, AGENT_ART_HOME: home, AGENT_ART_NO_BROKER: '1' };
  for (const k of ['AGENT_ART_PROJECT', 'CLAUDE_PROJECT_DIR', 'AGENT_ART_PROFILE', 'AGENT_ART_OPEN', 'AGENT_ART_DEBUG']) delete env[k];
  const port = 21000 + Math.floor(Math.random() * 2000);
  const p = spawn(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'agent-art.js'), 'mcp', '--port', String(port), '--home', home], { cwd: dir, env, stdio: ['pipe', 'pipe', 'pipe'] });
  const replies = new Map();
  let buf = '', err = '', id = 0;
  p.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); replies.set(m.id, m); } });
  p.stderr.on('data', (d) => { err += d; });
  const call = async (name, args = {}) => {
    const n = ++id;
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method: 'tools/call', params: { name, arguments: args } }) + '\n');
    for (let k = 0; k < 1200; k++) { if (replies.has(n)) return replies.get(n).result.content.map((x) => x.text).join('\n'); await new Promise((r) => setTimeout(r, 25)); }
    throw new Error(`timeout on ${name}: ${err}`);
  };
  try {
    const plan = await call('art_project', { action: 'use', name: 'ships', adopt: true });
    assert.match(plan, /^project: ships/);
    const pl = JSON.parse(plan.split('\nadopt: ')[1]);
    assert.deepEqual(pl.moves, ['canvas:ship_a', 'canvas:ship_b']);
    const done = await call('art_project', { action: 'use', name: 'ships', adopt: true, plan_id: pl.plan_id, confirm: true });
    assert.match(done, /"moved":2/);
    assert.match(await call('art_list'), /ship_a/);
    assert.match(await call('art_list', { scope: 'all' }), /"store":"ships"/);
    assert.match(await call('art_project', { action: 'import', from: '(home)', names: ['other'] }), /"imported":1/);
    assert.ok(!fs.existsSync(path.join(home, 'canvases', 'ship_a.json')));
  } finally {
    await new Promise((r) => { p.on('close', r); p.stdin.end(); });
  }
});
const postJSON = (port, body) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port, path: '/api/op', method: 'POST', headers: { 'content-type': 'application/json' } }, (res) => { let b = ''; res.on('data', (d) => { b += d; }); res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } }); });
  req.on('error', reject);
  req.end(JSON.stringify(body));
});

test('CLI adopt while a server holds the flat home loaded: the move runs in the server, a later save there resurrects nothing', async () => {
  const { home } = flatHome();
  const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'agent-art.js');
  const env = { ...process.env, AGENT_ART_HOME: home, AGENT_ART_NO_BROKER: '1', AGENT_ART_DEBUG: '', AGENT_ART_OPEN: '' };
  delete env.AGENT_ART_PROJECT;
  delete env.CLAUDE_PROJECT_DIR;
  const port = 23000 + Math.floor(Math.random() * 2000);
  const srv = spawn(process.execPath, [BIN, 'serve', '--port', String(port), '--home', home], { cwd: tmp(), env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  srv.stdout.on('data', (d) => { log += d; });
  srv.stderr.on('data', (d) => { log += d; });
  try {
    for (let k = 0; ; k++) {
      try { if ((await postJSON(port, { op: 'list', args: {} })).ok) break; } catch { /* not up yet */ }
      if (k > 400) throw new Error(`server did not start: ${log}`);
      await new Promise((r) => setTimeout(r, 25));
    }
    // load the project's canvases in the server and leave an edit pending on one of them
    for (const c of ['ship_a', 'ship_b', 'shared_tex']) assert.ok((await postJSON(port, { op: 'info', args: { canvas: c } })).ok);
    assert.ok((await postJSON(port, { op: 'draw', args: { canvas: 'ship_a', commands: [{ op: 'rect', x: 1, y: 1, w: 1, h: 1, color: '#ff0000' }] } })).ok);
    const dir = tmp();
    const cli = (...args) => new Promise((resolve) => {
      const c = spawn(process.execPath, [BIN, ...args, '--port', String(port)], { cwd: dir, env, windowsHide: true });
      let out = '', err = '';
      c.stdout.on('data', (d) => { out += d; });
      c.stderr.on('data', (d) => { err += d; });
      c.on('exit', (status) => resolve({ status, stdout: out, stderr: err }));
    });
    const plan = await cli('project', 'use', 'ships', '--adopt');
    assert.equal(plan.status, 0, plan.stderr);
    const p = JSON.parse(plan.stdout.split('\nadopt: ')[1]);
    const r = await cli('project', 'use', 'ships', '--adopt', '--apply', p.plan_id);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /"moved":2/);
    const st = storePath(home, 'ships');
    // pixels as saved on disk (a fresh Engine reads the files)
    const px = (h, store, canvas, x) => JSON.stringify(new Engine(store ? { home: storePath(h, store), sharedHome: h } : { home: h }).run('read', { canvas, x, y: x, w: 1, h: 1 })).toLowerCase();
    // the pending edit went with the canvas (the server's Engine saved it before the move)
    assert.match(px(home, 'ships', 'ship_a', 1), /ff0000/);
    const storeBefore = hashes(st);
    // more work on the server's flat home, then wait past its save debounce
    assert.ok((await postJSON(port, { op: 'draw', args: { canvas: 'shared_tex', commands: [{ op: 'rect', x: 2, y: 2, w: 1, h: 1, color: '#00ff00' }] } })).ok);
    assert.ok(!(await postJSON(port, { op: 'draw', args: { canvas: 'ship_a', commands: [{ op: 'rect', x: 3, y: 3, w: 1, h: 1, color: '#0000ff' }] } })).ok); // gone from the flat home
    await new Promise((res) => setTimeout(res, 2500));
    assert.ok(!fs.existsSync(path.join(home, 'canvases', 'ship_a.json')));
    assert.ok(!fs.existsSync(path.join(home, 'canvases', 'ship_b.json')));
    assert.deepEqual(hashes(st), storeBefore); // the store's copies are not overwritten
    assert.match(px(home, null, 'shared_tex', 2), /00ff00/); // the flat home's own copy saved its edit
    assert.doesNotMatch(px(home, 'ships', 'shared_tex', 2), /00ff00/);
  } finally {
    srv.kill();
    await new Promise((r) => srv.on('close', r));
  }
});

test('broker: import / adopt name their second store (both write-lock slots are held)', async () => {
  const { reachStore } = await import('../src/reach.js');
  const h = path.resolve('/h');
  assert.equal(reachStore(h, { kind: 'op', name: 'project_adopt', args: { name: 'x' } }), h);
  assert.equal(reachStore(h, { kind: 'op', name: 'project_import', args: { from: '(home)' } }), h);
  assert.equal(reachStore(h, { kind: 'tool', name: 'art_project', args: { action: 'import', from: 'beta' } }), storePath(h, 'beta'));
  assert.equal(reachStore(h, { kind: 'batch', items: [{ op: 'list' }, { op: 'project_import', args: { from: 'b' } }] }), storePath(h, 'b'));
  assert.equal(reachStore(h, { kind: 'op', name: 'draw', args: {} }), null);
  assert.equal(reachStore(h, { kind: 'op', name: 'list', args: { scope: 'all' } }), null);
});
