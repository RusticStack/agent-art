// art_hud engine ops (hud_<action>): HUD documents stored as JSON under <home>/huds. The renderer,
// checker, exporter and composition guide live in their own files; this file is the op layer.
import fs from 'node:fs';
import path from 'node:path';
import { encodePNG } from '../png.js';
import { READ_ONLY, EXPORTS } from '../activity.js';
import { checkName } from '../util.js';
import { renderHud, downscale, gradientBackdrop, coverFit } from './raster.js';
import { checkHud } from './check.js';
import { validateDoc, validateElement, DOC_KEYS } from './schema.js';
import { normalizeDoc, layoutDoc, DEFAULT_THEME, TYPES, ANCHORS } from './runtime/layout.js';
import { mergeData } from './runtime/build.js';
import { ICON_NAMES } from './runtime/icons.js';
import { sizeArg, loadImage, outDir } from './io.js';
import { exportHud } from './export.js';
import { guideHud, guideModel } from './guide.js';
import { insets4 } from './runtime/fx.js';
import { timelineOf } from './runtime/anim.js';
import { COVERAGE } from './runtime/font.js';

export const HUD_ACTIONS = ['set', 'put', 'remove', 'get', 'list', 'check', 'render', 'export', 'guide'];
for (const a of ['get', 'list', 'check', 'guide']) READ_ONLY.add(`hud_${a}`);
for (const a of ['render', 'export', 'guide']) EXPORTS.add(`hud_${a}`);

export const ARGS = { // every argument of each action (T2 U1: all are declared in the art_hud schema)
  set: ['name', 'canvas', 'safe', 'fit', 'theme', 'data', 'icons', 'elements', 'replace'],
  put: ['name', 'element', 'elements', 'parent', 'before'],
  remove: ['name', 'id', 'ids', 'all'],
  get: ['name', 'id', 'boxes', 'size'],
  list: [],
  check: ['name', 'size', 'data', 'over'],
  render: ['name', 'size', 'sizes', 'scale', 'over', 'bg', 'data', 'debug', 'out'],
  export: ['name', 'out', 'sizes', 'atlas', 'runtime'],
  guide: ['name', 'size', 'layer', 'place', 'sight', 'weapon_box', 'reticle', 'over', 'out', 'data'],
};
/** Z2: arguments added later (kept apart so the earlier lists read the same): t = time(s), model = the guide renders it. */
export const ARGS_Z2 = { render: ['t'], guide: ['model', 't'] };
function strict(a, action) {
  const more = ARGS_Z2[action] || [];
  for (const k of Object.keys(a)) if (k !== 'action' && a[k] !== undefined && !ARGS[action].includes(k) && !more.includes(k)) throw new Error(`art_hud ${action}: unknown argument "${k}" (${action} takes: ${ARGS[action].join(', ') || 'nothing'};${more.length ? ` also ${more.join(', ')};` : ''} art_help {topic:"hud"})`);
}

// ---- store ----
const dir = (engine) => path.join(engine.home, 'huds');
function store(engine) {
  if (engine.huds) return engine.huds;
  engine.huds = new Map();
  fs.mkdirSync(dir(engine), { recursive: true });
  for (const f of fs.readdirSync(dir(engine))) {
    if (!f.endsWith('.json')) continue;
    try { engine.huds.set(f.slice(0, -5), JSON.parse(fs.readFileSync(path.join(dir(engine), f), 'utf8'))); } catch (e) { process.stderr.write(`[agent-art] could not load HUD ${f}: ${e.message}\n`); }
  }
  return engine.huds;
}
function save(engine, name, doc) {
  const file = path.join(dir(engine), `${name}.json`);
  fs.mkdirSync(dir(engine), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(doc, null, 1));
  fs.renameSync(`${file}.tmp`, file);
  store(engine).set(name, doc);
}
function need(engine, name) {
  if (!name) throw new Error('art_hud needs name (the HUD to work on; art_hud list shows them)');
  checkName(name, 'hud');
  const d = store(engine).get(name);
  if (!d) throw new Error(`No HUD "${name}". Existing: ${[...store(engine).keys()].join(', ') || '(none)'}. Create one: art_hud {action:"set", name:"${name}", elements:[...]}`);
  return d;
}

