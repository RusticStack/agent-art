// Tool profiles: which tools a server lists, one registry for list, call and the CLI bridge, a size limit per profile.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PROFILES, HOME_PROFILES, PROFILE_LIMITS, resolveProfile, toolsFor, findTool, listFor, allTools } from '../src/profiles.js';
import { TOOLS, runTool } from '../src/mcp.js';
import { TOOLS3D } from '../src/tools3d/index.ts';
import { listTools, RELEASED_NAMES } from './toollist-snapshot.test.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const names = (p) => toolsFor(p).map((t) => t.name);

test('profiles: the names, and an unknown name lists the valid ones', () => {
  assert.deepEqual(PROFILES, ['default', '2d', 'audio', 'legacy3d', '3d', 'all']);
  assert.throws(() => resolveProfile('nope'), /Unknown tool profile "nope"\. Profiles: default, 2d, audio, legacy3d, 3d, all/);
  assert.deepEqual(resolveProfile(undefined), ['default']);
  assert.deepEqual(resolveProfile(''), ['default']);
  assert.deepEqual(resolveProfile('2d,3d'), ['2d', '3d']);
});

test('profiles: every released tool is in exactly one of 2d, audio, legacy3d; together they are the default', () => {
  for (const t of TOOLS) assert.ok(['2d', 'audio', 'legacy3d'].includes(t.profile), `${t.name}: ${t.profile}`);
  const unreleased = TOOLS.filter((t) => t.inDefault === false).map((t) => t.name);
  assert.deepEqual(unreleased, ['art_hud'], 'tools in a released home that the default list leaves out');
  assert.ok(names('2d').includes('art_hud') && names('all').includes('art_hud') && !names('default').includes('art_hud'));
  const parts = [...names('2d'), ...names('audio'), ...names('legacy3d'), ...names('3d')].filter((n) => !unreleased.includes(n));
  assert.equal(new Set(parts).size, parts.length, 'no tool in two profiles');
  assert.deepEqual([...parts].sort(), [...RELEASED_NAMES].sort());
  assert.deepEqual(names('default'), RELEASED_NAMES, 'default = the released list in its order');
  assert.deepEqual(names('audio'), ['art_audio']);
  assert.deepEqual(names('legacy3d'), ['art_model', 'art_planet', 'art_fp']);
});

test('profiles: new 3D tools register in one place and only in the 3d profile', () => {
  assert.ok(Array.isArray(TOOLS3D));
  for (const t of TOOLS3D) assert.equal(t.profile, '3d', t.name);
  assert.deepEqual(names('3d'), TOOLS3D.map((t) => t.name));
  assert.deepEqual(names('all'), allTools().map((t) => t.name));
  assert.equal(allTools().length, TOOLS.length + TOOLS3D.length);
  assert.deepEqual(HOME_PROFILES, ['2d', 'audio', 'legacy3d', '3d']);
});

test('profiles: a tool outside the active profile is not found, and the error names its profile', () => {
  assert.equal(findTool('art_audio', '2d,audio').name, 'art_audio');
  assert.throws(() => findTool('art_audio', '2d'), /art_audio is in tool profile "audio", not in "2d"\. Start the server with --profile audio \(or AGENT_ART_PROFILE=audio\)/);
  assert.throws(() => findTool('art_nope', 'default'), /Unknown tool art_nope \(tools: art_create_canvas, /);
});

test('profiles: size of each profile list is under its own limit', () => {
  for (const p of PROFILES) {
    const size = JSON.stringify(listFor(p)).length;
    assert.ok(typeof PROFILE_LIMITS[p] === 'number', `${p} has a limit`);
    assert.ok(size < PROFILE_LIMITS[p], `${p}: tool list ${size} chars, limit ${PROFILE_LIMITS[p]}`);
  }
  assert.equal(PROFILE_LIMITS.default, 49000, 'beta 2 (44500 before the 3D tools joined the default)');
  assert.deepEqual(names('3d'), ['art_solid', 'art_surface', 'art_look'], 'beta 2: the three 3D tools');
  assert.equal(PROFILE_LIMITS['3d'], 4500, '4367 measured at beta 2');
});

test('profiles: the CLI bridge goes through the same lookup', async () => {
  const call = async () => { throw new Error('not reached'); };
  await assert.rejects(runTool('art_audio', {}, call, undefined, '2d'), /art_audio is in tool profile "audio"/);
  const help = await runTool('art_help', { op: 'cells' }, async () => ({ text: 'x' }), undefined, '2d');
  assert.ok(Array.isArray(help));
});

test('profiles: mcp --profile and AGENT_ART_PROFILE pick the list; a call outside it names the profile', async () => {
  assert.deepEqual((await listTools({ AGENT_ART_PROFILE: 'audio' })).tools.map((t) => t.name), ['art_audio']);
  assert.deepEqual((await listTools({}, ['--profile', 'legacy3d'])).tools.map((t) => t.name), ['art_model', 'art_planet', 'art_fp']);
  assert.deepEqual((await listTools({ AGENT_ART_PROFILE: '3d' })).tools.map((t) => t.name), TOOLS3D.map((t) => t.name));
  const bad = await listTools({ AGENT_ART_PROFILE: 'nope' });
  assert.notEqual(bad.code, 0);
  assert.match(bad.err, /Unknown tool profile "nope"\. Profiles: default, 2d/);

  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aa-prof-'));
  const p = spawn(process.execPath, [path.join(ROOT, 'bin', 'agent-art.js'), 'mcp', '--profile', '2d'], { env: { ...process.env, AGENT_ART_HOME: home, AGENT_ART_PORT: '1' } });
  let buf = '';
  const replies = new Map();
  p.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); replies.set(m.id, m); } });
  p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'art_audio', arguments: { action: 'list' } } }) + '\n');
  p.stdin.end();
  await new Promise((r) => p.on('close', r));
  const r = replies.get(1).result;
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /art_audio is in tool profile "audio"/);
});

test('profiles: agent-art tools prints the active profile only', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aa-prof-'));
  const r = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'agent-art.js'), 'tools', '--profile', 'audio'], { env: { ...process.env, AGENT_ART_HOME: home }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /\nart_audio: /);
  assert.doesNotMatch(r.stdout, /\nart_draw: /);
});
