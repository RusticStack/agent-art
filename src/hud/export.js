// art_hud export: layout JSON + resolved boxes, atlas PNG + JSON of the static pieces, the dependency-free
// reference renderer (a copy of src/hud/runtime) and a demo page.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodePNG } from '../png.js';
import { renderHud } from './raster.js';
import { normalizeDoc, layoutDoc } from './runtime/layout.js';
import { sizeArg, outDir } from './io.js';
import { timelineOf, trackValue, EASINGS } from './runtime/anim.js';

const RUNTIME_DIR = fileURLToPath(new URL('./runtime/', import.meta.url));
export const RUNTIME_FILES = () => fs.readdirSync(RUNTIME_DIR).filter((f) => f.endsWith('.js')).sort();

const glowMargin = (e, nd) => { const g = e.glow === false ? 0 : e.glow ?? nd.theme.glow; return g ? Math.ceil(g * 12 * 2.6) + 2 : 2; };

/** Static pieces of a document (panels, portrait frames, frames, rules, icons), one render each. */
function pieces(nd, lay, skipped) {
  const out = new Map(); // key -> {key, doc, w, h, m, slice?, tint?, uses:[ids]}
  const S = lay.S;
  for (const n of lay.all) {
    const e = n.e, w = Math.round(n.w / S), h = Math.round(n.h / S);
    if (w < 2 || h < 2) continue;
    let el = null, tint = false, slice = null;
    const common = {};
    for (const k of ['glow', 'line']) if (e[k] !== undefined) common[k] = e[k];
    if (n.type === 'panel' || n.type === 'portrait') {
      el = { type: 'panel', size: [w, h] };
      for (const k of ['fill', 'alpha', 'grad', 'border', 'cut', 'notches', 'accent', 'accentW', 'accentColor', ...Object.keys(common)]) if (e[k] !== undefined) el[k] = e[k];
      const cuts = [].concat(e.cut ?? nd.theme.cut), line = e.line ?? nd.theme.line;
      if (!e.notches?.length) { const c = Math.ceil(Math.max(...cuts.map(Number)) + line + 2); if (c * 2 < Math.min(w, h)) slice = [c, c, c, c]; }
    } else if (n.type === 'frame') { el = { type: 'frame', size: [w, h] }; for (const k of ['corners', 'len', 'color', 'line', 'glow']) if (e[k] !== undefined) el[k] = e[k]; }
    else if (n.type === 'rule') { el = { type: 'rule', size: [w, h] }; for (const k of ['color', 'line', 'dash', 'ends', 'end', 'glow']) if (e[k] !== undefined) el[k] = e[k]; }
    else if (n.type === 'icon') { el = { type: 'icon', icon: e.icon, size: w, color: '#ffffff', glow: false }; if (e.filled) el.filled = true; if (e.line !== undefined) el.line = e.line; tint = true; }
    if (!el) continue;
    if (n.type !== 'panel' && n.type !== 'portrait' && Math.max(w, h) > 640) { skipped.push(n.id); continue; } // a screen-sized frame is cheaper to draw than to store
    const key0 = JSON.stringify(el), found = [...out.values()].find((p) => p.sig === key0);
    if (found) { found.uses.push(n.id); continue; }
    const m = n.type === 'icon' ? 1 : glowMargin(e, nd);
    const key = n.type === 'icon' ? `icon:${e.icon}${e.filled ? ':filled' : ''}:${w}` : `${n.type}:${n.id}`;
    out.set(key, { key, sig: key0, el, w, h, m, slice, tint, uses: [n.id] });
  }
  return [...out.values()];
}

function packShelf(items, maxW = 2048, gut = 2) {
  const list = items.map((p) => ({ p, cw: p.w + 2 * p.m, ch: p.h + 2 * p.m })).sort((a, b) => b.ch - a.ch || b.cw - a.cw);
  let x = 0, y = 0, rowH = 0, W = 0;
  for (const it of list) {
    if (it.cw > maxW) throw new Error(`piece ${it.p.key} is ${it.cw} px wide: wider than the ${maxW} px atlas (make the panel smaller or drop it from the atlas with atlas:false)`);
    if (x + it.cw > maxW) { x = 0; y += rowH + gut; rowH = 0; }
    it.x = x; it.y = y; x += it.cw + gut; rowH = Math.max(rowH, it.ch); W = Math.max(W, x - gut);
  }
  const H = y + rowH;
  return { list, W: Math.max(1, W), H: Math.max(1, H) };
}

