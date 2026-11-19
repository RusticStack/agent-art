// Project per folder through MCP (OPT18 A3): several MCP sessions on one server port, each bound
// from its own folder's .agent-art.json, see only their own store; an unbound session is the flat
// home; the change line; a bad config refuses every tool but art_project where / use.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const cfg = (dir, project) => fs.writeFileSync(path.join(dir, '.agent-art.json'), JSON.stringify({ version: 1, project }) + '\n');

function mcp({ home, port, cwd }) {
  const env = { ...process.env, AGENT_ART_HOME: home, AGENT_ART_NO_BROKER: '1' };
  for (const k of ['AGENT_ART_PROJECT', 'CLAUDE_PROJECT_DIR', 'AGENT_ART_PROFILE', 'AGENT_ART_OPEN', 'AGENT_ART_DEBUG']) delete env[k];
  const p = spawn(process.execPath, [path.join(ROOT, 'bin', 'agent-art.js'), 'mcp', '--port', String(port), '--home', home], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
  const replies = new Map();
  let buf = '', err = '', id = 0;
  p.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); replies.set(m.id, m); }
  });
  p.stderr.on('data', (d) => { err += d; });
  const call = async (name, args = {}) => {
    const n = ++id;
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method: 'tools/call', params: { name, arguments: args } }) + '\n');
    for (let k = 0; k < 1200; k++) {
      if (replies.has(n)) return replies.get(n).result;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`timeout on ${name}: ${err}`);
  };
  const text = (r) => r.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  return { p, call, text, err: () => err, close: () => new Promise((r) => { p.on('close', r); p.stdin.end(); }) };
}

const getJSON = (url) => new Promise((resolve, reject) => {
  http.get(url, (res) => { let b = ''; res.on('data', (d) => { b += d; }); res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } }); }).on('error', reject);
});

/** Open an SSE stream; returns the events seen so far and a close. */
function sse(url) {
  const events = [];
  const req = http.get(url, (res) => {
    let b = '';
    res.on('data', (d) => {
      b += d;
      let i;
      while ((i = b.indexOf('\n\n')) >= 0) { const chunk = b.slice(0, i); b = b.slice(i + 2); if (chunk.startsWith('data: ')) events.push(JSON.parse(chunk.slice(6))); }
    });
  });
  req.on('error', () => {});
  return { events, close: () => req.destroy() };
}

const names = (listText) => [...new Set([...listText.matchAll(/\b([aub]\d)\b/g)].map((m) => m[1]))].sort();