// ---- helpers shared with export / guide ----
/** PNG image of straight-alpha RGBA, composited over the neutral backdrop for a reply preview. */
function previewImage(rgba, w, h, maxW, flat) {
  const d = downscale(rgba, w, h, maxW);
  if (flat) return { width: d.width, height: d.height, data: d.data };
  const bg = gradientBackdrop(d.width, d.height), out = new Uint8ClampedArray(bg);
  for (let i = 0; i < out.length; i += 4) { const a = d.data[i + 3] / 255; if (!a) continue; for (let c = 0; c < 3; c++) out[i + c] = d.data[i + c] * a + out[i + c] * (1 - a); }
  return { width: d.width, height: d.height, data: out };
}
const stack = (imgs) => {
  const W = Math.max(...imgs.map((i) => i.width)), H = imgs.reduce((s, i) => s + i.height + 6, -6), out = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < out.length; i += 4) out.set([20, 22, 26, 255], i);
  let y = 0;
  for (const im of imgs) { for (let r = 0; r < im.height; r++) out.set(im.data.subarray(r * im.width * 4, (r + 1) * im.width * 4), ((y + r) * W) * 4); y += im.height + 6; }
  return { width: W, height: H, data: out };
};
const names = (list) => list.slice(0, 30).join(', ') + (list.length > 30 ? ', ...' : '');
const idsOf = (els, out = []) => { for (const e of els || []) { out.push(e.id); idsOf(e.children, out); } return out; };

