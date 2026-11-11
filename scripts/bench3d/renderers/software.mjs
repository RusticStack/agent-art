// Renderer adapter for the contact sheet: the engine's software rasterizer through the existing
// `model_preview` and `render` ops. The sheet builder (../sheet.mjs) talks to this interface only, so a
// better renderer (the headless three.js preview that another package adds) can be dropped in as
// ./renderers/<id>.mjs and chosen with `score.mjs --renderer <id>`.
//
// Interface (every method is optional except `views`):
//   id                               short name written into result.json
//   async views(ctx, ids)            -> Map<id, image>  standard cameras: iso front side back top (and any other
//                                       view id the renderer knows), one scale shared by the orthographic views
//   async detail(ctx, target)        -> image | null    a close-up of target {node?: string}; null if not possible
//   async atlas(ctx, canvas)         -> image | null    the UV atlas canvas
// ctx = {engine, model, size}; an image is {width, height, data: Uint8ClampedArray RGBA}.
import { decodePNG } from '../../../src/png.js';

export const id = 'software';

const toImage = (png) => { const p = decodePNG(Buffer.isBuffer(png) ? png : Buffer.from(png, 'base64')); return { width: p.width, height: p.height, data: p.data }; };

/** Crop an RGBA rectangle out of an image. */
export function crop(img, x, y, w, h) {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let r = 0; r < h; r++) out.set(img.data.subarray(((y + r) * img.width + x) * 4, ((y + r) * img.width + x + w) * 4), r * w * 4);
  return { width: w, height: h, data: out };
}

/**
 * Cut the n square cells of side S out of a model_preview contact sheet. The layout (columns, padding,
 * label strip) is read from the image size, so a change of the label lines does not matter; if the size
 * does not fit the expected grid the whole image is returned as one cell.
 */
export function cellsOf(img, n, S) {
  const pad = 6;
  const cols = Math.min(n, 3);
  const rows = Math.ceil(n / cols);
  const labelH = (img.height - pad) / rows - S - pad;
  if (img.width !== cols * (S + pad) + pad || !Number.isInteger(labelH) || labelH < 0) return null;
  return Array.from({ length: n }, (_, i) => crop(img, pad + (i % cols) * (S + pad), pad + Math.floor(i / cols) * (S + labelH + pad), S, S));
}

export async function views({ engine, model, size }, ids) {
  // renderer "software" always: smooth models default to the three.js preview (a headless browser), and a sheet has to be the same on every machine
  const r = await engine.run('model_preview', { name: model, views: ids, size, renderer: 'software' }, 'agent');
  const sheet = toImage(r.image);
  const cells = cellsOf(sheet, ids.length, size);
  const out = new Map();
  if (!cells) { out.set(ids[0], sheet); return out; }
  ids.forEach((v, i) => out.set(v, cells[i]));
  return out;
}

/**
 * A close-up of the whole textured model through a placed camera: target.camera = {pos, look, fov} in the
 * model's pixel units (metres x px_per_unit). Nothing is isolated or recoloured, so the textures show.
 */
export async function detail({ engine, model, size }, target = {}) {
  if (!target.camera) return null;
  try {
    const r = await engine.run('model_preview', { name: model, views: [{ ...target.camera, label: 'detail' }], size, renderer: 'software' }, 'agent');
    const sheet = toImage(r.image);
    return (cellsOf(sheet, 1, size) || [sheet])[0];
  } catch { return null; }
}

export async function atlas({ engine }, canvas) {
  try {
    const d = engine.get(canvas);
    const scale = Math.max(1, Math.min(16, Math.floor(512 / Math.max(d.width, d.height))));
    const r = await engine.run('render', { canvas, scale, background: 'checker' }, 'agent');
    return toImage(r.image);
  } catch { return null; }
}
