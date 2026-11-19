// The web UI's asset index (/api/assets) is built from the canvas index file, not by reading every
// canvas: differential test against the previous routine (kept verbatim below), and a count of
// the canvas files it opens.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { assetIndex } from '../src/assets.js';
import { modelDefs } from '../src/modelops.js';
import { audioStore } from '../src/audio/ops.js';

// ---- the previous routine, verbatim (it loads every canvas through engine.docs.values()) ----
const MAX_EXPORTS = 2000;
function walkExports(root, max = MAX_EXPORTS) {
  const out = [];
  const visit = (dir, depth) => {
    if (out.length >= max || depth > 6) return;
    let list;
    try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      if (out.length >= max) return;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) visit(p, depth + 1);
      else {
        let st;
        try { st = fs.statSync(p); } catch { continue; }
        out.push({ path: path.relative(root, p).replace(/\\/g, '/'), size: st.size, mtime: Math.round(st.mtimeMs) });
      }
    }
  };
  visit(root, 0);
  return out;
}
function canvasKind(d) {
  const m = d.meta || {};
  if (m.rig && typeof m.rig === 'object' && /_parts$/.test(d.name)) return 'rigparts';
  if (typeof m.rig === 'string') return 'rigout';
  if (m.renders) return 'render';
  if (m.ctm) return 'ctm';
  if (m.normal_map_of) return 'normal';
  return 'canvas';
}
function assetIndexOld(engine) {
  const canvases = [...engine.docs.values()].sort((a, b) => a.name.localeCompare(b.name, 'en')).map((d) => ({
    name: d.name, project: d.project, width: d.width, height: d.frameHeight || d.height, frames: d.frames,
    layers: d.layers.map((l) => ({ name: l.name, visible: l.visible })), animations: Object.keys(d.animations || {}),
    version: `${d.version}-${d.updated}`, updated: d.updated, kind: canvasKind(d),
    rig: typeof d.meta?.rig === 'string' ? d.meta.rig : undefined,
    model: d.meta?.renders ? Object.values(d.meta.renders).map((r) => r?.model).find(Boolean) : undefined,
    texture: d.meta?.texture, anchors: d.meta?.anchors ? Object.keys(d.meta.anchors) : undefined,
  }));
  const rigs = [...engine.docs.values()].filter((d) => /_parts$/.test(d.name) && d.meta?.rig && typeof d.meta.rig === 'object').map((d) => {
    const name = d.name.slice(0, -6), r = d.meta.rig;
    return {
      name, canvas: d.name, project: d.project, frame: r.frame, views: r.views, mirror: Object.keys(r.mirror || {}),
      parts: Object.keys(r.parts || {}), poses: Object.keys(r.poses || {}), presets: Object.keys(r.presets || {}), template: r.template,
      outputs: [...engine.docs.values()].filter((o) => o.meta?.rig === name).map((o) => o.name),
      version: `${d.version}-${d.updated}`,
    };
  }).sort((a, b) => a.name.localeCompare(b.name, 'en'));
  let models = [];
  try {
    models = [...modelDefs(engine).values()].sort((a, b) => a.name.localeCompare(b.name, 'en')).map((m) => ({
      name: m.name, project: m.project, parts: (m.parts || []).length, named: (m.parts || []).filter((p) => p?.name).map((p) => p.name),
      types: [...new Set((m.parts || []).map((p) => p?.type).filter(Boolean))], poses: Object.keys(m.poses || {}), clips: Object.keys(m.clips || {}),
      sockets: Object.keys(m.sockets || {}), template: m.template, updated: m.updated || m.created || 0,
    }));
  } catch { /* no models */ }
  let audio = [];
  try {
    audio = [...audioStore(engine).defs.values()].sort((a, b) => a.name.localeCompare(b.name, 'en')).map((a) => ({
      name: a.name, kind: a.kind, recipe: a.recipe, duration: a.stats?.duration, lufs: a.stats?.lufs, score: a.stats?.score, updated: a.updated || 0,
    }));
  } catch { /* no audio */ }
  const projects = [...engine.projects.values()].map((p) => ({ name: p.name, description: p.description, palette: Object.keys(p.palette || {}).length }));
  const groups = Object.entries(engine.graph.data.groups).map(([name, g]) => ({ name, parent: g.parent || null, note: g.note, members: engine.graph.members(name) }));
  let flags = { superseded: [], orphans: [] };
  try { const f = engine.cleanup.flags(); flags = { superseded: [...f.superseded], orphans: [...f.orphans] }; } catch { /* best effort */ }
  const tags = Object.fromEntries(Object.entries(engine.graph.data.nodes).filter(([, n]) => n.tags?.length).map(([id, n]) => [id, n.tags]));
  return { canvases, rigs, models, audio, projects, groups, exports: walkExports(engine.exportDir), home: engine.home, flags, tags };
}
// ---- end of the previous routine ----

