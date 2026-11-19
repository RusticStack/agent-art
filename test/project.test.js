// Project per folder (A1): start folder chain, walk-up, nearest wins, bad JSON / slug, missing
// file, a worktree inside a repository, the store path, the change note and the Engine seam.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startFolder, findConfig, readConfig, storePath, resolveBinding, changeNote, validSlug, CONFIG_NAME } from '../src/project.js';
import { Engine } from '../src/engine.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-project-'));
const put = (dir, obj) => { fs.mkdirSync(dir, { recursive: true }); const f = path.join(dir, CONFIG_NAME); fs.writeFileSync(f, typeof obj === 'string' ? obj : JSON.stringify(obj)); return f; };

test('start folder chain: --project, env, --dir, CLAUDE_PROJECT_DIR, cwd', () => {
  const cwd = tmp();
  assert.deepEqual(startFolder({ project: 'a', dir: 'x', env: { AGENT_ART_PROJECT: 'b' }, cwd }), { dir: cwd, rule: '--project', project: 'a' });
  assert.deepEqual(startFolder({ env: { AGENT_ART_PROJECT: 'b', CLAUDE_PROJECT_DIR: '/q' }, dir: 'x', cwd }), { dir: cwd, rule: 'AGENT_ART_PROJECT', project: 'b' });
  assert.deepEqual(startFolder({ dir: 'x', env: { CLAUDE_PROJECT_DIR: '/q' }, cwd }), { dir: path.join(cwd, 'x'), rule: '--dir' });
  assert.equal(startFolder({ env: { CLAUDE_PROJECT_DIR: cwd }, cwd: os.tmpdir() }).rule, 'CLAUDE_PROJECT_DIR');
  assert.deepEqual(startFolder({ env: { CLAUDE_PROJECT_DIR: '/q' }, cwd, client: 'cli' }), { dir: cwd, rule: 'cwd' });
  assert.deepEqual(startFolder({ env: {}, cwd }), { dir: cwd, rule: 'cwd' });
});

test('slug rule', () => {
  for (const s of ['a', '0', 'my-game', 'a.b_c-1', 'a'.repeat(64)]) assert.ok(validSlug(s), s);
  for (const s of ['', 'A', '-a', '.a', '_a', 'a b', 'a/b', 'a'.repeat(65), 'é', null, 3]) assert.ok(!validSlug(s), String(s));
});

test('walk-up: missing file, nearest wins, worktree inside a repository', () => {
  const root = tmp();
  const deep = path.join(root, 'repo', 'src', 'x');
  fs.mkdirSync(deep, { recursive: true });
  assert.equal(findConfig(deep, { exists: (f) => f.startsWith(root) && fs.existsSync(f) }), null);
  const repo = put(path.join(root, 'repo'), { version: 1, project: 'game' });
  assert.equal(findConfig(deep), repo);
  const inner = put(path.join(root, 'repo', 'src'), { version: 1, project: 'inner' });
  assert.equal(findConfig(deep), inner);
  // a git worktree folder inside the repository carries its own committed copy: same project
  const wt = path.join(root, 'repo', '.claude', 'worktrees', 'agent-1');
  const wtFile = put(wt, { version: 1, project: 'game' });
  assert.equal(findConfig(path.join(wt, 'src')), wtFile);
  assert.equal(resolveBinding({ home: root, env: {}, cwd: path.join(wt, 'src') }).project, 'game');
  // a worktree without its own copy finds the repository's
  const wt2 = path.join(root, 'repo', '.claude', 'worktrees', 'agent-2');
  fs.mkdirSync(wt2, { recursive: true });
  assert.equal(findConfig(wt2), repo);
});

test('bad JSON, bad version, bad slug: errors, never the flat home', () => {
  const root = tmp();
  for (const [body, re] of [['{nope', /does not parse/], ['[]', /JSON object/], [{ version: 2, project: 'a' }, /version must be 1/], [{ version: 1, project: 'Bad Name' }, /not a valid name/], [{ version: 1 }, /not a valid name/]]) {
    const d = fs.mkdtempSync(path.join(root, 'c-'));
    const f = put(d, body);
    assert.throws(() => readConfig(f), re);
    const b = resolveBinding({ home: root, env: {}, cwd: d });
    assert.match(b.error, re);
    assert.equal(b.store, null);
    assert.equal(b.project, null);
    assert.equal(b.config, f);
  }
  assert.match(resolveBinding({ home: root, project: '../x', env: {}, cwd: root }).error, /not a valid name/);
});

test('store path and binding', () => {
  const home = tmp(), dir = tmp();
  assert.equal(storePath(home, null), path.resolve(home));
  assert.equal(storePath(home, '(home)'), path.resolve(home));
  assert.equal(storePath(home, 'game'), path.join(home, 'spaces', 'game'));
  assert.throws(() => storePath(home, '..'));
  const none = resolveBinding({ home, env: {}, cwd: dir });
  if (none.config == null) { assert.equal(none.project, null); assert.equal(none.store, path.resolve(home)); assert.equal(none.rule, 'cwd'); }
  const named = resolveBinding({ home, env: { AGENT_ART_PROJECT: 'game' }, cwd: dir });
  assert.deepEqual([named.project, named.store, named.config, named.rule], ['game', path.join(home, 'spaces', 'game'), null, 'AGENT_ART_PROJECT']);
  put(dir, { version: 1, project: 'mine' });
  const b = resolveBinding({ home, env: {}, cwd: dir });
  assert.deepEqual([b.project, b.store, b.rule], ['mine', path.join(home, 'spaces', 'mine'), `cwd + ${CONFIG_NAME}`]);
});

test('change note: once per change, never rebinds', () => {
  const home = tmp(), dir = tmp();
  const f = put(dir, { version: 1, project: 'one' });
  const b = resolveBinding({ home, env: {}, cwd: dir });
  assert.equal(changeNote(b), null);
  fs.writeFileSync(f, JSON.stringify({ version: 1, project: 'two', x: 1 }));
  assert.equal(changeNote(b), 'project: config now names two; still bound to one; art_project use two to switch');
  assert.equal(changeNote(b), null);
  assert.equal(b.project, 'one');
  fs.writeFileSync(f, JSON.stringify({ version: 1, project: 'one' }));
  assert.equal(changeNote(b), null);
  fs.rmSync(f);
  assert.match(changeNote(b), /is gone; still bound to one/);
  assert.equal(changeNote({ config: null }), null);
});

test('Engine seam: sharedHome defaults to home; vanilla and library read the shared home', () => {
  const top = tmp();
  const flat = new Engine({ home: top, cwd: top });
  assert.equal(flat.sharedHome, flat.home);
  assert.equal(flat.vanillaDir, path.join(path.resolve(top), 'vanilla'));
  const store = storePath(top, 'game');
  const e = new Engine({ home: store, sharedHome: top, cwd: top });
  assert.equal(e.home, store);
  assert.equal(e.canvasDir, path.join(store, 'canvases'));
  assert.equal(e.vanillaDir, path.join(path.resolve(top), 'vanilla'));
  flat.flush?.(); e.flush?.();
});
