// Lazy workspace (canvases and models read on first use, pixels decoded on first read, clean
// canvases evicted under a memory budget) against the eager path (AGENT_ART_EAGER=1): the same
// tool calls on the same 50-canvas home give the same replies and the same home folder, byte
// for byte. Also: a canvas file edited behind the index is never served from the index.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { Engine } from '../src/engine.js';
import { runTool } from '../src/mcp.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-lazy-'));
const NOW = 1_800_000_000_000;
// trash ids are the time plus 2 random bytes: the random part is not compared
const RID = new RegExp(`${NOW.toString(36)}[0-9a-f]{4}`, 'g');
const unrid = (t) => t.replace(RID, '<ID>');
/** The run's own home folder, in its plain and JSON-escaped forms, replaced. */
const unhome = (t, home) => [home.split('\\').join('\\\\'), home].reduce((s, h) => s.split(h).join('<HOME>'), t);

/** Runs fn with Date.now fixed and AGENT_ART_EAGER / AGENT_ART_MEMORY_MB set as given. */
async function withEnv({ eager, memoryMb }, fn) {
  const saved = { now: Date.now, eager: process.env.AGENT_ART_EAGER, mem: process.env.AGENT_ART_MEMORY_MB };
  Date.now = () => NOW;
  if (eager) process.env.AGENT_ART_EAGER = '1'; else delete process.env.AGENT_ART_EAGER;
  if (memoryMb) process.env.AGENT_ART_MEMORY_MB = String(memoryMb); else delete process.env.AGENT_ART_MEMORY_MB;
  try { return await fn(); } finally {
    Date.now = saved.now;
    if (saved.eager === undefined) delete process.env.AGENT_ART_EAGER; else process.env.AGENT_ART_EAGER = saved.eager;
    if (saved.mem === undefined) delete process.env.AGENT_ART_MEMORY_MB; else process.env.AGENT_ART_MEMORY_MB = saved.mem;
  }
}

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hex = (r) => '#' + [0, 0, 0].map(() => Math.floor(r() * 256).toString(16).padStart(2, '0')).join('');

/** Tool call -> reply text (timings replaced), images as sha256. */
async function call(engine, tool, args) {
  let content;
  try { content = await runTool(tool, args, (op, a) => engine.run(op, a), { remote: false, uiUrl: () => '', engine }, 'all'); } catch (e) { return `THROW ${e.message}`; }
  return content.map((c) => (c.type === 'text' ? c.text : `${c.type}:${crypto.createHash('sha256').update(c.data || '').digest('hex')}`)).join('\n')
    .replace(/"(\w*_)?ms":\s*[\d.]+/g, '"$1ms":<T>').replace(RID, '<ID>');
}

/** The fixture: 50 canvases of mixed size, frames and layers, a project, two textured models. */
async function buildHome(home) {
  await withEnv({ eager: true }, async () => {
    const e = new Engine({ home });
    const r = rng(7);
    const sizes = [[8, 8], [16, 16], [32, 32], [48, 24], [64, 64]];
    await call(e, 'art_project', { action: 'create', name: 'proj', palette: { a: '#204060' } });
    for (let i = 0; i < 50; i++) {
      const [w, h] = sizes[i % sizes.length];
      const name = `c${String(i).padStart(2, '0')}`;
      await call(e, 'art_create_canvas', { name, width: w, height: h, frames: i % 7 === 0 ? 3 : 1, ...(i % 5 === 0 ? { project: 'proj' } : {}), ...(i % 9 === 0 ? { meta: { texture: `blocks/b${i}` } } : {}) });
      for (let l = 0; l < 1 + (i % 3); l++) {
        if (l) await call(e, 'art_layer', { canvas: name, action: 'add', name: `l${l}` });
        await call(e, 'art_draw', { canvas: name, commands: [
          { op: 'rect', x: 0, y: 0, w, h, color: hex(r), fill: true },
          { op: 'noise', x: 0, y: 0, w, h, colors: [hex(r), hex(r)], density: 0.5, seed: i * 10 + l },
        ] });
      }
    }
    await call(e, 'art_model', { action: 'create', name: 'boxes', parts: [
      { type: 'box', name: 'a', w: 10, h: 8, d: 10, texture: 'c01' },
      { type: 'box', name: 'b', parent: 'a', w: 4, h: 4, d: 4, at: [0, 8, 0], texture: 'c02' },
    ] });
    await call(e, 'art_model', { action: 'create', name: 'col', parts: [{ type: 'cylinder', r: 4, h: 16, segments: 8, texture: 'c03' }] });
    e.flush();
  });
}