function seed(home) {
  const e = new Engine({ home });
  e.run('project_create', { name: 'pr', palette: { a: '#ff0000' } });
  e.run('create', { name: 'plain', width: 8, height: 8, project: 'pr' });
  e.run('create', { name: 'strip', width: 8, height: 32, frames: 4, meta: { texture: 'blocks/stone', anchors: { hand: [1, 2] } } });
  e.run('create', { name: 'hero_parts', width: 16, height: 16, meta: { rig: { frame: [16, 16], views: ['side', 'front'], mirror: { l: 'r' }, parts: { head: {}, arm: {} }, poses: { idle: {} }, presets: {}, template: 'humanoid' } } });
  e.run('create', { name: 'hero_walk', width: 16, height: 16, meta: { rig: 'hero' } });
  e.run('create', { name: 'shot', width: 8, height: 8, meta: { renders: { side: { model: 'gun' } } } });
  e.run('create', { name: 'n', width: 8, height: 8, meta: { normal_map_of: 'plain' } });
  e.run('create', { name: 'c', width: 8, height: 8, meta: { ctm: { kind: 'full' } } });
  e.run('layer', { canvas: 'plain', action: 'add', name: 'shade' });
  e.run('layer', { canvas: 'plain', action: 'visibility', layer: 1, visible: false });
  e.run('graph_tag', { node: 'canvas:plain', tags: ['t1'] });
  e.flush();
}

/** Canvas files opened while fn runs. */
function opens(fn) {
  const seen = new Set();
  const orig = fs.readFileSync;
  fs.readFileSync = function (p, ...r) { const s = String(p).replaceAll('\\', '/'); if (/\/canvases\/[^/]+\.json$/.test(s)) seen.add(s); return orig.call(this, p, ...r); };
  try { return { value: fn(), opened: seen.size }; } finally { fs.readFileSync = orig; }
}

test('asset index: same bytes as the previous routine, with no canvas file opened', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aa-assets-'));
  seed(home);
  // fresh engine: every canvas is a stub
  const e = new Engine({ home });
  const n = opens(() => JSON.stringify(assetIndex(e)));
  assert.equal(n.opened, 0, 'no canvas file opened');
  assert.equal(n.value, JSON.stringify(assetIndexOld(e)));
  assert.ok(JSON.parse(n.value).canvases.length >= 7 && JSON.parse(n.value).rigs.length === 1);
  // mixed: some loaded and edited, some stubs
  const e2 = new Engine({ home });
  e2.run('draw', { canvas: 'strip', commands: [{ op: 'rect', x: 0, y: 0, w: 2, h: 2, color: '#00ff00' }] });
  e2.run('animation', { canvas: 'strip', action: 'tag', name: 'walk', from: 0, to: 3 });
  e2.get('hero_parts');
  const m = JSON.stringify(assetIndex(e2));
  assert.equal(m, JSON.stringify(assetIndexOld(e2)));
  // after a save the index carries the new fields: a third engine sees them without reading
  e2.flush();
  const e3 = new Engine({ home });
  const k = opens(() => JSON.stringify(assetIndex(e3)));
  assert.equal(k.opened, 0);
  assert.equal(k.value, JSON.stringify(assetIndexOld(e3)));
  assert.ok(k.value.includes('"walk"'));
});

test('asset index: an older index (version 1) is rebuilt once, then nothing is read', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aa-assets-v1-'));
  seed(home);
  const f = path.join(home, 'cache', 'canvas-index.json');
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  j.version = 1;
  for (const v of Object.values(j.entries)) delete v.data.lite;
  fs.writeFileSync(f, JSON.stringify(j));
  const e = new Engine({ home });
  assert.equal(JSON.stringify(assetIndex(e)), JSON.stringify(assetIndexOld(e)));
  const e2 = new Engine({ home });
  assert.equal(opens(() => assetIndex(e2)).opened, 0);
});

test('graph: the same nodes, edges, summary and node answers from the index as from the loaded canvases', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aa-graph-'));
  seed(home);
  const e = new Engine({ home });
  const ask = () => JSON.stringify([e.graph.toJSON(), e.peek('graph_query', { node: 'canvas:plain' }), e.peek('graph_query', { node: 'rig:hero' }),
    ['layer:plain/shade', 'anim:strip/x', 'frame:strip/3', 'frame:strip/4', 'rig:hero', 'rigpart:hero/head', 'rigpart:hero/leg'].map((id) => e.graph.exists(id))]);
  const fromIndex = opens(ask);
  assert.equal(fromIndex.opened, 0);
  for (const d of e.docs.values()) assert.ok(d); // load every canvas
  e.graph.cache = null;
  assert.equal(fromIndex.value, ask());
});