/** Backdrop (RGBA W*H*4) for a render / check: over image, or flat colour, or none. */
function backdropFor(engine, a, W, H) {
  if (a.over) return coverFit(loadImage(engine, a.over, 'over'), W, H);
  if (a.bg === 'gradient') return gradientBackdrop(W, H);
  if (typeof a.bg === 'string' && a.bg !== 'transparent') { const m = /^#([0-9a-f]{6})$/i.exec(a.bg); if (!m) throw new Error('bg must be "transparent" (default), "gradient" or "#rrggbb"'); const o = new Uint8ClampedArray(W * H * 4); for (let i = 0; i < o.length; i += 4) o.set([parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4), 16), 255], i); return o; }
  return null;
}
/** Portrait images used by the document, loaded. */
export function imagesFor(engine, docs, notes) {
  const images = {};
  const walk = (els) => { for (const e of els || []) {
    if (e.type === 'portrait' && e.image && !images[e.image]) { try { images[e.image] = loadImage(engine, e.image, `portrait image of "${e.id ?? 'portrait'}"`); } catch (err) { notes.push(err.message); } }
    if (e.type === 'panel' && e.slice && e.slice.image && !images[e.slice.image]) { // Z2 (U4): nine-slice source
      try {
        const im = loadImage(engine, e.slice.image, `slice image of "${e.id ?? 'panel'}"`), ins = insets4(e.slice.insets ?? 0);
        if (ins[0] + ins[2] >= im.height || ins[1] + ins[3] >= im.width) notes.push(`slice insets of "${e.id ?? 'panel'}" (${ins.join(', ')}) leave no middle in the ${im.width}x${im.height} image: use insets smaller than half the image`);
        images[e.slice.image] = im;
      } catch (err) { notes.push(err.message); }
    }
    walk(e.children);
  } };
  walk(docs);
  return images;
}

export const HUD_OPS = {
  /** art_hud set {name, canvas?, safe?, fit?, theme?, data?, icons?, elements?, replace?} */
  hud_set(a, source) {
    strict(a, 'set');
    if (!a.name) throw new Error('art_hud set needs name');
    checkName(a.name, 'hud');
    const had = store(this).get(a.name);
    const base = had && !a.replace ? had : {};
    const next = { ...base };
    for (const k of DOC_KEYS) { if (k === 'name' || a[k] === undefined) continue; next[k] = a[k]; }
    if (a.theme && base.theme) next.theme = { ...base.theme, ...a.theme, palette: { ...(base.theme.palette || {}), ...(a.theme.palette || {}) }, text: { ...(base.theme.text || {}), ...(a.theme.text || {}) } };
    if (a.data && base.data) next.data = mergeData(base.data, a.data);
    if (!next.elements) next.elements = [];
    next.name = a.name;
    validateDoc(next);
    const nd = normalizeDoc(next);
    next.elements = nd.elements.length ? next.elements : [];
    save(this, a.name, next);
    this.emit?.('event', { type: 'hud', hud: a.name, source, label: had ? 'hud updated' : 'hud created', ts: Date.now() });
    const ids = idsOf(nd.elements);
    return { name: a.name, created: !had, canvas: nd.canvas, elements: ids.length, ids: ids.slice(0, 40), next: `art_hud check {name:"${a.name}"} then art_hud render {name:"${a.name}"}${ids.length ? '' : ' (no elements yet: add them with art_hud put {name, elements:[...]})'}` };
  },

  /** art_hud put {name, element | elements, parent?, before?}: add or replace elements by id */
  hud_put(a, source) {
    strict(a, 'put');
    const doc = need(this, a.name);
    const list = a.elements ?? (a.element ? [a.element] : null);
    if (!Array.isArray(list) || !list.length) throw new Error('art_hud put needs element:{...} or elements:[{...}] (each {type, id?, anchor?, at?, size?, ...}; art_help {topic:"hud"})');
    const pal = { ...DEFAULT_THEME.palette, ...(doc.theme?.palette || {}) };
    list.forEach((e, i) => validateElement(e, `elements[${i}]`, pal));
    const next = { ...doc, elements: structuredClone(doc.elements || []) };
    const findIn = (els, id) => { for (let i = 0; i < els.length; i++) { if (els[i].id === id) return { els, i }; const r = els[i].children && findIn(els[i].children, id); if (r) return r; } return null; };
    let target = next.elements;
    if (a.parent !== undefined) {
      const p = findIn(next.elements, a.parent);
      if (!p) throw new Error(`no element "${a.parent}" to put into (ids: ${names(idsOf(doc.elements))})`);
      const pe = p.els[p.i];
      if (!['panel', 'group'].includes(pe.type)) throw new Error(`"${a.parent}" is a ${pe.type}: only panel and group hold children`);
      pe.children = pe.children || []; target = pe.children;
    }
    const added = [], replaced = [];
    for (const e of structuredClone(list)) {
      const hit = e.id !== undefined ? findIn(next.elements, e.id) : null;
      if (hit) { hit.els[hit.i] = e; replaced.push(e.id); continue; }
      const at = a.before !== undefined ? target.findIndex((x) => x.id === a.before) : -1;
      if (a.before !== undefined && at < 0) throw new Error(`no element "${a.before}" at this level to put before (ids here: ${names(target.map((x) => x.id))})`);
      if (at >= 0) target.splice(at, 0, e); else target.push(e);
      added.push(e.id ?? e.type);
    }
    validateDoc(next);
    save(this, a.name, next);
    this.emit?.('event', { type: 'hud', hud: a.name, source, label: 'hud put', ts: Date.now() });
    const ids = idsOf(normalizeDoc(next).elements);
    return { name: a.name, added, replaced, elements: ids.length, ids: ids.slice(0, 40), next: `art_hud check {name:"${a.name}"}` };
  },

  /** art_hud remove {name, id | ids | all:true} */
  hud_remove(a, source) {
    strict(a, 'remove');
    const doc = need(this, a.name);
    if (a.all) { fs.rmSync(path.join(dir(this), `${a.name}.json`), { force: true }); store(this).delete(a.name); return { name: a.name, removed: 'the whole HUD', next: 'art_hud list' }; }
    const ids = a.ids ?? (a.id !== undefined ? [a.id] : null);
    if (!Array.isArray(ids) || !ids.length) throw new Error('art_hud remove needs id:"<element id>" or ids:[...] (all:true deletes the whole HUD)');
    const next = { ...doc, elements: structuredClone(doc.elements || []) };
    const gone = [];
    const strip = (els) => els.filter((e) => { if (ids.includes(e.id)) { gone.push(e.id); return false; } if (e.children) e.children = strip(e.children); return true; });
    next.elements = strip(next.elements);
    const miss = ids.filter((i) => !gone.includes(i));
    if (miss.length) throw new Error(`no element ${miss.map((m) => JSON.stringify(m)).join(', ')} in "${a.name}" (ids: ${names(idsOf(doc.elements))})`);
    save(this, a.name, next);
    this.emit?.('event', { type: 'hud', hud: a.name, source, label: 'hud remove', ts: Date.now() });
    return { name: a.name, removed: gone, elements: idsOf(next.elements).length, next: `art_hud check {name:"${a.name}"}` };
  },

  /** art_hud get {name, id?, boxes?, size?} */
  hud_get(a) {
    strict(a, 'get');
    const doc = need(this, a.name);
    const nd = normalizeDoc(doc);
    let hud = doc;
    if (a.id !== undefined) {
      const find = (els) => { for (const e of els) { if (e.id === a.id) return e; const r = e.children && find(e.children); if (r) return r; } return null; };
      hud = find(nd.elements);
      if (!hud) throw new Error(`no element "${a.id}" in "${a.name}" (ids: ${names(idsOf(nd.elements))})`);
    }
    const out = { name: a.name, [a.id !== undefined ? 'element' : 'hud']: hud };
    if (a.boxes || a.size) {
      const [W, H] = sizeArg(a.size, nd.canvas), lay = layoutDoc(nd, W, H), S = lay.S;
      out.boxes = Object.fromEntries(lay.all.map((n) => [n.id, [n.x, n.y, n.w, n.h].map((v) => Math.round((v / S) * 10) / 10)]));
      out.boxes_note = `[x, y, w, h] in reference px (scale 1 = ${nd.canvas[0]}x${nd.canvas[1]}) as laid out for ${W}x${H}`;
    }
    return out;
  },

  hud_list(a) {
    strict(a, 'list');
    const huds = [...store(this).entries()].map(([name, d]) => ({ name, canvas: d.canvas || [1920, 1080], elements: idsOf(normalizeDoc(d).elements).length }));
    return { huds, types: TYPES, icons: ICON_NAMES, anchors: Object.keys(ANCHORS), theme_defaults: DEFAULT_THEME, next: huds.length ? 'art_hud get {name} / check / render' : 'art_hud {action:"set", name, elements:[...]} makes one (art_help {topic:"hud"} has an example)' };
  },

  /** art_hud check {name, size?, data?, over?} */
  hud_check(a) {
    strict(a, 'check');
    const doc = need(this, a.name), nd = normalizeDoc(doc);
    const [W, H] = sizeArg(a.size, nd.canvas);
    const r = checkHud(doc, { width: W, height: H, data: a.data, backdrop: a.over ? coverFit(loadImage(this, a.over, 'over'), W, H) : null });
    const notes = [];
    imagesFor(this, nd.elements, notes);
    const lines = r.findings.slice(0, 30).map((f) => `${f.sev} ${f.kind}${f.id ? ` [${f.id}]` : ''}: ${f.msg}.${f.fix ? ` Fix: ${f.fix}.` : ''}`);
    for (const n of notes) lines.push(`warn image: ${n}`);
    const { r: _r, ...rest } = r;
    return { name: a.name, ...rest, findings: lines, more: r.findings.length > 30 ? r.findings.length - 30 : undefined, verdict: r.errors ? 'fix_errors' : r.warnings || notes.length ? 'fix_warnings' : 'clean', next: r.ok && !notes.length ? `art_hud render {name:"${a.name}"} to look at it, art_hud export {name:"${a.name}"} to ship it` : 'fix the findings (art_hud put replaces an element by id; remove deletes), then check again' };
  },

  /** art_hud render {name, size?, sizes?, scale?, over?, bg?, data?, debug?, out?} */
  hud_render(a) {
    strict(a, 'render');
    const doc = need(this, a.name), nd = normalizeDoc(doc);
    let sizes = a.sizes !== undefined ? a.sizes : [a.size ?? nd.canvas];
    if (!Array.isArray(sizes) || !sizes.length || sizes.length > 6) throw new Error('sizes must be a list of 1-6 [width, height] pairs, e.g. [[1280,720],[1920,1080],[2560,1080]]');
    if (a.sizes !== undefined && a.size !== undefined) throw new Error('give size or sizes, not both');
    sizes = sizes.map((s) => sizeArg(s, null, 'each size'));
    if (a.scale !== undefined) { if (!(a.scale > 0 && a.scale <= 4)) throw new Error('scale must be 0-4 (a multiplier of the HUD canvas size; size overrides it)'); if (a.size === undefined && a.sizes === undefined) sizes = [nd.canvas.map((v) => Math.round(v * a.scale))]; }
    const dirp = outDir(this, a), notes = [];
    const images = imagesFor(this, nd.elements, notes);
    const files = [], previews = [];
    let last;
    // Z2 (U2): t = a time in seconds, or a list of times (frames + one strip per size); without t the layout is drawn as written
    const tl = timelineOf(nd);
    let times = [undefined];
    if (a.t !== undefined) {
      times = Array.isArray(a.t) ? a.t : [a.t];
      if (!times.length || times.length > 24 || !times.every((t) => typeof t === 'number' && Number.isFinite(t) && t >= 0)) throw new Error('t must be a time in seconds or a list of 1-24 times, e.g. t:0.2 or t:[0, 0.15, 0.3] (elements move by their anim keys)');
      if (!tl.tracks.length) notes.push('t was given but no element has anim: every frame is the same (add anim:{opacity:[[0,0],[0.3,1,"ease_out"]]} to an element)');
    }
    const tag = (t) => (t === undefined ? '' : `_t${String(Math.round(t * 1000)).padStart(4, '0')}`);
    for (const [W, H] of sizes) {
      const bg = backdropFor(this, a, W, H), frames = [];
      for (const t of times) {
        const r = renderHud(doc, { width: W, height: H, data: a.data, background: bg, images, debug: !!a.debug, ...(t !== undefined ? { time: t } : {}) });
        const f = `${a.name}_${W}x${H}${a.debug ? '_debug' : ''}${tag(t)}.png`;
        fs.writeFileSync(path.join(dirp, f), encodePNG(W, H, r.rgba));
        files.push(f); frames.push(r.rgba);
        if (times.length === 1) previews.push(previewImage(r.rgba, W, H, sizes.length > 1 ? 640 : 1280, !!bg));
        last = r;
      }
      if (times.length > 1) { // strip: the frames left to right, in time order
        const strip = new Uint8ClampedArray(W * times.length * H * 4);
        frames.forEach((fr, i) => { for (let y = 0; y < H; y++) strip.set(fr.subarray(y * W * 4, (y + 1) * W * 4), (y * W * times.length + i * W) * 4); });
        const f = `${a.name}_${W}x${H}_strip.png`;
        fs.writeFileSync(path.join(dirp, f), encodePNG(W * times.length, H, strip));
        files.push(f);
        previews.push(previewImage(strip, W * times.length, H, 1600, !!bg));
      }
    }
    const pv = previews.length > 1 ? stack(previews) : previews[0];
    const rep = last.report;
    const warn = [...notes];
    if (rep.missing.length) warn.push(`unresolved bindings: ${rep.missing.join(', ')} (add data.<path>)`);
    if (rep.unknownIcons.length) warn.push(`unknown icons: ${rep.unknownIcons.join(', ')}`);
    if (rep.unsupported.length) warn.push(`characters the built-in font cannot draw (shown as boxes): ${rep.unsupported.join(' ')} (${COVERAGE.slice(COVERAGE.indexOf('not covered'))}; those need font:"<CSS family>" in a canvas / DOM renderer)`);
    const caseHint = nd.theme.text.case !== 'mixed' && rep.texts.some((t) => !t.css && /\p{Ll}/u.test(t.text)) && !JSON.stringify(doc.elements || []).includes('"case"');
    return { name: a.name, dir: dirp, files, sizes: sizes.map((s) => s.join('x')), ...(caseHint ? { hint: 'lower-case letters are drawn as capitals: theme:{text:{case:"mixed"}} draws mixed case' } : {}),...(a.t !== undefined ? { t: times, timeline: { duration_s: tl.duration, tracks: tl.tracks.length } } : {}), transparent: !a.over && (!a.bg || a.bg === 'transparent'), ...(warn.length ? { warnings: warn } : {}), note: !a.over && (!a.bg || a.bg === 'transparent') ? 'the PNG files are transparent; the image below is shown over a neutral gradient' : undefined, image: encodePNG(pv.width, pv.height, pv.data), next: `art_hud check {name:"${a.name}"} for overlap / overflow / contrast findings; art_hud export {name:"${a.name}"} to ship` };
  },

  /** art_hud export {name, out?, sizes?, atlas?, runtime?} */
  hud_export(a) {
    strict(a, 'export');
    const doc = need(this, a.name);
    return exportHud(this, a.name, doc, a);
  },

  /** art_hud guide {name?, size?, layer?, place?, sight?, weapon_box?, over?, out?, data?} */
  hud_guide(a) {
    strict(a, 'guide');
    const doc = a.name ? need(this, a.name) : null;
    if (a.model !== undefined) return guideModel(this, doc, a); // Z2 (U6): the guide renders the model itself (a promise when the three.js preview draws it)
    return guideHud(this, doc, a);
  },
};
