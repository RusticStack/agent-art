// The 3D dependency set: one manifest, `agent-art setup 3d [--check]`, and the loader the backends use.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { MANIFEST, MODEL_SETS, STEPS, setupDir, modelsDir, checkSetup, formatCheck, fetchModel, runSetup, load3d, installCommand, browserCommand, browsersDir } from '../src/setup3d.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-setup3d-'));

test('setup 3d manifest: the libraries, exact versions', () => {
  const v = Object.fromEntries(MANIFEST.libraries.map((l) => [l.name, l.version]));
  assert.deepEqual(Object.keys(v), ['replicad', 'replicad-opencascadejs', 'manifold-3d', 'meshoptimizer', 'three', 'playwright', 'sharp', '@huggingface/transformers']);
  for (const l of MANIFEST.libraries) {
    assert.match(l.version, /^\d+\.\d+\.\d+$/, `${l.name} exact version`);
    assert.ok(l.for && l.for.length > 10, `${l.name} says what it is for`);
  }
  assert.equal(v.replicad, '1.2.1');
  assert.equal(v['manifold-3d'], '3.5.5');
  assert.equal(v['@huggingface/transformers'], '4.3.2');
  assert.equal(v.three, pkg.devDependencies.three, 'three = the development version');
  assert.equal(v.playwright, pkg.devDependencies['@playwright/test'].replace(/^\^/, ''), 'playwright matches @playwright/test');
});

test('setup 3d manifest: in devDependencies with the same exact versions (not the model runtime); dependencies stay empty', () => {
  assert.equal(pkg.dependencies, undefined, 'no runtime dependencies: the 2D install does not grow');
  for (const l of MANIFEST.libraries) {
    if (l.name === '@huggingface/transformers') { assert.equal(pkg.devDependencies[l.name], undefined, 'manifest only'); continue; }
    assert.equal(pkg.devDependencies[l.name], l.version, l.name);
  }
});

test('setup 3d: steps list, folder under the home, npm install --prefix', () => {
  assert.deepEqual(STEPS.map((s) => s.id), ['libraries', 'browser', 'models']);
  const home = tmp();
  assert.equal(setupDir(home), path.join(home, 'setup3d'));
  const c = installCommand(home);
  assert.deepEqual(c.args.slice(0, 3), ['install', '--prefix', setupDir(home)]);
  assert.ok(c.args.includes('manifold-3d@3.5.5'));
  assert.ok(c.args.includes('--no-audit') && c.args.includes('--no-fund'));
});

test('setup 3d --check: every library missing in a fresh home, without installing', () => {
  const home = tmp();
  const r = checkSetup(home);
  assert.equal(r.libraries.length, MANIFEST.libraries.length);
  assert.ok(r.libraries.every((l) => !l.present && l.want));
  assert.equal(fs.existsSync(setupDir(home)), false, 'check installs nothing');
  const text = formatCheck(r);
  assert.match(text, /^3D set-up: 0 of 8 libraries present in /);
  assert.match(text, /\nmissing +manifold-3d +3\.5\.5/);
  assert.match(text, /run `agent-art setup 3d`/);
  const cli = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'agent-art.js'), 'setup', '3d', '--check'], { env: { ...process.env, AGENT_ART_HOME: home }, encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stderr);
  assert.match(cli.stdout, /0 of 8 libraries present/);
  const bad = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'agent-art.js'), 'setup', 'nope'], { env: { ...process.env, AGENT_ART_HOME: home }, encoding: 'utf8' });
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /usage: agent-art setup 3d \[picture\] \[--check\]/);
  assert.match(text, /\nmissing +model birefnet .*`agent-art setup 3d picture`/);
});

test('setup 3d browser: the headless shell only, into <home>/setup3d/browsers, through the set-up folder playwright', () => {
  const home = tmp();
  const c = browserCommand(home);
  assert.equal(c.cmd, process.execPath);
  assert.equal(c.args[0], path.join(setupDir(home), 'node_modules', 'playwright', 'cli.js'));
  assert.deepEqual(c.args.slice(1), ['install', '--only-shell', 'chromium']);
  assert.deepEqual(c.env, { PLAYWRIGHT_BROWSERS_PATH: browsersDir(home) });
  const r = checkSetup(home);
  assert.equal(r.browser.present, false);
  assert.match(formatCheck(r), /\nmissing +browser chrome-headless-shell/);
  fs.mkdirSync(path.join(browsersDir(home), 'chromium_headless_shell-1255'), { recursive: true });
  fs.writeFileSync(path.join(browsersDir(home), 'chromium_headless_shell-1255', 'x'), 'abc');
  const r2 = checkSetup(home);
  assert.equal(r2.browser.present, true);
  assert.equal(r2.browser.bytes, 3);
});

