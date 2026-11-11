// Contact sheet of the final models for the human reviewer: per model iso, front, side, back, top, a
// textured close-up of the brief's detail part (a placed camera, nothing isolated or recoloured) and the
// UV atlas when there is one. Cells are 384 px with big labels drawn here (the engine's own labels are
// 3x5 px: unreadable when the sheet is shown at full width).
// Rendering goes through a renderer adapter (renderers/<id>.mjs, interface in renderers/software.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { FONT, FONT_H } from '../../src/doc.js';
import { encodePNG } from '../../src/png.js';
import { HERE } from './common.mjs';

export const VIEW_IDS = ['iso', 'front', 'side', 'back', 'top'];
/** Layout of the sheet (judge.mjs uses it to cut out one model and blank its labels): cell size, gap, header band, cell label band, columns. */
export const SHEET = { size: 384, gap: 10, head: 44, lab: 34, columns: 4 };
/** Height of one model's block for a number of cells. */
export const blockHeight = (cells, { head, lab, gap, size, columns } = SHEET) => head + Math.ceil(cells / Math.min(columns, cells)) * (size + lab + gap);
const BG = [32, 35, 42, 255];

export async function loadRenderer(id = 'software') {
  const file = path.join(HERE, 'renderers', `${id}.mjs`);
  if (!fs.existsSync(file)) throw new Error(`no renderer "${id}" (renderers/${id}.mjs)`);
  const r = await import(pathToFileURL(file).href);
  if (typeof r.views !== 'function') throw new Error(`renderer ${id} must export views(ctx, ids)`);
  return r;
}

/**
 * What the lit layout shows for a brief: {interior, scene, figure, ground}. `brief.sheet` overrides (new briefs
 * carry it); the first six briefs keep their flags here so their JSON (and brief hash) stays as it was in
 * baseline 0.1. figure: a 1.8 m mannequin in the iso and side views (only for assets with a real-world size
 * that is not far smaller than a person); ground: a ground disc with a shadow (objects, not scenes).
 */
const OLD_FLAGS = { crate: { figure: true }, terminal: { figure: false }, glove: { figure: false }, rifle: { figure: false }, fighter: { figure: true }, corridor: { figure: true } };
export function sheetFlags(brief) {
  const interior = !!brief.interior, scene = !!brief.scene;
  const base = OLD_FLAGS[brief.id] || {};
  return { interior, scene, figure: false, ground: !scene, ...base, ...(brief.sheet || {}) };
}

/** Renderer id from score options: --renderer <id> wins, else --layout classic -> software, anything else -> lit (the bench 0.2 layout). */
export function rendererOf(opts = {}) {
  if (opts.renderer) return opts.renderer;
  if (opts.layout && !['lit', 'classic'].includes(opts.layout)) throw new Error(`--layout must be lit or classic (got ${JSON.stringify(opts.layout)})`);
  return opts.layout === 'classic' ? 'software' : 'lit';
}

/** Text at an integer scale into an RGBA image. */
export function drawText(img, text, x, y, scale, color) {
  for (const ch of String(text).toUpperCase()) {
    const g = FONT[ch] || FONT['?'];
    for (let gy = 0; gy < FONT_H; gy++) for (let gx = 0; gx < g[gy].length; gx++) {
      if (g[gy][gx] !== '1') continue;
      for (let sy = 0; sy < scale; sy++) for (let sx = 0; sx < scale; sx++) {
        const px = x + gx * scale + sx, py = y + gy * scale + sy;
        if (px >= 0 && py >= 0 && px < img.width && py < img.height) img.data.set(color, (py * img.width + px) * 4);
      }
    }
    x += (g[0].length + 1) * scale;
  }
}
export const textW = (text, scale) => [...String(text)].reduce((w, ch) => w + ((FONT[ch.toUpperCase()] || FONT['?'])[0].length + 1) * scale, 0);
const blank = (w, h) => { const data = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < data.length; i += 4) data.set(BG, i); return { width: w, height: h, data }; };
function blit(dst, src, x, y) {
  for (let r = 0; r < src.height; r++) {
    const row = src.data.subarray(r * src.width * 4, (r + 1) * src.width * 4);
    for (let c = 0; c < src.width; c++) {
      const a = row[c * 4 + 3];
      if (!a) continue;
      const o = ((y + r) * dst.width + x + c) * 4;
      if (a === 255) dst.data.set(row.subarray(c * 4, c * 4 + 4), o);
      else for (let k = 0; k < 3; k++) dst.data[o + k] = (row[c * 4 + k] * a + dst.data[o + k] * (255 - a)) / 255;
    }
  }
}

/**
 * Build the sheet for up to `maxModels` models. models: [{name, triangles, builds, error?, detail?: {camera, label}, atlas?: {canvas, size}}].
 * `detail.camera` is {pos, look, fov} in model pixel units, chosen by score.mjs from the delivered file's geometry.
 * -> {file, width, height, bytes, renderer, models: [{name, cells, skipped}], notes: []}
 */
