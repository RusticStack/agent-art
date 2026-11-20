// The projects help topic: served by art_help and the CLI help, names every part of the folder store
// (binding chain, config file, where / use / import, adopt, scope:"all", CLI flags, web UI picker), stays short.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { TOPICS, helpText } from '../src/docs.js';
import { TOOLS } from '../src/mcp.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

test('art_help topic projects covers the folder store', () => {
  const t = TOPICS.projects;
  assert.ok(t, 'topic exists');
  assert.equal(helpText({ topic: 'projects' }), t);
  for (const s of ['.agent-art.json', '"version":1', '--project', 'AGENT_ART_PROJECT', '--dir', 'CLAUDE_PROJECT_DIR', 'spaces/<name>',
    'action:"where"', 'action:"use"', '(home)', 'action:"import"', 'adopt:true', 'plan_id', 'confirm:true', 'scope:"all"',
    'art_cleanup restore', 'agent-art project where', '--adopt [--apply PLAN]', '/?project=<name>', 'art_open_ui', 'config now names']) {
    assert.ok(t.includes(s), `projects topic mentions ${s}`);
  }
  assert.ok(t.length < 3200, `projects topic ${t.length} chars`);
  assert.ok(TOOLS.find((x) => x.name === 'art_help').inputSchema.properties.topic.enum.includes('projects'));
});

test('the projects topic matches what the CLI and schema accept', () => {
  const proj = TOOLS.find((x) => x.name === 'art_project').inputSchema.properties;
  for (const a of ['where', 'use', 'import']) assert.ok(proj.action.enum.includes(a), a);
  for (const k of ['from', 'names', 'adopt', 'plan_id', 'confirm']) assert.ok(proj[k], k);
  assert.deepEqual(TOOLS.find((x) => x.name === 'art_list').inputSchema.properties.scope.enum, ['all']);
  const r = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'agent-art.js'), 'help', 'projects'], { encoding: 'utf8', env: { ...process.env, AGENT_ART_HOME: path.join(ROOT, 'no-such-home-a6'), AGENT_ART_PORT: '1' }, timeout: 60_000 });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes('PROJECT FOLDERS'), 'agent-art help projects prints the topic');
  assert.ok(!fs.existsSync(path.join(ROOT, 'no-such-home-a6')), 'help writes no home');
});
