// MCP protocol versions over stdio: one transcript per supported version, the version answer for
// unknown versions, server/discover, and client responses that bypass the request queue.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { INSTRUCTIONS, LEGACY_VERSIONS, MODERN_VERSIONS, SUPPORTED_VERSIONS, PendingRequests, legacyVersion } from '../src/mcp.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const META = (v = '2026-07-28', caps = {}) => ({ 'io.modelcontextprotocol/protocolVersion': v, 'io.modelcontextprotocol/clientInfo': { name: 't', version: '1' }, ...(caps ? { 'io.modelcontextprotocol/clientCapabilities': caps } : {}) });

// today's initialize reply, built in today's key order: legacy clients must get exactly these bytes
const initLine = (id, v) => JSON.stringify({ jsonrpc: '2.0', id, result: { protocolVersion: v, capabilities: { tools: { listChanged: false }, prompts: { listChanged: false } }, serverInfo: { name: 'agent-art', version: VERSION }, instructions: INSTRUCTIONS } });

function server() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aa-mcp-proto-'));
  const port = 17000 + Math.floor(Math.random() * 2000);
  const p = spawn(process.execPath, [path.join(ROOT, 'bin', 'agent-art.js'), 'mcp', '--port', String(port), '--home', home], { stdio: ['pipe', 'pipe', 'pipe'] });
  const raw = [];
  let buf = '';
  p.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) { raw.push(buf.slice(0, i)); buf = buf.slice(i + 1); }
  });
  const waitFor = async (id) => {
    for (let k = 0; k < 300; k++) {
      const line = raw.find((l) => JSON.parse(l).id === id);
      if (line) return line;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`timeout waiting for ${id}`);
  };
  const send = (m) => p.stdin.write(JSON.stringify(m) + '\n');
  return { p, raw, send, waitFor, close: () => p.kill() };
}

test('legacy handshake: every supported version gets today\'s bytes, unknown versions get our newest', async () => {
  const s = server();
  try {
    let id = 0;
    for (const v of LEGACY_VERSIONS) {
      s.send({ jsonrpc: '2.0', id: ++id, method: 'initialize', params: { protocolVersion: v, capabilities: {}, clientInfo: { name: 't', version: '1' } } });
      assert.equal(await s.waitFor(id), initLine(id, v), v);
    }
    s.send({ jsonrpc: '2.0', id: ++id, method: 'initialize', params: {} });
    assert.equal(await s.waitFor(id), initLine(id, '2025-06-18'), 'no version: the old default');
    for (const v of ['1900-01-01', '2026-07-28', 'nonsense']) {
      s.send({ jsonrpc: '2.0', id: ++id, method: 'initialize', params: { protocolVersion: v } });
      assert.equal(await s.waitFor(id), initLine(id, LEGACY_VERSIONS[0]), `${v}: never echoed`);
    }
    // the rest of a legacy session is unchanged: no resultType, no _meta
    s.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    s.send({ jsonrpc: '2.0', id: ++id, method: 'ping' });
    assert.equal(await s.waitFor(id), JSON.stringify({ jsonrpc: '2.0', id, result: {} }));
    s.send({ jsonrpc: '2.0', id: ++id, method: 'tools/list' });
    const tl = JSON.parse(await s.waitFor(id)).result;
    assert.deepEqual(Object.keys(tl), ['tools']);
    s.send({ jsonrpc: '2.0', id: ++id, method: 'no/such' });
    assert.equal(JSON.parse(await s.waitFor(id)).error.code, -32601);
  } finally { s.close(); }
});