test('two project folders and one unbound folder through one MCP server port: each sees only its own', async () => {
  const home = tmp('aa-a3-home-');
  const A = tmp('aa-a3-alpha-'), B = tmp('aa-a3-beta-'), U = tmp('aa-a3-flat-');
  cfg(A, 'alpha'); cfg(B, 'beta');
  const port = 19000 + Math.floor(Math.random() * 2000);
  const a = mcp({ home, port, cwd: A });
  let b, u, stream;
  try {
    // the first session hosts the server; the others proxy to it
    assert.equal(a.call && (await a.call('art_create_canvas', { name: 'a1', width: 8, height: 8 })).isError, undefined);
    b = mcp({ home, port, cwd: B });
    u = mcp({ home, port, cwd: U });
    await b.call('art_create_canvas', { name: 'b1', width: 8, height: 8 });
    await u.call('art_create_canvas', { name: 'u1', width: 8, height: 8 });
    assert.match(b.err(), /using existing Agent Art server/);
    assert.match(u.err(), /using existing Agent Art server/);

    // tool lists
    assert.deepEqual(names(a.text(await a.call('art_list'))), ['a1']);
    assert.deepEqual(names(b.text(await b.call('art_list'))), ['b1']);
    assert.deepEqual(names(u.text(await u.call('art_list'))), ['u1']);
    // a bound session cannot reach another store or the flat home
    assert.equal((await a.call('art_info', { canvas: 'b1' })).isError, true);
    assert.equal((await a.call('art_info', { canvas: 'u1' })).isError, true);

    // HTTP routes take ?project=; absent is the flat home
    const base = `http://127.0.0.1:${port}`;
    const health = await getJSON(`${base}/api/health`);
    assert.deepEqual([...health.projects].sort(), ['alpha', 'beta']);
    assert.equal(path.resolve(health.home), path.resolve(home));
    assert.deepEqual((await getJSON(`${base}/api/canvases?project=alpha`)).canvases.map((c) => c.name), ['a1']);
    assert.deepEqual((await getJSON(`${base}/api/canvases`)).canvases.map((c) => c.name), ['u1']);
    const graphIds = (g) => JSON.stringify(g);
    const ga = graphIds(await getJSON(`${base}/api/graph?project=alpha`));
    assert.ok(ga.includes('a1') && !ga.includes('b1') && !ga.includes('u1'));
    const gu = graphIds(await getJSON(`${base}/api/graph`));
    assert.ok(gu.includes('u1') && !gu.includes('a1') && !gu.includes('b1'));
    const assets = JSON.stringify(await getJSON(`${base}/api/assets?project=beta`));
    assert.ok(assets.includes('b1') && !assets.includes('a1'));

    // events: a beta listener hears beta's ops only
    stream = sse(`${base}/api/events?project=beta`);
    await new Promise((r) => setTimeout(r, 300));
    await a.call('art_draw', { canvas: 'a1', commands: [{ op: 'rect', x: 1, y: 1, w: 1, h: 1, color: '#ff0000' }] });
    await u.call('art_draw', { canvas: 'u1', commands: [{ op: 'rect', x: 1, y: 1, w: 1, h: 1, color: '#ff0000' }] });
    await b.call('art_draw', { canvas: 'b1', commands: [{ op: 'rect', x: 1, y: 1, w: 1, h: 1, color: '#ff0000' }] });
    await new Promise((r) => setTimeout(r, 300));
    const heard = JSON.stringify(stream.events);
    assert.ok(heard.includes('b1'), heard);
    assert.ok(!heard.includes('a1') && !heard.includes('u1'), heard);

    // where
    const w = a.text(await a.call('art_project', { action: 'where' }));
    assert.match(w, /^project: alpha$/m);
    assert.ok(w.includes(path.join(home, 'spaces', 'alpha')));
    assert.match(u.text(await u.call('art_project', { action: 'where' })), /^project: \(home\)$/m);

    // the change line: once after the edit, the binding stays
    cfg(A, 'gamma');
    const r1 = a.text(await a.call('art_list'));
    assert.match(r1, /project: config now names gamma; still bound to alpha; art_project use gamma to switch/);
    assert.deepEqual(names(r1), ['a1']);
    assert.doesNotMatch(a.text(await a.call('art_list')), /config now names/);
    // use rebinds (and writes the start folder's config)
    assert.match(a.text(await a.call('art_project', { action: 'use', name: 'gamma' })), /^project: gamma$/m);
    assert.deepEqual(names(a.text(await a.call('art_list'))), []);
  } finally {
    stream?.close();
    await Promise.all([b?.close(), u?.close()]);
    await a.close();
  }
  // stores on disk (saved by the time the hosting session has exited)
  assert.ok(fs.existsSync(path.join(home, 'spaces', 'alpha', 'canvases', 'a1.json')));
  assert.ok(fs.existsSync(path.join(home, 'spaces', 'beta', 'canvases', 'b1.json')));
  assert.ok(fs.existsSync(path.join(home, 'canvases', 'u1.json')));
  assert.ok(!fs.existsSync(path.join(home, 'canvases', 'a1.json')) && !fs.existsSync(path.join(home, 'canvases', 'b1.json')));
});

test('bad config: every tool fails except art_project where / use; nothing reaches the flat home', async () => {
  const home = tmp('aa-a3-home-');
  const C = tmp('aa-a3-bad-');
  fs.writeFileSync(path.join(C, '.agent-art.json'), '{ not json');
  const port = 19000 + Math.floor(Math.random() * 2000);
  const s = mcp({ home, port, cwd: C });
  try {
    const r = await s.call('art_create_canvas', { name: 'x1', width: 8, height: 8 });
    assert.equal(r.isError, true);
    assert.match(s.text(r), /does not parse/);
    assert.equal((await s.call('art_list')).isError, true);
    assert.ok(!fs.existsSync(path.join(home, 'canvases', 'x1.json')));
    const w = s.text(await s.call('art_project', { action: 'where' }));
    assert.match(w, /^error: /m);
    assert.match(w, /^store: \(none\)$/m);
    assert.match(s.text(await s.call('art_project', { action: 'use', name: 'delta' })), /^project: delta$/m);
    assert.equal((await s.call('art_create_canvas', { name: 'x1', width: 8, height: 8 })).isError, undefined);
  } finally { await s.close(); }
  assert.ok(fs.existsSync(path.join(home, 'spaces', 'delta', 'canvases', 'x1.json')));
  assert.ok(!fs.existsSync(path.join(home, 'canvases', 'x1.json')));
});

test('an unbound session replies as a session on a plain home', async () => {
  const run = async (port) => {
    const home = tmp('aa-a3-plain-');
    const s = mcp({ home, port, cwd: tmp('aa-a3-cwd-') });
    try {
      const out = [];
      out.push(s.text(await s.call('art_create_canvas', { name: 'u1', width: 8, height: 8 })));
      out.push(s.text(await s.call('art_draw', { canvas: 'u1', commands: [{ op: 'rect', x: 1, y: 1, w: 1, h: 1, color: '#ff0000' }] })));
      out.push(s.text(await s.call('art_list')));
      return out.join('\n---\n').replaceAll(home, '<home>').replaceAll(home.replaceAll('\\', '\\\\'), '<home>').replaceAll(`localhost:${port}`, 'localhost:<port>').replace(/"updated":\d+/g, '"updated":0');
    } finally { await s.close(); }
  };
  const p = 19000 + Math.floor(Math.random() * 2000);
  assert.equal(await run(p), await run(p + 1));
});