export async function buildSheet({ engine, models, outFile, renderer, size = SHEET.size, maxModels = 3, columns = SHEET.columns }) {
  const R0 = typeof renderer === 'string' || !renderer ? await loadRenderer(renderer || 'lit') : renderer;
  const classic = R0.id === 'lit' ? await loadRenderer('software') : R0;
  const blocks = [];
  const report = [];
  const notes = [];
  const { gap, head, lab } = SHEET;
  for (const m of models.slice(0, maxModels)) {
    // the lit renderer draws the delivered .glb; a model without one falls back to the classic workspace render
    const R = R0.id === 'lit' && !m.glb ? classic : R0;
    if (R !== R0) notes.push(`${m.name}: no delivered .glb to draw, classic layout used`);
    const ctx = { engine, model: m.name, size, glb: m.glb, ppu: m.ppu, flags: m.flags || {} };
    if (!m.builds) { notes.push(`${m.name}: does not build (${m.error || 'unknown error'}); no views`); report.push({ name: m.name, cells: [], skipped: ['all (model does not build)'] }); continue; }
    const items = [];
    const skipped = [];
    const ids = R.viewIds ? R.viewIds(ctx.flags) : VIEW_IDS;
    let imgs = new Map();
    try { imgs = await R.views(ctx, ids); } catch (e) { notes.push(`${m.name}: views failed (${e.message.split('\n')[0]})`); }
    for (const v of ids) { const img = imgs.get(v); if (img) items.push({ img, label: R.label ? R.label(v) : v }); else skipped.push(v); }
    let detail = null;
    if (m.detail && R.detail) { try { detail = await R.detail(ctx, m.detail); } catch { detail = null; } }
    if (detail) items.push({ img: detail, label: `detail ${m.detail.label || ''}`.trim() });
    else {
      skipped.push(m.detail ? `detail:${m.detail.label || 'camera'}` : 'detail (no part chosen)');
      try { const g = (await R.views(ctx, ['game'])).get('game'); if (g) items.push({ img: g, label: 'game (detail stand-in)' }); } catch { /* the sheet still has the views */ }
    }
    if (m.atlas && R.atlas) {
      let a = null;
      try { a = await R.atlas(ctx, m.atlas.canvas); } catch { a = null; }
      if (a) items.push({ img: a, label: `uv atlas ${m.atlas.size ?? ''}`.trim() });
    }
    let extra = '';
    if (R.header) { try { extra = `  ${R.header(ctx)}`; } catch { extra = ''; } }
    if (skipped.length) notes.push(`${m.name}: no ${skipped.join(', ')}`);
    report.push({ name: m.name, cells: items.map((i) => i.label), skipped });
    if (!items.length) continue;
    const cols = Math.min(columns, items.length), rows = Math.ceil(items.length / cols);
    const W = cols * size + (cols + 1) * gap;
    const H = head + rows * (size + lab + gap);
    const block = blank(W, H);
    drawText(block, `${m.name}  ${m.triangles ?? '?'} tris${extra}`, gap, 10, 4, [235, 238, 245, 255]);
    items.forEach((it, i) => {
      const cx = gap + (i % cols) * (size + gap), cy = head + Math.floor(i / cols) * (size + lab + gap);
      drawText(block, it.label, cx, cy + 6, 3, [190, 200, 215, 255]);
      const img = it.img.width > size || it.img.height > size ? fit(it.img, size) : it.img;
      blit(block, img, cx + Math.floor((size - img.width) / 2), cy + lab);
    });
    blocks.push(block);
  }
  if (models.length > maxModels) notes.push(`sheet shows the first ${maxModels} of ${models.length} models`);
  if (!blocks.length) return { file: null, width: 0, height: 0, bytes: 0, renderer: R0.id, models: report, notes: [...notes, 'no model could be rendered'] };
  const W = Math.max(...blocks.map((b) => b.width)), H = blocks.reduce((s, b) => s + b.height, 0);
  const sheet = blank(W, H);
  let y = 0;
  for (const b of blocks) { blit(sheet, b, 0, y); y += b.height; }
  const png = encodePNG(sheet.width, sheet.height, sheet.data);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, png);
  return { file: outFile, width: sheet.width, height: sheet.height, bytes: png.length, renderer: R0.id, models: report, notes };
}

/** Nearest-neighbour fit into a square box. */
function fit(img, box) {
  const f = Math.min(box / img.width, box / img.height);
  const w = Math.max(1, Math.round(img.width * f)), h = Math.max(1, Math.round(img.height * f));
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sx = Math.min(img.width - 1, Math.floor(x / f)), sy = Math.min(img.height - 1, Math.floor(y / f));
    data.set(img.data.subarray((sy * img.width + sx) * 4, (sy * img.width + sx) * 4 + 4), (y * w + x) * 4);
  }
  return { width: w, height: h, data };
}

/**
 * The close-up camera for a delivered model: the component (among nodes whose name matches `focus`, a
 * case-insensitive pattern from the brief) with the most visible area, seen from the direction it was
 * best visible from; else the largest component. -> {camera:{pos,look,fov}, label} in px units, or null.
 */
export function detailCamera(ctx, focus, pxPerUnit) {
  const { soup, vis, best, views, model } = ctx;
  if (!soup.comps.length) return null;
  let re = null;
  try { re = focus ? new RegExp(focus, 'i') : null; } catch { re = null; }
  const cands = soup.comps.filter((c) => (re ? re.test(c.name) : true));
  const pool = cands.length ? cands : soup.comps;
  const c = [...pool].sort((a, b) => (vis[b.id] - vis[a.id]) || (b.tris - a.tris) || (a.id - b.id))[0];
  const v = views.find((x) => x.id === best[c.id]);
  const dir = v ? (v.kind === 'persp' ? v.dir.map((x) => -x) : v.dir) : [0.6, 0.5, 0.62];
  const radius = Math.max(0.05, Math.hypot(...c.bbox.max.map((x, i) => x - c.bbox.min[i])) / 2);
  const fov = 40;
  const dist = (radius * 1.8) / Math.tan((fov / 2) * Math.PI / 180);
  const look = c.centre.map((x) => x * pxPerUnit);
  const pos = c.centre.map((x, i) => (x + dir[i] * dist) * pxPerUnit);
  void model;
  return { camera: { pos, look, fov }, label: c.name };
}