test('setup 3d models: the picture set matches the backend, with sizes, hashes, licences and sources', async () => {
  const { MODELS } = await import('../src/core3d/backends/segment.ts');
  assert.deepEqual(MODEL_SETS, ['picture']);
  for (const spec of Object.values(MODELS)) {
    const m = MANIFEST.models.sets.find((s) => s.id === spec.id);
    assert.ok(m, `${spec.id} in the manifest`);
    assert.equal(m.set, 'picture');
    assert.equal(m.licence, spec.licence);
    assert.match(m.source, /^https:\/\/huggingface\.co\/.+\/resolve\/main\/$/);
    assert.deepEqual(m.files.map((f) => f.path), spec.files.map((f) => f.path));
    for (const f of m.files) {
      assert.match(f.sha256, /^[0-9a-f]{64}$/);
      assert.ok(f.bytes > 0);
      const b = spec.files.find((x) => x.path === f.path).bytes;
      if (b) assert.equal(f.bytes, b, f.path);
    }
  }
});

test('setup 3d models: fetched only when the set is named, checked by size and sha256 (fake fetch, nothing downloaded)', async () => {
  const home = tmp();
  const body = new TextEncoder().encode('model bytes');
  const sha = createHash('sha256').update(body).digest('hex');
  const m = { set: 'picture', name: 'fake', id: 'aa/fake-ONNX', licence: 'MIT', source: 'https://example.invalid/', files: [{ path: 'onnx/model.onnx', bytes: body.length, sha256: sha }] };
  const urls = [];
  const fake = async (u) => { urls.push(u); return new Response(body); };
  await fetchModel(home, m, () => {}, fake);
  assert.deepEqual(urls, ['https://example.invalid/onnx/model.onnx']);
  const out = path.join(modelsDir(home), 'aa', 'fake-ONNX', 'onnx', 'model.onnx');
  assert.equal(fs.readFileSync(out, 'utf8'), 'model bytes');
  await fetchModel(home, m, () => {}, fake);
  assert.equal(urls.length, 1, 'a file with the right hash is kept');
  const bad = { ...m, id: 'aa/bad', files: [{ ...m.files[0], sha256: '0'.repeat(64) }] };
  await assert.rejects(fetchModel(home, bad, () => {}, fake), /expected .* nothing kept\. Retry `agent-art setup 3d picture`/);
  assert.equal(fs.existsSync(path.join(modelsDir(home), 'aa', 'bad', 'onnx', 'model.onnx')), false);
  assert.equal(fs.existsSync(path.join(modelsDir(home), 'aa', 'bad', 'onnx', 'model.onnx.part')), false);
  // the model step does nothing unless a set is named, and an unknown set is refused before any step
  const step = STEPS.find((s) => s.id === 'models');
  const home2 = tmp();
  await step.install(home2, () => {}, []);
  assert.equal(fs.existsSync(modelsDir(home2)), false);
  await assert.rejects(runSetup(home2, () => {}, { sets: ['nope'] }), /unknown model set "nope"; the sets are picture/);
  assert.equal(fs.existsSync(setupDir(home2)), false);
  const rows = checkSetup(home2).models;
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => !r.present && r.set === 'picture'));
});

test('load3d: the normal import first, then the set-up folder, else an error naming the library and the command', async () => {
  const home = tmp();
  // a normal import works (a library in this repository's devDependencies)
  const three = await load3d('three', { home });
  assert.equal(typeof three.Vector3, 'function');
  // a package only in the set-up folder
  const dir = path.join(setupDir(home), 'node_modules', 'aa-fake-lib');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'aa-fake-lib', version: '1.0.0', type: 'module', exports: { '.': { import: './main.js' } } }));
  fs.writeFileSync(path.join(dir, 'main.js'), 'export const where = "setup";\n');
  assert.equal((await load3d('aa-fake-lib', { home })).where, 'setup');
  await assert.rejects(load3d('aa-missing-lib', { home }), /3D library aa-missing-lib is not installed\. Run `agent-art setup 3d`/);
});

test('THIRD-PARTY.md: one row per manifest library with its version; the OpenCascade notice', () => {
  const md = fs.readFileSync(path.join(ROOT, 'THIRD-PARTY.md'), 'utf8');
  for (const l of MANIFEST.libraries) assert.match(md, new RegExp(`^\\| ${l.name.replace(/[/.]/g, '\\$&')} \\| ${l.version.replace(/\./g, '\\.')} \\| `, 'm'), l.name);
  assert.match(md, /LGPL-2\.1-only/);
  assert.match(md, /unmodified, separate npm package/);
  assert.ok(pkg.files.includes('THIRD-PARTY.md'), 'shipped with the package');
});