export function exportHud(engine, name, doc, a) {
  const nd = normalizeDoc(doc), dir = outDir(engine, a, `hud/${name}`);
  const sizes = a.sizes !== undefined ? (Array.isArray(a.sizes) ? a.sizes : (() => { throw new Error('sizes must be a list of [width, height]'); })()).map((s) => sizeArg(s, null, 'each size')) : [];
  const all = [nd.canvas, ...sizes.filter((s) => s[0] !== nd.canvas[0] || s[1] !== nd.canvas[1])];
  const boxes = {};
  for (const [W, H] of all) {
    const lay = layoutDoc(nd, W, H), S = lay.S;
    boxes[`${W}x${H}`] = Object.fromEntries(lay.all.map((n) => [n.id, [n.x, n.y, n.w, n.h].map((v) => Math.round(v * 10) / 10)]));
    boxes[`${W}x${H}`].$scale = Math.round(S * 1000) / 1000;
  }
  const files = [];
  const write = (f, data) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), data); files.push(f); };
  const layout = {
    version: 1, generator: 'agent-art art_hud', name, canvas: nd.canvas, safe: nd.safe, fit: nd.fit,
    scale: 'S = screen height / canvas height (fit "height"), width / canvas width ("width") or the smaller ("min"); every length in elements is canvas px x S; anchors use the screen safe rectangle',
    theme: nd.theme, data: nd.data, icons: nd.icons, elements: nd.elements, boxes,
    fonts: 'text uses the built-in stroke font unless an element sets font (a CSS family: canvas / DOM only)',
  };
  // Z2 (U2): the transitions, so a game replays them: the keys as written, and every track sampled at 30 per second
  const tl = timelineOf(nd);
  if (tl.tracks.length) {
    const fps = 30, n = Math.max(1, Math.round(tl.duration * fps)) + 1, pal = nd.theme.palette, r3 = (v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : Array.isArray(v) ? v.map(r3) : v);
    layout.timeline = {
      duration: tl.duration, tracks: tl.tracks, easings: EASINGS,
      note: 'keys are [t seconds, value, ease]; the ease shapes the segment that arrives at its key; values hold before the first key and after the last',
      replay: 'drawHud(ctx, layout, {data, time: seconds, loop?: true}) draws the HUD at that time; applyTime(layout, t) returns the plain document at t',
      samples: { fps, frames: n, values: Object.fromEntries(tl.tracks.map((tr) => [`${tr.id}.${tr.prop}`, Array.from({ length: n }, (_, i) => r3(trackValue(tr.keys, i / fps, tr.prop, pal)))])) },
    };
  }
  let atlasInfo = null;
  if (a.atlas !== false) {
    const lay = layoutDoc(nd, nd.canvas[0], nd.canvas[1]);
    const skipped = [], ps = pieces(nd, lay, skipped);
    if (ps.length) {
      const { list, W, H } = packShelf(ps);
      const H4 = Math.ceil(H / 4) * 4;
      if (H4 > 4096) throw new Error(`the atlas would be ${W}x${H4} px: too many static pieces; export with atlas:false or reduce panels`);
      const pix = new Uint8ClampedArray(W * H4 * 4), meta = {}, uses = {};
      for (const it of list) {
        const p = it.p, cw = it.cw, ch = it.ch;
        const pd = { canvas: [cw, ch], safe: [0, 0], theme: nd.theme, icons: nd.icons, elements: [{ ...p.el, id: 'piece', anchor: 'tl', at: [p.m, p.m] }] };
        const r = renderHud(pd, { width: cw, height: ch });
        for (let y = 0; y < ch; y++) pix.set(r.rgba.subarray(y * cw * 4, (y + 1) * cw * 4), ((it.y + y) * W + it.x) * 4);
        meta[p.key] = { x: it.x, y: it.y, w: cw, h: ch, inset: p.m, size: [p.w, p.h], ...(p.slice ? { slice: p.slice } : {}), ...(p.tint ? { tint: true } : {}) };
        for (const id of p.uses) uses[id] = p.key;
      }
      write(`${name}.atlas.png`, encodePNG(W, H4, pix));
      const aj = { version: 1, generator: 'agent-art art_hud', image: `${name}.atlas.png`, size: [W, H4], scale: 'pieces are drawn at canvas px (scale 1); scale them by the HUD scale S', note: 'a piece cell is w x h with the shape starting `inset` px inside; slice (when present) is the 9-slice border from the shape edge; tint:true pieces are white and meant to be tinted', pieces: meta, uses };
      write(`${name}.atlas.json`, JSON.stringify(aj, null, 1));
      layout.atlas = `${name}.atlas.json`;
      atlasInfo = { image: `${name}.atlas.png`, size: `${W}x${H4}`, pieces: list.length, elements_covered: Object.keys(uses).length, ...(skipped.length ? { skipped_large: skipped } : {}) };
    }
  }
  write(`${name}.hud.json`, JSON.stringify(layout, null, 1));
  let runtime = null;
  if (a.runtime !== false) {
    for (const f of RUNTIME_FILES()) write(`hud-runtime/${f}`, fs.readFileSync(path.join(RUNTIME_DIR, f)));
    write(`${name}.demo.html`, `<!doctype html><meta charset="utf-8"><title>${name} HUD</title><body style="margin:0;background:#2b3138;overflow:hidden"><canvas id="c"></canvas><script type="module">\nimport { drawHud } from './hud-runtime/index.js';\nconst doc = await (await fetch('./${name}.hud.json')).json();\nconst c = document.getElementById('c'), ctx = c.getContext('2d');\nfunction frame() { c.width = innerWidth; c.height = innerHeight; drawHud(ctx, doc, { data: {} }); }\naddEventListener('resize', frame); frame();\n</script>\n`);
    runtime = { dir: 'hud-runtime/', entry: 'hud-runtime/index.js', use: "import { drawHud } from './hud-runtime/index.js'; drawHud(canvas.getContext('2d'), layoutJson, { data: liveValues })", demo: `${name}.demo.html (serve the folder over http, e.g. npx serve)` };
  }
  return { name, dir, files, layout: `${name}.hud.json`, sizes: all.map((s) => s.join('x')), ...(atlasInfo ? { atlas: atlasInfo } : { atlas: a.atlas === false ? 'skipped' : 'no static pieces (panels, frames, icons) in this HUD' }), ...(runtime ? { runtime } : {}), next: 'ship the folder: the game reads <name>.hud.json (elements, anchors, bindings, theme, resolved boxes per size); sprite HUDs also load the atlas; canvas HUDs call drawHud from hud-runtime' };
}
