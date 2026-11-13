import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { folderStore, checkKey, STORE_METHODS } from '../../src/base/store.js';

function withStore(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aa-store-'));
  try { return fn(folderStore(dir), dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('store: the interface has exactly the stated methods', () => withStore((s) => {
  assert.deepEqual(STORE_METHODS, ['readBytes', 'writeBytes', 'readJSON', 'writeJSON', 'has', 'list', 'remove']);
  assert.deepEqual(Object.keys(s).sort(), [...STORE_METHODS].sort());
}));

test('store: bytes and JSON round trip by key', () => withStore((s) => {
  s.writeBytes('canvases/hero.png', new Uint8Array([1, 2, 3]));
  assert.deepEqual([...s.readBytes('canvases/hero.png')], [1, 2, 3]);
  assert.ok(s.readBytes('canvases/hero.png') instanceof Uint8Array);
  s.writeJSON('canvases/hero.json', { w: 4, layers: ['base'] });
  assert.deepEqual(s.readJSON('canvases/hero.json'), { w: 4, layers: ['base'] });
  s.writeJSON('canvases/hero.json', { w: 5 });
  assert.deepEqual(s.readJSON('canvases/hero.json'), { w: 5 });
}));

test('store: missing keys read as null, has and remove', () => withStore((s) => {
  assert.equal(s.readBytes('nope.bin'), null);
  assert.equal(s.readJSON('nope.json'), null);
  assert.equal(s.has('nope.json'), false);
  s.writeJSON('a.json', 1);
  assert.equal(s.has('a.json'), true);
  assert.equal(s.remove('a.json'), true);
  assert.equal(s.remove('a.json'), false);
  assert.equal(s.has('a.json'), false);
}));

test('store: list returns keys (never paths), sorted, filtered by prefix', () => withStore((s, dir) => {
  s.writeJSON('p/b.json', 1); s.writeJSON('p/a.json', 2); s.writeBytes('p/sub/c.png', new Uint8Array([0])); s.writeJSON('q.json', 3);
  assert.deepEqual(s.list(), ['p/a.json', 'p/b.json', 'p/sub/c.png', 'q.json']);
  assert.deepEqual(s.list('p/'), ['p/a.json', 'p/b.json', 'p/sub/c.png']);
  assert.deepEqual(s.list('none/'), []);
  for (const k of s.list()) assert.ok(!k.includes(dir) && !k.includes('\\'), k);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'p')).filter((f) => f.endsWith('.tmp')), [], 'no temp files left');
}));

test('store: keys that could leave the folder or name a local path are refused', () => withStore((s) => {
  for (const bad of ['', '/abs.json', 'C:/x.json', 'a/../b.json', '..', 'a\\b.json', 'a//b.json', 'a/', ' sp.json', 'a/./b']) {
    assert.throws(() => s.writeJSON(bad, 1), /store key/, JSON.stringify(bad));
  }
  assert.equal(checkKey('a/b-c_1.v2.json'), 'a/b-c_1.v2.json');
}));

test('store: a bad JSON document names its key', () => withStore((s) => {
  s.writeBytes('bad.json', new TextEncoder().encode('{oops'));
  assert.throws(() => s.readJSON('bad.json'), /bad\.json/);
}));
