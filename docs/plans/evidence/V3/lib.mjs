// V3 hero ships: shared build / sheet / export helpers. Each ship script (ship-*.mjs) builds a parts list
// in metres (style "smooth") and calls the real art_model actions through the engine (model_create,
// model_preview, model_export), exactly what an agent calls through MCP or `agent-art tool art_model`.
// Usage from a ship script: const r = await runShip(def, { sheet: true, beauty: true });
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const repo = path.resolve(here, '../../../..');
const { Engine } = await import(pathToFileURL(path.join(repo, 'src/engine.js')).href);
const { encodePNG, decodePNG } = await import(pathToFileURL(path.join(repo, 'src/png.js')).href);
export const OUT = here;
export const SCRATCH = process.env.V3_SCRATCH || 'C:/dev-overflow/claude-tmp/v3/run';

const img = (r) => decodePNG(Buffer.isBuffer(r.image) ? r.image : Buffer.from(r.image, 'base64'));
/** Paste images into a grid (cols per row), gap px, dark fill. */
export function grid(images, cols, gap = 6, fill = [24, 26, 31, 255]) {
  const rows = Math.ceil(images.length / cols);
  const cw = Math.max(...images.map((i) => i.width)), chs = Array.from({ length: rows }, (_, r) => Math.max(...images.slice(r * cols, r * cols + cols).map((i) => i.height)));
  const W = cols * cw + (cols - 1) * gap, H = chs.reduce((s, h) => s + h, 0) + (rows - 1) * gap;
  const out = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) out.set(fill, i * 4);
  let y0 = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const im = images[r * cols + c];
      if (!im) continue;
      const x0 = c * (cw + gap);
      for (let y = 0; y < im.height; y++) for (let x = 0; x < im.width; x++) out.set(im.data.subarray((y * im.width + x) * 4, (y * im.width + x) * 4 + 4), ((y0 + y) * W + x0 + x) * 4);
    }
    y0 += chs[r] + gap;
  }
  return { width: W, height: H, data: out };
}
/** Over a flat backdrop (an image rendered with a transparent background). */
function over(im, bg) {
  const d = new Uint8ClampedArray(im.data.length);
  for (let i = 0; i < im.data.length; i += 4) { const a = im.data[i + 3] / 255; for (let k = 0; k < 3; k++) d[i + k] = Math.round(im.data[i + k] * a + bg[k] * (1 - a)); d[i + 3] = 255; }
  return { width: im.width, height: im.height, data: d };
}
/** Black silhouette on white: a pixel is background when it changes between a magenta and a green backdrop. */
function silhouette(a, b) {
  const d = new Uint8ClampedArray(a.data.length);
  for (let i = 0; i < a.data.length; i += 4) {
    const diff = Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]);
    const s = diff > 90 ? 236 : 0; d[i] = d[i + 1] = d[i + 2] = s; d[i + 3] = 255;
  }
  return { width: a.width, height: a.height, data: d };
}
export const save = (file, im) => fs.writeFileSync(path.join(OUT, file), encodePNG(im.width, im.height, im.data));

export function engine(tag) {
  const home = path.join(SCRATCH, tag);
  fs.mkdirSync(home, { recursive: true });
  return new Engine({ home });
}

