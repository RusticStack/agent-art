// The 3D dependency set: one manifest, `agent-art setup 3d [--check]`, and the loader the backends use.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { MANIFEST, STEPS, setupDir, checkSetup, formatCheck, load3d, installCommand } from '../src/setup3d.js';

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
  assert.deepEqual(STEPS.map((s) => s.id), ['libraries']);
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
  assert.match(bad.stderr, /usage: agent-art setup 3d \[--check\]/);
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
