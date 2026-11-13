// HUD runtime layout: document normalising, data binding and anchor layout. All lengths in the
// document are px on the reference canvas (default 1920 x 1080); layout works in device px.
import { measure, wrapText } from './font.js';
import { getPath, isNum } from './util.js';

export const ANCHORS = { tl: [0, 0], t: [0.5, 0], tr: [1, 0], l: [0, 0.5], c: [0.5, 0.5], r: [1, 0.5], bl: [0, 1], b: [0.5, 1], br: [1, 1] };
export const TYPES = ['panel', 'group', 'frame', 'line', 'rule', 'text', 'icon', 'path', 'bar', 'pips', 'counter', 'list', 'portrait', 'compass', 'crosshair'];
export const DEFAULT_THEME = {
  palette: { bg: '#06141a', panel: '#0a2230', line: '#49d6e8', accent: '#ffc247', text: '#e4fbff', dim: '#7fb1bb', good: '#3fd07f', warn: '#ff8a3d', bad: '#ff4d5e' },
  line: 2, cut: 12, glow: 0, panelAlpha: 0.62, pad: 14, text: { size: 24, weight: 'regular', tracking: 0.04 },
};
export const ROW_STEP = 1.5; // line height as a multiple of the cap height

/** Normalise a HUD document: defaults, merged theme, an id on every element. Never mutates. */
export function normalizeDoc(doc = {}) {
  const t = doc.theme || {};
  const theme = { ...DEFAULT_THEME, ...t, palette: { ...DEFAULT_THEME.palette, ...(t.palette || {}) }, text: { ...DEFAULT_THEME.text, ...(t.text || {}) } };
  const canvas = Array.isArray(doc.canvas) && doc.canvas.length === 2 ? doc.canvas.map(Number) : [1920, 1080];
  const safe = isNum(doc.safe) ? [doc.safe, doc.safe] : Array.isArray(doc.safe) && doc.safe.length >= 2 ? doc.safe.slice(0, 2).map(Number) : [64, 36];
  let n = 0;
  const walk = (list, prefix) => (Array.isArray(list) ? list : []).map((e, i) => {
    const id = e && e.id !== undefined ? String(e.id) : `${prefix}${e && e.type ? e.type : 'el'}${++n}`;
    return { ...e, id, ...(e && e.children ? { children: walk(e.children, `${id}.`) } : {}) };
  });
  return { name: doc.name, canvas, safe, fit: doc.fit || 'height', theme, data: doc.data || {}, icons: doc.icons || {}, elements: walk(doc.elements, '') };
}

const FMT = (v, f) => {
  if (f === undefined) return v === undefined || v === null ? '' : typeof v === 'number' ? String(+v.toFixed(2)) : String(v);
  const x = Number(v);
  if (!Number.isFinite(x)) return String(v ?? '');
  if (f === 'int') return String(Math.round(x));
  if (f === 'pct') return `${Math.round(x <= 1 ? x * 100 : x)}%`;
  if (/^pad\d+$/.test(f)) return String(Math.max(0, Math.round(x))).padStart(+f.slice(3), '0');
  if (/^\d+$/.test(f)) return x.toFixed(+f);
  return String(v);
};
/** "{ammo.current}" / "{hp|pct}" / "{kills|pad3}" / "{x|1}" -> text. miss: array that collects unresolved paths. */
export function interp(str, data, miss) {
  return String(str ?? '').replace(/\{([^{}|]+)(?:\|([^{}]+))?\}/g, (m, p, f) => {
    const v = getPath(data, p.trim());
    if (v === undefined) { if (miss && !miss.includes(p.trim())) miss.push(p.trim()); return ''; }
    return FMT(v, f);
  });
}
/** A number from a literal or a data path. */
export function numOf(v, data, miss) {
  if (isNum(v)) return v;
  if (typeof v === 'string') {
    const x = getPath(data, v);
    if (x === undefined) { if (miss && !miss.includes(v)) miss.push(v); return undefined; }
    return Number(x);
  }
  return undefined;
}

const sizeArr = (s) => (isNum(s) ? [s, s] : Array.isArray(s) ? s : null);
const dim = (v, ref, S) => (typeof v === 'string' && v.endsWith('%') ? (parseFloat(v) / 100) * ref : v * S);