test('modern 2026-07-28: server/discover, per-request _meta, version errors', async () => {
  const s = server();
  try {
    s.send({ jsonrpc: '2.0', id: 'd1', method: 'server/discover', params: { _meta: META() } });
    const d = JSON.parse(await s.waitFor('d1')).result;
    assert.equal(d.resultType, 'complete');
    assert.deepEqual(d.supportedVersions, SUPPORTED_VERSIONS);
    assert.ok(d.supportedVersions.includes(MODERN_VERSIONS[0]));
    assert.deepEqual(d.capabilities, { tools: {}, prompts: {} });
    assert.equal(d.instructions, INSTRUCTIONS);
    assert.deepEqual(d._meta['io.modelcontextprotocol/serverInfo'], { name: 'agent-art', version: VERSION });
    // the stdio probe of a dual-era client may come without _meta: still a DiscoverResult
    s.send({ jsonrpc: '2.0', id: 'd2', method: 'server/discover' });
    assert.deepEqual(JSON.parse(await s.waitFor('d2')).result.supportedVersions, SUPPORTED_VERSIONS);
    // no handshake: tools/list and a tool call carry their own _meta
    s.send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: { _meta: META() } });
    const tl = JSON.parse(await s.waitFor(2)).result;
    assert.equal(tl.resultType, 'complete');
    assert.ok(tl.tools.some((t) => t.name === 'art_draw'));
    s.send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'art_create_canvas', arguments: { name: 'm', width: 4 }, _meta: META() } });
    const r3 = JSON.parse(await s.waitFor(3)).result;
    assert.equal(r3.resultType, 'complete');
    assert.ok(!r3.isError);
    // an unsupported version is refused with the list, never served
    s.send({ jsonrpc: '2.0', id: 4, method: 'tools/list', params: { _meta: META('1900-01-01') } });
    assert.deepEqual(JSON.parse(await s.waitFor(4)).error, { code: -32022, message: 'Unsupported protocol version', data: { supported: SUPPORTED_VERSIONS, requested: '1900-01-01' } });
    // a required field missing is malformed
    s.send({ jsonrpc: '2.0', id: 5, method: 'tools/list', params: { _meta: META('2026-07-28', null) } });
    assert.equal(JSON.parse(await s.waitFor(5)).error.code, -32602);
  } finally { s.close(); }
});

test('a client response line bypasses the queue: no deadlock, no error reply', async () => {
  const s = server();
  try {
    s.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
    await s.waitFor(1);
    // a tool call that has to wait for the workspace load, then a stray response, then a request
    s.send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'art_create_canvas', arguments: { name: 'q', width: 4 } } });
    s.send({ jsonrpc: '2.0', id: 'stray-1', result: { roots: [] } });
    s.send({ jsonrpc: '2.0', id: 'stray-2', error: { code: -1, message: 'x' } });
    s.send({ jsonrpc: '2.0', id: 3, method: 'ping' });
    assert.ok(!JSON.parse(await s.waitFor(2)).result.isError);
    await s.waitFor(3);
    assert.ok(!s.raw.some((l) => String(JSON.parse(l).id).startsWith('stray')), 'responses are never answered');
  } finally { s.close(); }
});

test('PendingRequests: a server request resolves from the answer, outside any queue', async () => {
  const out = [];
  const pr = new PendingRequests((m) => out.push(m));
  const p = pr.request('roots/list');
  assert.deepEqual(out[0], { jsonrpc: '2.0', id: 's1', method: 'roots/list' });
  assert.equal(pr.settle({ jsonrpc: '2.0', id: 'other', result: {} }), false);
  assert.equal(pr.settle({ jsonrpc: '2.0', id: 's1', result: { roots: [] } }), true);
  assert.deepEqual(await p, { roots: [] });
  const e = pr.request('x', {}, { timeoutMs: 1000 });
  pr.settle({ jsonrpc: '2.0', id: 's2', error: { code: -32601, message: 'nope' } });
  await assert.rejects(e, { message: 'nope', code: -32601 });
  await assert.rejects(pr.request('y', undefined, { timeoutMs: 10 }), /no answer/);
});

test('legacyVersion picks a supported version', () => {
  assert.equal(legacyVersion(undefined), '2025-06-18');
  for (const v of LEGACY_VERSIONS) assert.equal(legacyVersion(v), v);
  assert.equal(legacyVersion('2099-01-01'), LEGACY_VERSIONS[0]);
});