const VIEWS = [
  { label: '3/4 front', yaw: 35, pitch: 22, perspective: true, fov: 28 },
  { label: '3/4 rear', yaw: 215, pitch: 22, perspective: true, fov: 28 },
  { label: 'side', yaw: 90, pitch: 0 },
  { label: 'top', yaw: 0, pitch: 90 },
  { label: 'front', yaw: 0, pitch: 0 },
  { label: 'underside', yaw: 0, pitch: -90 },
];
/** The ship sheet: six views (each fitted alone) over mid grey, a silhouette row (side, top, front), optional beauty shot. */
export async function shipSheet(e, name, file, { size = 420, beauty = null } = {}) {
  const shots = [];
  for (const v of VIEWS) shots.push(img(await e.run('model_preview', { name, renderer: 'three', size, views: [v], lighting: 'studio', background: '#777777' })));
  const lit = shots;
  const sil = [];
  const sh = (i, bg) => e.run('model_preview', { name, renderer: 'three', size, views: [VIEWS[i]], lighting: 'studio', background: bg, ao: false }).then(img);
  for (const i of [2, 3, 4]) sil.push(silhouette(await sh(i, '#ff00ff'), await sh(i, '#00ff00')));
  const rows = [...lit, ...sil];
  let sheet = grid(rows, 3);
  if (beauty) sheet = grid([sheet, beauty], 1);
  save(file, sheet);
  return sheet;
}
/** Placed cameras inside the ship (pilot eye, cabin): one wide row, interior lighting. */
export async function insideViews(e, name, file, cams, size = 640) {
  const shots = [];
  for (const c of cams) shots.push(img(await e.run('model_preview', { name, renderer: 'three', size, views: [c], lighting: 'interior', background: '#3a3f47' })));
  const g = grid(shots, cams.length);
  save(file, g);
  return g;
}
/** Small quick look while iterating (two views). */
export const VIEWSET = VIEWS;
export async function quick(e, name, file, size = 520, views = [VIEWS[0], VIEWS[1], VIEWS[2], VIEWS[4]]) {
  const shots = [];
  for (const v of views) shots.push(img(await e.run('model_preview', { name, renderer: 'three', size, views: [v], lighting: 'studio', background: '#777777' })));
  const g = grid(shots, 2);
  fs.writeFileSync(file, encodePNG(g.width, g.height, g.data));
  return g;
}
/** Beauty shot: the ship placed on a pad in a place model, at an env preset, from a camera {pos, look, fov}. */
/** Rows y0..y0+h of an image. */
export function crop(im, y0, h) { return { width: im.width, height: h, data: im.data.slice(y0 * im.width * 4, (y0 + h) * im.width * 4) }; }
export async function beautyShot(e, name, { env = { preset: 'pink_dusk', sun: { elevation: 11 } }, cam, size = 1308, extra = [], band = [0.22, 0.56] } = {}) {
  const place = `${name}_scene`;
  await e.run('model_create', { name: place, style: 'smooth', class: 'structure', overwrite: true, unwrap: false, parts: [
    { type: 'platform', shape: 'rounded_rect', w: 46, d: 40, thickness: 0.6, at: [0, -0.6, 0], edge: 'chamfer', under: 'none', color: '#5d636b', accent: '#e0a040' },
    { type: 'model', model: name },
    ...extra,
  ] });
  const r = await e.run('model_preview', { name: place, renderer: 'three', size, views: [{ label: 'beauty', ...cam }], env });
  const im = img(r);
  return crop(im, Math.round(im.height * band[0]), Math.round(im.height * band[1]));
}
/**
 * Hull texture kit painted with art_draw rect commands (canvas calls an agent makes): plate tiles with seams,
 * sub-panel lines and fasteners, a grille, a deck grating, hazard stripes, a light strip, a screen. With the
 * model's texel_density at 64 px/m a 128 px plate tile is a 2 m panel. Returns the canvas names by role.
 */
