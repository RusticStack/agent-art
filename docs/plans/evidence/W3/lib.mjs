// W3 hero weapons: shared build / sheet / export helpers. Each weapon script (w*-*.mjs) calls the real MCP
// tools (art_model, art_fp) through runTool, exactly what an agent sends through MCP or
// `agent-art tool art_model -`, and counts the calls, request characters and reply characters.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const repo = path.resolve(here, '../../../..');
const imp = (p) => import(pathToFileURL(path.join(repo, p)).href);
const { Engine } = await imp('src/engine.js');
const { encodePNG, decodePNG } = await imp('src/png.js');
const { runTool } = await imp('src/mcp.js');
export const OUT = here;
export const SCRATCH = process.env.W3_SCRATCH || 'C:/dev-overflow/claude-tmp/w3/run';
export const isMain = (url) => process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(url));

/** A tool session on a fresh workspace; every call is counted (the build calls only, not the sheet renders). */
export function session(tag) {
  const home = path.join(SCRATCH, tag);
  fs.rmSync(home, { recursive: true, force: true });
  fs.mkdirSync(home, { recursive: true });
  const e = new Engine({ home });
  const stats = { calls: 0, req: 0, reply: 0, log: [] };
  const raw = (tool, args) => runTool(tool, args, (op, a) => e.run(op, a));
  /** A counted build call: returns the text reply (throws on a tool error). */
  async function call(tool, args) {
    const content = await raw(tool, args);
    const text = content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    stats.calls++; stats.req += JSON.stringify(args).length; stats.reply += text.length;
    stats.log.push({ tool, action: args.action, req: JSON.stringify(args).length, reply: text.length });
    return text;
  }
  /** An uncounted render: -> decoded image. */
  async function render(tool, args) {
    const content = await raw(tool, args);
    const im = content.find((c) => c.type === 'image');
    if (!im) throw new Error(`no image: ${content.map((c) => c.text).join(' ').slice(0, 400)}`);
    return decodePNG(Buffer.from(im.data, 'base64'));
  }
  return { e, home, call, raw, render, stats };
}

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
      for (let y = 0; y < im.height; y++) out.set(im.data.subarray(y * im.width * 4, (y + 1) * im.width * 4), ((y0 + y) * W + x0) * 4);
    }
    y0 += chs[r] + gap;
  }
  return { width: W, height: H, data: out };
}
/** Black silhouette on light grey: background = pixels that change between a magenta and a green backdrop. */
function silhouette(a, b) {
  const d = new Uint8ClampedArray(a.data.length);
  for (let i = 0; i < a.data.length; i += 4) {
    const diff = Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]);
    const s = diff > 90 ? 236 : 0; d[i] = d[i + 1] = d[i + 2] = s; d[i + 3] = 255;
  }
  return { width: a.width, height: a.height, data: d };
}
/** Nearest-neighbour scale to width w (keeps the aspect). */
export function scaleTo(im, w) {
  const k = w / im.width, h = Math.round(im.height * k), d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const sx = Math.min(im.width - 1, Math.floor(x / k)), sy = Math.min(im.height - 1, Math.floor(y / k)); d.set(im.data.subarray((sy * im.width + sx) * 4, (sy * im.width + sx) * 4 + 4), (y * w + x) * 4); }
  return { width: w, height: h, data: d };
}
/** Box-filter downscale by an integer factor. */
export function shrink(im, f) {
  const w = Math.floor(im.width / f), h = Math.floor(im.height / f), d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++) { let s = 0; for (let yy = 0; yy < f; yy++) for (let xx = 0; xx < f; xx++) s += im.data[((y * f + yy) * im.width + x * f + xx) * 4 + c]; d[(y * w + x) * 4 + c] = s / (f * f); }
  return { width: w, height: h, data: d };
}
export function crop(im, x0, y0, w, h) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) d.set(im.data.subarray(((y0 + y) * im.width + x0) * 4, ((y0 + y) * im.width + x0 + w) * 4), y * w * 4);
  return { width: w, height: h, data: d };
}
export const savePNG = (file, im) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, encodePNG(im.width, im.height, im.data)); return file; };

// camera: the gun points to -Z, up +Y, its right side is +X
export const VIEWS = {
  left: { label: 'left', yaw: -90, pitch: 0 },
  right: { label: 'right', yaw: 90, pitch: 0 },
  front34: { label: '3/4 front', yaw: -145, pitch: 18, perspective: true, fov: 26 },
  rear34: { label: '3/4 rear', yaw: 35, pitch: 22, perspective: true, fov: 26 },
  top: { label: 'top', yaw: -90, pitch: 90 },
};
const BG = '#6d7178';
export async function view(s, name, v, size = 520, extra = {}) {
  return s.render('art_model', { action: 'preview', name, renderer: 'three', size, views: [v], lighting: 'studio', background: BG, ...extra });
}
export async function silhouetteOf(s, name, v, size = 520) {
  const a = await s.render('art_model', { action: 'preview', name, renderer: 'three', size, views: [v], lighting: 'studio', background: '#ff00ff', ao: false });
  const b = await s.render('art_model', { action: 'preview', name, renderer: 'three', size, views: [v], lighting: 'studio', background: '#00ff00', ao: false });
  return silhouette(a, b);
}
/** Quick look while iterating: left, 3/4 front, 3/4 rear, right. */
export async function quick(s, name, file, size = 560) {
  const ims = [];
  for (const k of ['left', 'front34', 'rear34', 'right']) ims.push(await view(s, name, VIEWS[k], size));
  const g = grid(ims, 2);
  savePNG(file, g);
  return g;
}