/** One call of each tool action family over the home; replies in order. */
const SCRIPT = [
  ['art_list', {}],
  ['art_list', { project: 'proj' }],
  ['art_project', { action: 'list' }],
  ['art_project', { action: 'info', name: 'proj' }],
  ['art_info', { canvas: 'c10' }],
  ['art_info', { canvas: 'c11', full: true }],
  ['art_read', { canvas: 'c12', x: 0, y: 0, w: 8, h: 8 }],
  ['art_view', { canvas: 'c13', scale: 2 }],
  ['art_critique', { canvas: 'c14' }],
  ['art_palette', { canvas: 'c15', action: 'get' }],
  ['art_palette', { canvas: 'c16', action: 'set', colors: { z: '#ff00ff' } }],
  ['art_draw', { canvas: 'c17', commands: [{ op: 'line', x1: 0, y1: 0, x2: 7, y2: 7, color: '#ffffff' }] }],
  ['art_layer', { canvas: 'c18', action: 'add', name: 'top' }],
  ['art_layer', { canvas: 'c19', action: 'rename', layer: 0, name: 'renamed' }],
  ['art_canvas', { canvas: 'c20', action: 'meta', meta: { note: 'x' } }],
  ['art_canvas', { canvas: 'c21', action: 'duplicate', new_name: 'c21_copy' }],
  ['art_canvas', { canvas: 'c22', action: 'resize', width: 20, height: 20 }],
  ['art_canvas', { canvas: 'c23', action: 'delete' }],
  ['art_canvas', { canvas: 'c24', action: 'normal_map' }],
  ['art_animation', { canvas: 'c00', action: 'list' }],
  ['art_animation', { canvas: 'c07', action: 'tag', name: 'run', frames: [0, 1, 2] }],
  ['art_undo', { canvas: 'c17' }],
  ['art_sheet', { project: 'proj' }],
  ['art_sheet', { canvases: ['c30', 'c31', 'c32'] }],
  ['art_export', { canvas: 'c33', path: 'out/c33.png' }],
  ['art_model', { action: 'list' }],
  ['art_model', { action: 'render', name: 'boxes', canvas: 'r_boxes', camera: 'side', size: [64, 48] }],
  ['art_model', { action: 'preview', name: 'col' }],
  ['art_model', { action: 'export', name: 'boxes', path: 'out/boxes.glb' }],
  ['art_graph', { action: 'summary' }],
  ['art_graph', { action: 'query', node: 'canvas:c01' }],
  ['art_review', { action: 'list' }],
  ['art_cleanup', { action: 'plan', select: { names: ['c4*'] } }],
  ['art_rig', { action: 'create', name: 'hero', frame: [32, 32], template: 'blob' }],
  ['art_rig', { action: 'animate', name: 'hero', preset: 'idle' }],
  ['art_fx', { action: 'make', type: 'muzzle', seed: 3 }],
  ['art_hud', { action: 'set', name: 'h', elements: [{ id: 'hp', type: 'bar', anchor: 'bl', size: [64, 8], bind: 'hp', max: 1 }], data: { hp: 0.5 } }],
  ['art_hud', { action: 'render', name: 'h' }],
  ['art_list', {}],
  ['art_info', { canvas: 'c40' }],
  ['art_info', { canvas: 'c41' }],
];

const SKIP_HOME = /^cache\//;
function treeOf(dir) {
  const out = {};
  const walk = (d) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, ent.name);
      const rel = path.relative(dir, p).split(path.sep).join('/');
      if (SKIP_HOME.test(rel)) continue;
      if (ent.isDirectory()) walk(p);
      else {
        const buf = fs.readFileSync(p);
        out[unrid(rel)] = crypto.createHash('sha256').update(rel.endsWith('.json') ? unhome(unrid(buf.toString('utf8')), dir) : buf).digest('hex');
      }
    }
  };
  walk(dir);
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)));
}