export const textSize = (e, theme) => (isNum(e.size) ? e.size : isNum(e.fontSize) ? e.fontSize : theme.text.size);
export const textOpts = (e, theme) => ({ weight: e.weight ?? theme.text.weight, tracking: e.tracking ?? theme.text.tracking, ...((e.case ?? theme.text.case) === 'mixed' ? { mixed: true } : {}) }); // Z2: case:"mixed" draws lower case
/** Items of a list element: its own `items` or the array at `bind`. */
export const listItems = (e, data) => (Array.isArray(e.items) ? e.items : Array.isArray(getPath(data, e.bind)) ? getPath(data, e.bind) : []);

/** Intrinsic size in device px (explicit `size` wins; containers fit their children). */
export function sizeOf(e, ctx, availW, availH) {
  const { S, theme, data } = ctx;
  const bx = e.box !== undefined ? e.box : e.type === 'text' || e.type === 'counter' ? undefined : e.size; // text / counter: size is the font size, box the optional frame
  const ex = bx !== undefined ? sizeArr(bx) : null;
  const ownW = ex && ex[0] !== undefined && ex[0] !== 'fill' && ex[0] !== 'auto' ? dim(ex[0], availW, S) : null;
  const ownH = ex && ex[1] !== undefined && ex[1] !== 'fill' && ex[1] !== 'auto' ? dim(ex[1], availH, S) : null;
  let w = ownW, h = ownH;
  const t = e.type;
  const fillW = ex && ex[0] === 'fill' ? availW : null, fillH = ex && ex[1] === 'fill' ? availH : null;
  if (w === null && fillW !== null) w = fillW;
  if (h === null && fillH !== null) h = fillH;
  if (w !== null && h !== null) return [w, h];
  let iw = 0, ih = 0;
  if (t === 'text') {
    const sz = textSize(e, theme) * S, str = interp(e.text ?? '', data);
    if (w !== null || e.wrap) { const bw = w ?? availW; const lines = wrapText(str, sz, bw, textOpts(e, theme)); iw = bw; ih = sz + (lines.length - 1) * sz * ROW_STEP; } else { const lines = str.split('\n'); iw = Math.max(...lines.map((l) => measure(l, sz, textOpts(e, theme)))); ih = sz + (lines.length - 1) * sz * ROW_STEP; }
  } else if (t === 'counter') {
    const sz = textSize(e, theme) * S, n = e.digits ?? 3, u = sz / 6, adv = 5.5 * u + (e.tracking ?? 0.02) * sz;
    iw = n * adv - 1.5 * u; ih = sz;
    if (e.suffix) iw += measure(interp(e.suffix, data), sz * 0.45, {}) + sz * 0.3;
  } else if (t === 'icon') { iw = ih = (isNum(e.size) ? e.size : 28) * S; }
  else if (t === 'bar') { iw = 220 * S; ih = (e.vertical || e.dir === 'bt' || e.dir === 'tb' ? 220 : 18) * S; if (e.vertical || e.dir === 'bt' || e.dir === 'tb') { iw = 18 * S; } }
  else if (t === 'pips') { const [pw, ph] = sizeArr(e.pip) || [8, 22]; const n = numOf(e.count, data) ?? 10, rows = e.rows ?? 1, cols = Math.ceil(n / rows); iw = cols * pw * S + (cols - 1) * (e.gap ?? 4) * S; ih = rows * ph * S + (rows - 1) * (e.gap ?? 4) * S; }
  else if (t === 'list') {
    const sz = (e.rowSize ?? theme.text.size * 0.85) * S, rh = (e.rowH ?? (e.rowSize ?? theme.text.size * 0.85) * 2) * S;
    const bw = w ?? availW, tw = bw - (e.iconW ?? sz * 2.2) - 12 * S;
    ih = e.title ? (e.titleSize ?? theme.text.size) * S * 2.1 : 0;
    for (const it of listItems(e, data)) { const n = wrapText(interp(it.text ?? '', data), sz, tw, textOpts(e, theme)).length; ih += rh + (n - 1) * sz * ROW_STEP; }
    iw = bw;
  } else if (t === 'portrait') { iw = 260 * S; ih = 300 * S; }
  else if (t === 'compass') { iw = 640 * S; ih = 48 * S; }
  else if (t === 'crosshair') { iw = ih = ((isNum(e.size) ? e.size : 48) + 8) * S; }
  else if (t === 'rule') { iw = availW; ih = (e.line ?? theme.line) * S * 2; }
  else if (t === 'line' || t === 'path') { const pts = (e.points || []).flat ? e.points : []; const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]); iw = (xs.length ? Math.max(...xs) : 24) * S; ih = (ys.length ? Math.max(...ys) : 24) * S; }
  else if (t === 'frame') { iw = availW; ih = availH; }
  else if (t === 'panel' || t === 'group') {
    const pad = (t === 'panel' ? e.pad ?? theme.pad : e.pad ?? 0) * S;
    const kids = e.children || [];
    if (e.stack) {
      const gap = (e.gap ?? 8) * S, horiz = e.stack === 'h';
      let main = 0, cross = 0;
      for (const k of kids) { const [kw, kh] = sizeOf(k, ctx, horiz ? availW : Math.max(0, (w ?? availW) - 2 * pad), horiz ? Math.max(0, (h ?? availH) - 2 * pad) : availH); main += (horiz ? kw : kh) + gap; cross = Math.max(cross, horiz ? kh : kw); }
      main = Math.max(0, main - gap);
      iw = (horiz ? main : cross) + 2 * pad; ih = (horiz ? cross : main) + 2 * pad;
    } else {
      for (const k of kids) { const [kw, kh] = sizeOf(k, ctx, availW, availH); iw = Math.max(iw, kw + 2 * pad); ih = Math.max(ih, kh + 2 * pad); }
      if (!kids.length) { iw = (t === 'panel' ? 200 : 0) * S; ih = (t === 'panel' ? 100 : 0) * S; }
    }
  }
  return [w ?? iw, h ?? ih];
}

