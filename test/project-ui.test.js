// Project per folder in the web UI (OPT18 A4), server side: art_open_ui opens a bound session's
// project page, /api/projects lists the stores on disk without opening one, and reply links of a
// project's Engine point at that project's page. Unbound links are unchanged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { EngineHub, startServer } from '../src/server.js';
import { openUiUrl } from '../src/mcp.js';

const freePort = () => new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));

test('project ui: art_open_ui URL, bound and unbound', () => {
  assert.equal(openUiUrl('http://localhost:7420', null), 'http://localhost:7420');
  assert.equal(openUiUrl('http://localhost:7420', null, 'a b'), 'http://localhost:7420/#a%20b');
  assert.equal(openUiUrl('http://localhost:7420', 'game-a'), 'http://localhost:7420/?project=game-a');
  assert.equal(openUiUrl('http://localhost:7420', 'game-a', 'hero'), 'http://localhost:7420/?project=game-a#hero');
});

test('project ui: /api/projects lists stores (opens none); project reply links carry ?project=', async () => {
  const home = tmp('aa-a4-');
  fs.mkdirSync(path.join(home, 'spaces', 'b-store', 'canvases'), { recursive: true });
  fs.mkdirSync(path.join(home, 'spaces', 'Bad Name'), { recursive: true });
  const engine = new Engine({ home });
  const hub = new EngineHub(engine);
  const port = await freePort();
  const server = await startServer(engine, { port, hub });
  const base = `http://127.0.0.1:${port}`;
  const op = async (body, project) => (await fetch(`${base}/api/op${project ? `?project=${project}` : ''}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
  try {
    let pj = await (await fetch(`${base}/api/projects`)).json();
    assert.deepEqual(pj, { stores: ['b-store'], live: [] });
    const flat = await op({ op: 'create', args: { name: 'f', width: 4, height: 4 } });
    assert.equal(flat.result.ui, `http://localhost:${port}/#f`);
    const bound = await op({ op: 'create', args: { name: 'p', width: 4, height: 4 }, project: 'a-store' });
    assert.equal(bound.result.ui, `http://localhost:${port}/?project=a-store#p`);
    const list = await op({ op: 'list', args: {}, project: 'a-store' });
    assert.equal(list.result.ui, `http://localhost:${port}/?project=a-store`);
    assert.equal((await op({ op: 'list', args: {} })).result.ui, `http://localhost:${port}`);
    pj = await (await fetch(`${base}/api/projects`)).json();
    // b-store is listed but was never opened: only a-store has a live Engine
    assert.deepEqual(pj, { stores: ['a-store', 'b-store'], live: ['a-store'] });
    const h = await (await fetch(`${base}/api/health`)).json();
    assert.deepEqual(h.projects, ['a-store']);
  } finally {
    await new Promise((r) => server.close(r));
    hub.flush();
  }
});