async function runScript(home, mode) {
  return withEnv(mode, async () => {
    const e = new Engine({ home });
    const replies = [];
    for (const [tool, args] of SCRIPT) replies.push(`${tool} ${JSON.stringify(args)}\n${(await call(e, tool, args)).split(home).join('<HOME>').split(home.replace(/\\/g, '\\\\')).join('<HOME>')}`);
    e.flush();
    return { replies, tree: treeOf(home), engine: e };
  });
}

test('lazy workspace: same replies and same home folder as the eager path, with and without eviction', { timeout: 300_000 }, async () => {
  const base = tmp();
  const fixture = path.join(base, 'fixture');
  await buildHome(fixture);
  const runs = {};
  for (const [label, mode] of [['eager', { eager: true }], ['lazy', {}], ['evict', { memoryMb: 0.0001 }]]) {
    const home = path.join(base, label);
    fs.cpSync(fixture, home, { recursive: true });
    runs[label] = await runScript(home, mode);
  }
  for (const label of ['lazy', 'evict']) {
    for (let i = 0; i < SCRIPT.length; i++) assert.equal(runs[label].replies[i], runs.eager.replies[i], `${label}: reply ${i} differs`);
    const a = runs[label].tree, b = runs.eager.tree;
    const diff = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]);
    assert.deepEqual(diff, [], `${label}: home files differ`);
  }
  // eviction kept fewer canvases in memory than the plain lazy run
  const loaded = (e) => [...e.docs.loadedValues()].length;
  assert.ok(loaded(runs.evict.engine) < loaded(runs.lazy.engine), 'eviction must drop clean canvases');
  // listing calls read no canvas file; a canvas call reads only its canvas
  await withEnv({}, async () => {
    const e = new Engine({ home: path.join(base, 'lazy') });
    for (const [tool, args] of [['art_list', {}], ['art_list', { project: 'proj' }], ['art_project', { action: 'list' }], ['art_model', { action: 'list' }], ['art_info', { canvas: 'c10' }]]) await call(e, tool, args);
    assert.deepEqual([...e.docs.loadedValues()].map((d) => d.name), ['c10']);
  });
  const failed = runs.eager.replies.filter((r) => /\n(THROW|Error)/.test(r));
  assert.ok(failed.length <= 1, `most script calls must succeed:\n${failed.join('\n')}`);
  fs.rmSync(base, { recursive: true, force: true });
});

test('a canvas file edited behind the index is read again, never served from the index', async () => {
  const home = tmp();
  await withEnv({}, async () => {
    const e = new Engine({ home });
    e.run('create', { name: 'k', width: 4, height: 4 });
    e.run('draw', { canvas: 'k', commands: [{ op: 'rect', x: 0, y: 0, w: 4, h: 4, color: '#ff0000', fill: true }] });
    e.flush();
    assert.ok(fs.existsSync(path.join(home, 'cache', 'canvas-index.json')), 'index written');
    // another writer changes the file: a 4x8 canvas in a project, blue
    const other = new Engine({ home });
    const d = other.get('k');
    other.run('project_create', { name: 'p2' });
    other.run('transform', { canvas: 'k', action: 'resize', width: 4, height: 8 });
    other.run('meta', { canvas: 'k', project: 'p2' });
    other.run('draw', { canvas: 'k', commands: [{ op: 'rect', x: 0, y: 0, w: 4, h: 8, color: '#0000ff', fill: true }] });
    // write the file without updating the index, as an outside writer would
    fs.writeFileSync(path.join(home, 'canvases', 'k.json'), JSON.stringify(d.toJSON()));
    other.saveTimers.forEach((t) => clearTimeout(t));
    const third = new Engine({ home });
    const row = third.run('list', {}).canvases.find((c) => c.name === 'k');
    assert.equal(row.height, 8);
    assert.equal(row.project, 'p2');
    const px = third.run('read', { canvas: 'k', x: 0, y: 7, w: 1, h: 1 });
    assert.equal(px.legend[px.rows[0]], '#0000ff');
  });
  fs.rmSync(home, { recursive: true, force: true });
});
