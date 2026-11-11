// Contact sheet of the final models for the human reviewer: per model iso, front, side, back, top, a
// detail close-up and the UV atlas (when there is one), 512 px cells, labelled, stacked in one PNG.
// Rendering goes through a renderer adapter (renderers/<id>.mjs, interface in renderers/software.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { packImages } from '../../src/sheet.js';
import { encodePNG } from '../../src/png.js';
import { HERE } from './common.mjs';

export const VIEW_IDS = ['iso', 'front', 'side', 'back', 'top'];

export async function loadRenderer(id = 'software') {
  const file = path.join(HERE, 'renderers', `${id}.mjs`);
  if (!fs.existsSync(file)) throw new Error(`no renderer "${id}" (renderers/${id}.mjs)`);
  const r = await import(pathToFileURL(file).href);
  if (typeof r.views !== 'function') throw new Error(`renderer ${id} must export views(ctx, ids)`);
  return r;
}

/**
 * Pick the node for the detail close-up: the first node matching the brief's detail_focus pattern, else
 * the node with the most triangles (the largest-detail region), else null.
 */
export function detailTarget(metrics, brief) {
  const nodes = metrics.rig?.nodes || [];
  if (brief?.detail_focus) {
    const re = new RegExp(brief.detail_focus, 'i');
    const hit = nodes.find((n) => re.test(n.name) && n.triangles > 0);
    if (hit) return { node: hit.name, why: `first node matching ${brief.detail_focus}` };
  }
  const best = [...nodes].sort((a, b) => b.triangles - a.triangles || (a.name < b.name ? -1 : 1))[0];
  return best && best.triangles > 0 ? { node: best.name, why: 'node with the most triangles' } : null;
}

const stackRows = (images, gap = 8) => {
  const W = Math.max(...images.map((i) => i.width));
  const H = images.reduce((s, i) => s + i.height, 0) + gap * (images.length - 1);
  const data = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < data.length; i += 4) data.set([32, 35, 42, 255], i);
  let y = 0;
  for (const img of images) { for (let r = 0; r < img.height; r++) data.set(img.data.subarray(r * img.width * 4, (r + 1) * img.width * 4), ((y + r) * W) * 4); y += img.height + gap; }
  return { width: W, height: H, data };
};

/**
 * Build the sheet for up to `maxModels` models. models: [{name, metrics}] (metrics from metrics.mjs).
 * -> {file, width, height, bytes, renderer, models: [{name, cells: [labels], skipped: [..]}], notes: []}
 */
export async function buildSheet({ engine, models, brief, outFile, renderer, size = 512, maxModels = 3 }) {
  const R = typeof renderer === 'string' || !renderer ? await loadRenderer(renderer || 'software') : renderer;
  const rows = [];
  const report = [];
  const notes = [];
  for (const m of models.slice(0, maxModels)) {
    const ctx = { engine, model: m.name, size };
    const items = [];
    const cells = [];
    const stat = `${m.name} ${m.metrics.triangles ?? '?'} tris`;
    if (!m.metrics.builds) { notes.push(`${m.name}: does not build (${m.metrics.error || 'unknown error'}); no views`); report.push({ name: m.name, cells: [], skipped: ['all (model does not build)'] }); continue; }
    const skipped = [];
    let imgs = new Map();
    try { imgs = await R.views(ctx, VIEW_IDS); } catch (e) { notes.push(`${m.name}: views failed (${e.message.split('\n')[0]})`); }
    for (const v of VIEW_IDS) {
      const img = imgs.get(v);
      if (img) { items.push({ img, label: v, sub: items.length ? null : stat }); cells.push(v); } else skipped.push(v);
    }
    // detail close-up: a node when there is one, else the first view's renderer fallback is the whole model
    const target = detailTarget(m.metrics, brief);
    let detail = null;
    if (target && R.detail) { try { detail = await R.detail(ctx, target); } catch { detail = null; } }
    if (detail) { items.push({ img: detail, label: `detail ${target.node}`, sub: target.why }); cells.push(`detail:${target.node}`); }
    else {
      // no named part (or the renderer cannot isolate one): the 3/4 perspective stands in for the sixth view
      skipped.push(target ? `detail:${target.node}` : 'detail (no named part)');
      try { const g = (await R.views(ctx, ['game'])).get('game'); if (g) { items.push({ img: g, label: 'game (detail stand-in)', sub: '3/4 perspective' }); cells.push('game'); } } catch { /* the sheet still has five views */ }
    }
    const canvas = m.metrics.unwrap?.state === 'atlas' ? m.metrics.unwrap.canvas : null;
    if (canvas && R.atlas) {
      let a = null;
      try { a = await R.atlas(ctx, canvas); } catch { a = null; }
      if (a) { items.push({ img: a, label: 'uv atlas', sub: `${canvas} ${m.metrics.unwrap.size?.join('x') ?? ''}` }); cells.push('atlas'); }
    }
    if (skipped.length) notes.push(`${m.name}: no ${skipped.join(', ')}`);
    if (!items.length) { report.push({ name: m.name, cells, skipped }); continue; }
    rows.push(packImages(items, { cell: size, columns: 4, labels: true, checker: false }));
    report.push({ name: m.name, cells, skipped });
  }
  if (models.length > maxModels) notes.push(`sheet shows the first ${maxModels} of ${models.length} models`);
  if (!rows.length) return { file: null, width: 0, height: 0, bytes: 0, renderer: R.id, models: report, notes: [...notes, 'no model could be rendered'] };
  const sheet = rows.length === 1 ? rows[0] : stackRows(rows);
  const png = encodePNG(sheet.width, sheet.height, sheet.data);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, png);
  return { file: outFile, width: sheet.width, height: sheet.height, bytes: png.length, renderer: R.id, models: report, notes };
}