/** Place one element: rect {x, y, w, h} in device px inside container c (anchor + inward `at`). */
const ex0 = (e) => { const b = e.box ?? (e.type === 'text' || e.type === 'counter' ? undefined : e.size); return Array.isArray(b) ? b[0] !== undefined && b[0] !== 'fill' : isNum(b); };
export function placeRect(e, c, w, h, S) {
  const a = ANCHORS[e.anchor] || ANCHORS.tl, p = ANCHORS[e.pivot] || a;
  const at = Array.isArray(e.at) ? e.at : [0, 0];
  const dx = (a[0] === 1 ? -1 : 1) * (at[0] || 0) * S, dy = (a[1] === 1 ? -1 : 1) * (at[1] || 0) * S;
  return { x: c.x + a[0] * c.w + dx - p[0] * w, y: c.y + a[1] * c.h + dy - p[1] * h, w, h };
}

/**
 * Lay out a document at W x H. Returns {S, screen, safe, tree, all}: tree = [{e, id, type, x, y, w, h, kids, inner, parent}].
 * Scale S: height (default) = H / refH, width = W / refW, min = the smaller.
 */
export function layoutDoc(nd, W, H, data = nd.data) {
  const [rw, rh] = nd.canvas;
  const S = nd.fit === 'width' ? W / rw : nd.fit === 'min' ? Math.min(W / rw, H / rh) : H / rh;
  const ctx = { S, theme: nd.theme, data };
  const sx = Math.min(nd.safe[0] * S, W / 3), sy = Math.min(nd.safe[1] * S, H / 3);
  const safe = { x: sx, y: sy, w: W - 2 * sx, h: H - 2 * sy };
  const all = [];
  const place = (list, c, parent) => {
    const out = [];
    let cur = 0;
    const stack = parent && parent.e.stack, horiz = stack === 'h', gap = ((parent && parent.e.gap) ?? 8) * S;
    for (const e of list) {
      if (!e || e.hidden || e.visible === false) continue;
      const [w, h] = sizeOf(e, ctx, stack && !horiz ? c.w : c.w, c.h);
      let r;
      if (stack) {
        const kw = horiz ? w : (ex0(e) ? w : c.w), kh = h;
        r = { x: c.x + (horiz ? cur : 0) + (e.at?.[0] || 0) * S, y: c.y + (horiz ? 0 : cur) + (e.at?.[1] || 0) * S, w: kw, h: kh };
        cur += (horiz ? kw : kh) + gap;
      } else r = placeRect(e, c, w, h, S);
      const node = { e, id: e.id, type: e.type, ...r, parent, kids: [] };
      const pad = (e.type === 'panel' ? e.pad ?? nd.theme.pad : e.pad ?? 0) * S;
      node.inner = { x: r.x + pad, y: r.y + pad, w: Math.max(0, r.w - 2 * pad), h: Math.max(0, r.h - 2 * pad) };
      all.push(node);
      if (e.children && e.children.length) node.kids = place(e.children, node.inner, node);
      out.push(node);
    }
    return out;
  };
  const tree = place(nd.elements, safe, null);
  return { S, W, H, screen: { x: 0, y: 0, w: W, h: H }, safe, tree, all };
}
