// The default tool profile lists exactly what the release lists (1.0.1, plus the beta-2 3D tools): names, order and the full JSON.
// Recorded before tool profiles existed. Change it only when the owner releases a change to the default.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

export const RELEASED_NAMES = [
  'art_create_canvas', 'art_list', 'art_info', 'art_draw', 'art_view', 'art_critique', 'art_help', 'art_sheet',
  'art_project', 'art_read', 'art_palette', 'art_layer', 'art_canvas', 'art_animation', 'art_rig', 'art_anim',
  'art_model', 'art_audio', 'art_planet', 'art_fp', 'art_fx', 'art_graph', 'art_review', 'art_cleanup',
  'art_undo', 'art_import', 'art_export', 'art_minecraft', 'art_open_ui',
  'art_solid', 'art_surface', 'art_look', // beta 2: the 3D tools join the default (owner)
];
// OPT18 A5: art_list gains scope:"all", art_project gains where / use (adopt, plan_id, confirm) / import (from, names)
// OPT18 A6: art_help topic enum gains projects (44379 -> 44390)
// beta 2: art_solid, art_surface, art_look join the default (owner; 44390 -> 48756); art_help skill/topic enums gain polish-3d and solid/surface/look (48756 -> 48793)
// beta 2 mine proof: art_solid gains chord_mm (mesh tolerance: a building-size low-poly asset was 147000 triangles at the fixed 0.2 mm; 48793 -> 48925)
export const RELEASED_SHA256 = 'f509327403def9ef2e5647931d58a6b758518a446a8a428fdf8fa4fb5975f00d';
export const RELEASED_CHARS = 48925;

/** tools/list of a real `agent-art mcp` process, with extra env and args. */
export async function listTools(env = {}, args = []) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aa-list-'));
  const p = spawn(process.execPath, [path.join(ROOT, 'bin', 'agent-art.js'), 'mcp', ...args], { env: { ...process.env, AGENT_ART_PROFILE: '', AGENT_ART_HOME: home, AGENT_ART_PORT: '1', ...env } });
  let buf = '', err = '';
  const replies = new Map();
  p.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); replies.set(m.id, m); }
  });
  p.stderr.on('data', (d) => { err += d; });
  p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) + '\n');
  p.stdin.end();
  const code = await new Promise((r) => p.on('close', r));
  return { tools: replies.get(1)?.result?.tools, code, err };
}

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

test('default tools/list is the released 1.0.1 list: names, order, hash', async () => {
  const { tools } = await listTools();
  assert.deepEqual(tools.map((t) => t.name), RELEASED_NAMES);
  const json = JSON.stringify(tools);
  assert.equal(json.length, RELEASED_CHARS);
  assert.equal(sha(json), RELEASED_SHA256);
});