export async function textureKit(e, { plate = '#e3e1db', dark = '#2c3138', mid = '#4a5059', accent = '#2f7fd8', glow = '#7fd0ff', prefix = 'k' } = {}) {
  const shade = (hex, k) => '#' + [1, 3, 5].map((i) => Math.max(0, Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * k))).toString(16).padStart(2, '0')).join('');
  const canv = async (name, w, h, cmds) => { await e.run('create', { name, width: w, height: h, overwrite: true }); await e.run('draw', { canvas: name, commands: cmds }); return name; };
  const panel = (base) => {
    const s = shade(base, 0.72), l = shade(base, 1.06), c = [{ op: 'rect', x: 0, y: 0, w: 128, h: 128, color: base }];
    c.push({ op: 'rect', x: 0, y: 0, w: 128, h: 1, color: s }, { op: 'rect', x: 0, y: 0, w: 1, h: 128, color: s }, { op: 'rect', x: 0, y: 1, w: 128, h: 1, color: l });
    c.push({ op: 'rect', x: 0, y: 70, w: 128, h: 1, color: shade(base, 0.85) }, { op: 'rect', x: 76, y: 0, w: 1, h: 70, color: shade(base, 0.85) });
    for (const [x, y] of [[5, 5], [122, 5], [5, 64], [70, 64], [82, 76], [122, 122]]) c.push({ op: 'rect', x, y, w: 2, h: 2, color: s });
    c.push({ op: 'rect', x: 88, y: 92, w: 26, h: 14, color: shade(base, 0.93) }, { op: 'rect', x: 90, y: 95, w: 22, h: 1, color: s }, { op: 'rect', x: 90, y: 99, w: 22, h: 1, color: s }, { op: 'rect', x: 90, y: 103, w: 22, h: 1, color: s });
    return c;
  };
  const T = {};
  T.plate = await canv(`${prefix}_plate`, 128, 128, panel(plate));
  T.plate2 = await canv(`${prefix}_plate2`, 128, 128, panel(shade(plate, 0.84)));
  T.dark = await canv(`${prefix}_dark`, 128, 128, panel(dark));
  T.mid = await canv(`${prefix}_mid`, 128, 128, panel(mid));
  const g = [{ op: 'rect', x: 0, y: 0, w: 32, h: 32, color: shade(dark, 0.6) }];
  for (let y = 2; y < 32; y += 4) g.push({ op: 'rect', x: 1, y, w: 30, h: 2, color: shade(mid, 1.1) });
  T.grille = await canv(`${prefix}_grille`, 32, 32, g);
  const d = [{ op: 'rect', x: 0, y: 0, w: 32, h: 32, color: mid }];
  for (let k = 0; k < 32; k += 8) d.push({ op: 'rect', x: k, y: 0, w: 1, h: 32, color: shade(mid, 0.6) }, { op: 'rect', x: 0, y: k, w: 32, h: 1, color: shade(mid, 0.6) }, { op: 'rect', x: k + 3, y: k + 3, w: 2, h: 2, color: shade(mid, 1.3) });
  T.deck = await canv(`${prefix}_deck`, 32, 32, d);
  const hz = [{ op: 'rect', x: 0, y: 0, w: 32, h: 32, color: '#e8b923' }];
  for (let k = -32; k < 32; k += 16) for (let y = 0; y < 32; y++) hz.push({ op: 'rect', x: k + y, y, w: 8, h: 1, color: '#1c1c1c' });
  T.hazard = await canv(`${prefix}_hazard`, 32, 32, hz);
  T.screen = await canv(`${prefix}_screen`, 32, 16, [{ op: 'rect', x: 0, y: 0, w: 32, h: 16, color: '#0b1820' }, { op: 'rect', x: 2, y: 2, w: 12, h: 5, color: glow }, { op: 'rect', x: 2, y: 9, w: 20, h: 1, color: glow }, { op: 'rect', x: 2, y: 12, w: 14, h: 1, color: shade(glow, 0.7) }, { op: 'rect', x: 18, y: 2, w: 12, h: 5, color: accent }]);
  return T;
}
/**
 * Finish a ship definition so it can be animated: sockets (empty nodes), poses and clips for the named moving
 * parts. canopy: the open rotation [x,y,z] deg of the node "canopy"; gear: leg node names (retract = up 0.9 m).
 */
export function finish(def, { canopy, gear = [], sockets = {}, poses = {} } = {}) {
  const P = { ...poses }, clips = {};
  if (canopy) { P.canopy_open = { canopy: { rot: canopy } }; clips.canopy_open = { keys: [{ t: 0, pose: 'rest' }, { t: 1.4, pose: 'canopy_open', ease: 'smooth' }] }; }
  if (gear.length) { P.gear_up = Object.fromEntries(gear.map((g) => [g, { at: [0, 0.9, 0], scale: 0.4 }])); clips.gear_retract = { keys: [{ t: 0, pose: 'rest' }, { t: 2.0, pose: 'gear_up', ease: 'smooth' }] }; }
  for (const k of Object.keys(poses)) clips[k] = { keys: [{ t: 0, pose: 'rest' }, { t: 1.6, pose: k, ease: 'smooth' }] };
  return {
    ...def,
    sockets: Object.fromEntries(Object.entries(sockets).map(([k, at]) => [k, { at, ...(k.startsWith('engine') ? { look: [0, 0, -1] } : k.startsWith('gun') || k === 'turret' ? { look: [0, 0, 1] } : {}) }])),
    poses: Object.fromEntries(Object.entries(P).map(([k, parts]) => [k, { parts }])),
    clips,
  };
}
export async function exportShip(e, name) {
  const r = await e.run('model_export', { name, atlas: true });
  const file = r.path || r.file || r.glb || (r.files && r.files[0]);
  const size = file && fs.existsSync(file) ? fs.statSync(file).size : null;
  if (file && fs.existsSync(file)) { fs.mkdirSync(path.join(OUT, 'glb'), { recursive: true }); fs.copyFileSync(file, path.join(OUT, 'glb', `${name}.glb`)); }
  return { file: `glb/${name}.glb`, bytes: size, triangles: r.triangles, materials: r.materials, nodes: r.nodes };
}
