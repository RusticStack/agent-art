// HUD runtime: turns a laid-out document into a display list (plain data: fill / stroke / image / ctext
// primitives in device px). The Node PNG renderer and the canvas renderer both draw this same list.
import { parseColor, mulAlpha, panelOutline, clipRect, dashes, ellipse, rectPoly, aboutMatrix, mmul, apply, IDENT, isIdent, clamp, isNum, getPath } from './util.js';
import { layoutLine, measure, wrapText, weightOf, unsupported } from './font.js';
import { iconShapes } from './icons.js';
import { normalizeDoc, layoutDoc, interp, numOf, textSize, textOpts, listItems, ROW_STEP, DEFAULT_THEME } from './layout.js';
import { applyTime } from './anim.js';
import { tiltProjection, strokeLoops, insets4 } from './fx.js';

const sizeArr = (s, d) => (isNum(s) ? [s, s] : Array.isArray(s) ? s : d);
const cutArr = (c, S) => (Array.isArray(c) ? c.map((v) => v * S) : (c || 0) * S);

/** Deep-merge `over` into `base` for data (objects merge, everything else replaces). */
export function mergeData(base, over) {
  if (!over) return base;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = v && typeof v === 'object' && !Array.isArray(v) && base && typeof base[k] === 'object' && !Array.isArray(base[k]) ? mergeData(base[k], v) : v;
  return out;
}

/**
 * Build the display list. opts: {width, height (default the reference canvas), data (overrides the document's sample data),
 * cssFonts (draw elements that name a CSS `font` with it; default true), debug (boxes + ids), time (seconds: elements with
 * anim are drawn as they stand at that time; loop: true wraps it over the timeline)}.
 * Returns {dl, layout, nd, W, H, report:{texts, missing, unsupported, unknownIcons, unknownTypes, images}}.
 */
export function buildHud(doc, opts = {}) {
  if (opts.time !== undefined && opts.time !== null) doc = applyTime(doc, Number(opts.time) || 0, { loop: !!opts.loop, palette: { ...DEFAULT_THEME.palette, ...((doc.theme && doc.theme.palette) || {}) } });
  const nd = normalizeDoc(doc);
  const W = Math.round(opts.width || nd.canvas[0]), H = Math.round(opts.height || nd.canvas[1]);
  const data = mergeData(nd.data, opts.data);
  const layout = layoutDoc(nd, W, H, data);
  const report = { texts: [], missing: [], unsupported: [], unknownIcons: [], unknownTypes: [], images: [], icons: [] };
  const ctx = { nd, S: layout.S, theme: nd.theme, pal: nd.theme.palette, data, dl: [], m: IDENT, alpha: 1, report, cssFonts: opts.cssFonts !== false, W, H };
  for (const n of layout.tree) drawNode(ctx, n);
  if (opts.debug) debugOverlay(ctx, layout);
  return { dl: ctx.dl, layout, nd, W, H, data, report };
}

// ---- primitive emitters ----
const col = (ctx, v, fb) => {
  const c = parseColor(v === undefined || v === null ? fb : v, ctx.pal) || parseColor(fb, ctx.pal) || [255, 0, 255, 1];
  return ctx.alpha === 1 ? c : mulAlpha(c, ctx.alpha);
};
const tp = (ctx, pts) => { const q = isIdent(ctx.m) ? pts : pts.map(([x, y]) => apply(ctx.m, x, y)); return ctx.proj ? q.map(ctx.proj) : q; };
const flat = (ctx) => isIdent(ctx.m) && !ctx.proj;
const glowOf = (ctx, e) => { const g = e.glow === false ? 0 : e.glow ?? ctx.theme.glow; return g ? { r: g * 12 * ctx.S, a: Math.min(1, 0.3 + g * 0.5) } : undefined; };
function fill(ctx, loops, c, o = {}) {
  if (!c[3]) return;
  const p = { t: 'fill', loops: loops.map((l) => tp(ctx, l)), c };
  if (o.rule === 'evenodd') p.rule = 'evenodd';
  if (o.grad) p.grad = o.grad;
  if (o.glow) p.glow = o.glow;
  if (o.clip && flat(ctx)) p.clip = o.clip;
  ctx.dl.push(p);
}
function stroke(ctx, paths, c, w, o = {}) {
  if (!c[3] || !paths.length || w <= 0) return;
  if (ctx.proj) { // under a tilt a stroke is its outline, projected: the line weight follows the perspective
    const m = ctx.m, loops = paths.flatMap((q) => strokeLoops({ pts: isIdent(m) ? q.pts : q.pts.map(([x, y]) => apply(m, x, y)), closed: !!q.closed }, w, o.join || 'miter', o.cap || 'butt')).map((l) => l.map(ctx.proj));
    if (!loops.length) return;
    const f = { t: 'fill', loops, c };
    if (o.glow) f.glow = o.glow;
    ctx.dl.push(f);
    return;
  }
  const p = { t: 'stroke', paths: paths.map((q) => ({ pts: tp(ctx, q.pts), closed: !!q.closed })), w, c, join: o.join || 'miter', cap: o.cap || 'butt' };
  if (o.glow) p.glow = o.glow;
  if (o.clip && flat(ctx)) p.clip = o.clip;
  ctx.dl.push(p);
}
const line = (pts, closed = false) => ({ pts, closed });

// ---- text ----
function drawText(ctx, e, str, box, o = {}) {
  const { S, theme } = ctx;
  let sz = (o.size ?? textSize(e, theme)) * S;
  const to = { ...textOpts(e, theme), ...(o.mono ? { mono: true } : {}) };
  if (o.tracking !== undefined) to.tracking = o.tracking;
  const orig = sz;
  const wrap = o.wrap ?? e.wrap;
  let lines = String(str).split('\n');
  if (wrap) lines = wrapText(str, sz, box.w, to);
  else if (e.fit === 'shrink') while (sz > orig * 0.5 && Math.max(...lines.map((l) => measure(l, sz, to))) > box.w) sz *= 0.94;
  const step = sz * ROW_STEP, blockH = sz + (lines.length - 1) * step;
  const widths = lines.map((l) => measure(l, sz, to));
  const lw = Math.max(0, ...widths);
  const color = col(ctx, o.color ?? e.color, '$text');
  const align = o.align ?? e.align ?? 'left', valign = o.valign ?? e.valign ?? 'top';
  const y0 = valign === 'middle' ? box.y + (box.h - blockH) / 2 : valign === 'bottom' ? box.y + box.h - blockH : box.y;
  const css = ctx.cssFonts && e.font;
  const clip = e.fit === 'clip' ? [box.x, box.y, box.x + box.w, box.y + box.h] : undefined;
  const strokes = [], dots = [];
  lines.forEach((l, i) => {
    const x0 = align === 'center' ? box.x + (box.w - widths[i]) / 2 : align === 'right' ? box.x + box.w - widths[i] : box.x;
    if (css) { ctx.dl.push({ t: 'ctext', str: l, x: x0, y: y0 + i * step + sz, size: sz * 1.4, font: e.font, weight: e.weight === 'bold' || e.weight === 'black' ? 'bold' : 'normal', c: color }); return; }
    const L = layoutLine(l, sz, to);
    for (const pl of L.lines) strokes.push(line(pl.map(([x, y]) => [x0 + x, y0 + i * step + y])));
    for (const [dx, dy, s] of L.dots) dots.push(rectPoly(x0 + dx - s / 2, y0 + i * step + dy - s / 2, s, s));
  });
  const gl = o.glow === false ? undefined : glowOf(ctx, e);
  if (strokes.length) stroke(ctx, strokes, color, sz * weightOf(e.weight ?? theme.text.weight), { glow: gl, clip });
  if (dots.length) fill(ctx, dots, color, { glow: gl, clip });
  for (const c of unsupported(str, !!to.mixed)) if (!css && !ctx.report.unsupported.includes(c)) ctx.report.unsupported.push(c);
  ctx.report.texts.push({ id: e.id, text: String(str), size: sz / S, ref: orig / S, weight: e.weight ?? theme.text.weight, w: lw, h: blockH, boxW: box.w, boxH: box.h, lines: lines.length, wrapped: !!wrap, shrunk: sz < orig - 0.01, decor: !!o.decor, x: box.x, y: y0, color, css: !!css });
  return { w: lw, h: blockH, lines: lines.length };
}

// ---- icons ----
function drawIcon(ctx, e, name, box, o = {}) {
  const shapes = iconShapes(name, { custom: ctx.nd.icons, filled: !!(o.filled ?? e.filled) });
  if (!shapes) { if (!ctx.report.unknownIcons.includes(name)) ctx.report.unknownIcons.push(name); return; }
  const side = Math.min(box.w, box.h), k = side / 24, ox = box.x + (box.w - side) / 2, oy = box.y + (box.h - side) / 2;
  const color = col(ctx, o.color ?? e.color, '$text'), gl = glowOf(ctx, e);
  ctx.report.icons.push({ id: e.id, icon: name, color, size: side / ctx.S, x: ox, y: oy, w: side, h: side });
  const sw = (e.line ?? 2) * k * (isNum(e.line) ? 1 : 1);
  for (const s of shapes) {
    const paths = s.paths.map((p) => ({ pts: p.pts.map(([x, y]) => [ox + x * k, oy + y * k]), closed: p.closed }));
    if (s.mode === 'fill') fill(ctx, paths.map((p) => p.pts), color, { rule: s.rule, glow: gl });
    else stroke(ctx, paths, color, sw, { glow: gl });
  }
}

// ---- elements ----
function drawNode(ctx, n) {
  const { e } = n;
  const prev = { m: ctx.m, alpha: ctx.alpha, proj: ctx.proj };
  if (isNum(e.rotate) || isNum(e.skew)) ctx.m = mmul(ctx.m, aboutMatrix(n.x + n.w / 2, n.y + n.h / 2, e.rotate || 0, e.skew || 0));
  if (e.scale !== undefined) { const sc = sizeArr(e.scale, [1, 1]), cx = n.x + n.w / 2, cy = n.y + n.h / 2; if (isNum(sc[0]) && isNum(sc[1]) && (sc[0] !== 1 || sc[1] !== 1)) ctx.m = mmul(ctx.m, [sc[0], 0, 0, sc[1], cx * (1 - sc[0]), cy * (1 - sc[1])]); }
  if (e.tilt) { // Z2 (U4): perspective tilt of this element and its children about its centre
    const pj = tiltProjection(e.tilt, n.x + n.w / 2, n.y + n.h / 2, ctx.H), outer = ctx.proj;
    if (pj) ctx.proj = outer ? (p) => outer(pj(p)) : pj;
  }
  if (isNum(e.opacity)) ctx.alpha *= clamp(e.opacity, 0, 1);
  const fn = DRAW[e.type];
  if (!fn) { if (!ctx.report.unknownTypes.includes(String(e.type))) ctx.report.unknownTypes.push(String(e.type)); } else fn(ctx, n);
  for (const k of n.kids) drawNode(ctx, k);
  ctx.m = prev.m; ctx.alpha = prev.alpha; ctx.proj = prev.proj;
}

function panelFillColor(ctx, e) {
  if (e.fill === false) return null;
  if (e.fill === undefined) return col(ctx, '$panel', '$panel') && mulAlpha(col(ctx, '$panel'), e.alpha ?? ctx.theme.panelAlpha);
  return e.alpha !== undefined ? mulAlpha(col(ctx, e.fill), e.alpha) : col(ctx, e.fill);
}
/** Inset outline of a box (stroke centred inside). */
function boxOutline(ctx, e, n, lw, cutDefault = true) {
  const S = ctx.S, cut = cutArr(e.cut ?? (cutDefault ? ctx.theme.cut : 0), S);
  const notches = (e.notches || []).map((k) => ({ ...k, w: k.w * S, d: k.d * S }));
  const ins = lw / 2;
  const sc = (c) => Math.max(0, c - ins * 0.4);
  const cc = Array.isArray(cut) ? cut.map(sc) : sc(cut);
  return panelOutline(Math.max(1, n.w - lw), Math.max(1, n.h - lw), cc, notches).map(([x, y]) => [n.x + ins + x, n.y + ins + y]);
}

const DRAW = {
  group() {},
  panel(ctx, n) {
    const { e } = n, S = ctx.S, lw = (e.line ?? ctx.theme.line) * S;
    const outline = boxOutline(ctx, e, n, e.border === false || (e.slice && e.border === undefined) ? 0 : lw);
    if (isNum(e.blur) && e.blur > 0) ctx.dl.push({ t: 'backdrop', loops: [tp(ctx, outline)], r: e.blur * S }); // Z2 (U4): blur what is behind the panel
    const sl = e.slice && typeof e.slice === 'object' ? e.slice : null;
    if (sl && sl.image) { // Z2 (U4): nine-slice image panel (corners kept, edges and middle stretched or tiled)
      const q = flat(ctx) ? null : tp(ctx, rectPoly(n.x, n.y, n.w, n.h));
      ctx.dl.push({ t: 'slice', src: String(sl.image), x: n.x, y: n.y, w: n.w, h: n.h, insets: insets4(sl.insets ?? 0), k: (isNum(sl.scale) && sl.scale > 0 ? sl.scale : 1) * S, tile: sl.mode === 'tile', center: sl.center !== false, a: ctx.alpha * (isNum(e.alpha) ? clamp(e.alpha, 0, 1) : 1), ...(q ? { quad: q } : {}) });
      ctx.report.images.push(String(sl.image));
    }
    const fc = sl && e.fill === undefined ? null : panelFillColor(ctx, e);
    if (fc) {
      const grad = Array.isArray(e.grad) ? { x0: n.x, y0: n.y, x1: n.x, y1: n.y + n.h, c0: col(ctx, e.grad[0]), c1: col(ctx, e.grad[1]) } : undefined;
      fill(ctx, [outline], fc, { grad });
    }
    if (e.accent) {
      const bw = (isNum(e.accentW) ? e.accentW : 5) * S, a = e.accent, x = n.x, y = n.y;
      const r = a === 'l' ? rectPoly(x, y + lw, bw, n.h - 2 * lw) : a === 'r' ? rectPoly(x + n.w - bw, y + lw, bw, n.h - 2 * lw) : a === 't' ? rectPoly(x + lw, y, n.w - 2 * lw, bw) : rectPoly(x + lw, y + n.h - bw, n.w - 2 * lw, bw);
      fill(ctx, [r], col(ctx, e.accentColor, '$accent'), { glow: glowOf(ctx, e) });
    }
    if (e.border !== false && !(sl && e.border === undefined)) stroke(ctx, [line(outline, true)], col(ctx, e.border === true ? undefined : e.border, '$line'), lw, { glow: glowOf(ctx, e) });
  },
  frame(ctx, n) {
    const { e } = n, S = ctx.S, lw = (e.line ?? ctx.theme.line) * S, len = (e.len ?? 26) * S, ins = lw / 2;
    const cs = String(e.corners ?? 'tl,tr,br,bl').split(/[ ,]+/);
    const x0 = n.x + ins, y0 = n.y + ins, x1 = n.x + n.w - ins, y1 = n.y + n.h - ins;
    const P = { tl: [[x0, y0 + len], [x0, y0], [x0 + len, y0]], tr: [[x1 - len, y0], [x1, y0], [x1, y0 + len]], br: [[x1, y1 - len], [x1, y1], [x1 - len, y1]], bl: [[x0 + len, y1], [x0, y1], [x0, y1 - len]] };
    stroke(ctx, cs.filter((c) => P[c]).map((c) => line(P[c])), col(ctx, e.color, '$line'), lw, { glow: glowOf(ctx, e) });
  },
  line(ctx, n) {
    const { e } = n, S = ctx.S, lw = (e.line ?? ctx.theme.line) * S;
    const pts = (e.points || []).map(([x, y]) => [n.x + x * S, n.y + y * S]);
    if (pts.length < 2) return;
    const paths = e.dash ? dashes(pts, e.dash[0] * S, e.dash[1] * S, !!e.closed).map((p) => line(p)) : [line(pts, !!e.closed)];
    stroke(ctx, paths, col(ctx, e.color, '$line'), lw, { glow: glowOf(ctx, e), join: e.join || 'miter', cap: e.cap || 'butt' });
  },
  rule(ctx, n) {
    const { e } = n, S = ctx.S, lw = (e.line ?? ctx.theme.line) * S, horiz = n.w >= n.h;
    const c = col(ctx, e.color, '$line'), cx = n.x + n.w / 2, cy = n.y + n.h / 2, d = (e.end ?? 4) * S;
    const a = horiz ? [n.x, cy] : [cx, n.y], b = horiz ? [n.x + n.w, cy] : [cx, n.y + n.h];
    const paths = e.dash ? dashes([a, b], e.dash[0] * S, e.dash[1] * S).map((p) => line(p)) : [line([a, b])];
    stroke(ctx, paths, c, lw, { glow: glowOf(ctx, e) });
    if (e.ends === 'diamond') for (const p of [a, b]) fill(ctx, [[[p[0] - d, p[1]], [p[0], p[1] - d], [p[0] + d, p[1]], [p[0], p[1] + d]]], c);
    else if (e.ends === 'dot') for (const p of [a, b]) fill(ctx, [ellipse(p[0], p[1], d, d, 14)], c);
  },
  text(ctx, n) {
    const { e } = n;
    const str = interp(e.text ?? '', ctx.data, ctx.report.missing);
    drawText(ctx, e, str, { x: n.x, y: n.y, w: n.w, h: n.h }, { valign: e.valign ?? 'top' });
  },
  icon(ctx, n) { drawIcon(ctx, n.e, n.e.icon, n); },
  path(ctx, n) {
    const { e } = n, c = { __p: { d: e.d, viewBox: e.viewBox, fill: !e.stroke, evenodd: !!e.evenodd } };
    const nd = ctx.nd; const prev = nd.icons; nd.icons = { ...prev, ...c };
    try { drawIcon(ctx, e, '__p', n); } finally { nd.icons = prev; }
  },
  bar(ctx, n) {
    const { e } = n, S = ctx.S, miss = ctx.report.missing;
    const max = numOf(e.max, ctx.data, miss) ?? 1;
    const v = numOf(e.bind ?? e.value, ctx.data, miss) ?? 0;
    let frac = clamp(max ? v / max : 0, 0, 1);
    const dir = e.dir || 'lr', vert = dir === 'bt' || dir === 'tb';
    let fc = col(ctx, e.fill, '$line');
    if (e.low && frac <= (e.low.at ?? 0.25)) fc = col(ctx, e.low.color, '$warn');
    const track = col(ctx, e.track, '$bg/0.7'), gl = glowOf(ctx, e);
    const cutS = cutArr(e.cut ?? 0, S);
    const lw = (e.line ?? Math.max(1, ctx.theme.line * 0.6)) * S;
    const mk = (x, y, w, h) => panelOutline(w, h, cutS).map(([px, py]) => [x + px, y + py]);
    const part = (x, y, w, h, f) => { // fraction f of the cell filled along dir
      if (f <= 0) return null;
      const full = mk(x, y, w, h);
      if (f >= 1) return full;
      const r = vert ? (dir === 'bt' ? [x, y + h * (1 - f), x + w, y + h] : [x, y, x + w, y + h * f]) : (dir === 'lr' ? [x, y, x + w * f, y + h] : [x + w * (1 - f), y, x + w, y + h]);
      const c = clipRect(full, r[0], r[1], r[2], r[3]);
      return c.length > 2 ? c : null;
    };
    const segs = e.segments ? Math.max(1, e.segments | 0) : 0, gap = (e.gap ?? 3) * S;
    if (segs) {
      const cw = vert ? n.w : (n.w - (segs - 1) * gap) / segs, chh = vert ? (n.h - (segs - 1) * gap) / segs : n.h;
      const idx = (i) => (dir === 'rl' || dir === 'bt' ? segs - 1 - i : i);
      const trackLoops = [], fillLoops = [];
      for (let i = 0; i < segs; i++) {
        const k = idx(i), x = vert ? n.x : n.x + k * (cw + gap), y = vert ? n.y + k * (chh + gap) : n.y;
        trackLoops.push(mk(x, y, cw, chh));
        const f = clamp(frac * segs - i, 0, 1), p = part(x, y, cw, chh, f > 0 && f < 1 ? 1 : f); // partial segments dim instead of cutting
        if (p) fillLoops.push({ p, f });
      }
      fill(ctx, trackLoops, track);
      for (const { p, f } of fillLoops) fill(ctx, [p], f < 1 ? mulAlpha(fc, 0.5) : fc, { glow: gl });
    } else {
      fill(ctx, [mk(n.x, n.y, n.w, n.h)], track);
      const p = part(n.x, n.y, n.w, n.h, frac);
      if (p) fill(ctx, [p], fc, { glow: gl });
    }
    if (e.ticks) for (let i = 1; i < e.ticks; i++) { const t = i / e.ticks; stroke(ctx, [line(vert ? [[n.x, n.y + n.h * t], [n.x + n.w * 0.35, n.y + n.h * t]] : [[n.x + n.w * t, n.y + n.h * 0.65], [n.x + n.w * t, n.y + n.h]])], col(ctx, e.tickColor, '$bg/0.8'), Math.max(1, S)); }
    if (e.border !== false && e.border !== undefined) stroke(ctx, [line(boxOutline(ctx, { cut: e.cut ?? 0 }, n, lw, false), true)], col(ctx, e.border === true ? undefined : e.border, '$line'), lw);
    if (e.label !== undefined) drawText(ctx, { ...e, id: e.id, weight: e.weight ?? 'bold' }, interp(e.label, ctx.data, miss), { x: n.x + 6 * S, y: n.y, w: n.w - 12 * S, h: n.h }, { size: e.labelSize ?? Math.max(8, (vert ? n.w : n.h) / S * 0.55), valign: 'middle', align: e.labelAlign || 'center', color: e.labelColor ?? '$text', glow: false });
  },
  pips(ctx, n) {
    const { e } = n, S = ctx.S, miss = ctx.report.missing;
    const [pw, ph] = sizeArr(e.pip, [8, 22]).map((v) => v * S), gap = (e.gap ?? 4) * S;
    const count = Math.max(1, Math.round(numOf(e.count, ctx.data, miss) ?? 10)), rows = Math.max(1, e.rows | 0 || 1), cols = Math.ceil(count / rows);
    const v = numOf(e.bind ?? e.value, ctx.data, miss) ?? count, on = col(ctx, e.fill, '$text'), off = col(ctx, e.off, '$dim/0.3');
    const shape = e.shape || 'slant', sl = Math.min(pw * 0.5, ph * 0.25);
    const onL = [], offL = [];
    for (let i = 0; i < count; i++) {
      const r = Math.floor(i / cols), c = i % cols, x = n.x + c * (pw + gap), y = n.y + r * (ph + gap);
      const poly = shape === 'diamond' ? [[x + pw / 2, y], [x + pw, y + ph / 2], [x + pw / 2, y + ph], [x, y + ph / 2]] : shape === 'round' ? ellipse(x + pw / 2, y + ph / 2, pw / 2, ph / 2, 14) : shape === 'rect' ? rectPoly(x, y, pw, ph) : [[x + sl, y], [x + pw, y], [x + pw - sl, y + ph], [x, y + ph]];
      (i < Math.round(v) ? onL : offL).push(poly);
    }
    fill(ctx, offL, off); fill(ctx, onL, on, { glow: glowOf(ctx, e) });
  },
  counter(ctx, n) {
    const { e } = n, S = ctx.S, miss = ctx.report.missing, theme = ctx.theme;
    const v = Math.max(0, Math.round(numOf(e.bind ?? e.value, ctx.data, miss) ?? 0));
    const digits = e.digits ?? 3, s = String(v).padStart(Math.max(digits, String(v).length), '0');
    const nGhost = s.length - String(v).length;
    const sz = textSize(e, theme), szD = sz * S, u = szD / 6, tr = e.tracking ?? 0.02, adv = 5.5 * u + tr * szD;
    let color = e.color ?? '$text';
    if (e.low && v <= (e.low.at ?? 0)) color = e.low.color ?? '$warn';
    const ee = { ...e, weight: e.weight ?? 'bold', tracking: tr };
    if (nGhost > 0 && e.ghost !== false) drawText(ctx, ee, '0'.repeat(nGhost), { x: n.x, y: n.y, w: nGhost * adv, h: szD }, { size: sz, mono: true, color: e.ghost ?? '$dim/0.45', glow: false, decor: true });
    const real = String(v);
    drawText(ctx, ee, real, { x: n.x + nGhost * adv, y: n.y, w: real.length * adv, h: szD }, { size: sz, mono: true, color });
    if (e.suffix) {
      const str = interp(e.suffix, ctx.data, miss), ssz = sz * 0.45;
      drawText(ctx, { ...e, weight: 'regular', id: `${e.id}.suffix` }, str, { x: n.x + s.length * adv - 1.5 * u + szD * 0.3, y: n.y + szD - ssz * S / 1, w: measure(str, ssz * S, {}) + 4, h: ssz * S }, { size: ssz, color: e.suffixColor ?? '$dim' });
    }
  },
  list(ctx, n) {
    const { e } = n, S = ctx.S, theme = ctx.theme, miss = ctx.report.missing, items = listItems(e, ctx.data);
    const rs = e.rowSize ?? theme.text.size * 0.85, rh = (e.rowH ?? rs * 2) * S, rsD = rs * S, iconW = (e.iconW ?? rs * 2.2) * S, pad = 8 * S;
    let y = n.y;
    if (e.title) {
      const ts = e.titleSize ?? theme.text.size, th = ts * S * 2.1;
      drawText(ctx, { ...e, id: `${e.id}.title`, weight: e.titleWeight ?? 'bold' }, interp(e.title, ctx.data, miss), { x: n.x + pad, y, w: n.w - 2 * pad, h: th - 4 * S }, { size: ts, color: e.titleColor ?? '$text', valign: 'middle' });
      stroke(ctx, [line([[n.x, y + th - 2 * S], [n.x + n.w, y + th - 2 * S]])], col(ctx, e.rule, '$line/0.7'), Math.max(1, ctx.theme.line * 0.6 * S));
      y += th;
    }
    for (const it of items) {
      const str = interp(it.text ?? '', ctx.data, miss), st = it.state || 'normal';
      const tw = n.w - iconW - pad;
      const lines = wrapText(str, rsD, tw, textOpts(e, theme)), h = rh + (lines.length - 1) * rsD * ROW_STEP;
      const box = { x: n.x, y, w: n.w, h };
      if (st === 'done' || st === 'active') {
        const bc = st === 'done' ? col(ctx, e.doneFill, '$good/0.38') : col(ctx, e.activeFill, '$accent/0.24');
        const cutR = (e.cut ?? 10) * S;
        const outline = panelOutline(n.w, h - 2 * S, [0, 0, cutR, 0]).map(([px, py]) => [n.x + px, y + S + py]);
        fill(ctx, [outline], bc);
        stroke(ctx, [line([[n.x, y + S], [n.x + n.w - cutR, y + S]]), line([[n.x, y + h - S], [n.x + n.w - cutR - 0, y + h - S]])], mulAlpha(st === 'done' ? col(ctx, '$good') : col(ctx, '$accent'), 0.8), Math.max(1, S));
      }
      const iname = it.icon ?? e.icons?.[st] ?? (st === 'done' ? 'check' : 'diamond');
      const isz = rsD * 1.05, ic = it.iconColor ?? (st === 'done' ? '$text' : '$accent');
      drawIcon(ctx, { ...e, id: e.id }, iname, { x: n.x + (iconW - isz) / 2 + 2 * S, y: y + (rh - isz) / 2, w: isz, h: isz }, { color: ic, filled: st === 'active' });
      const tcol = st === 'normal' ? it.color ?? e.color ?? '$text' : it.color ?? '$text';
      drawText(ctx, { ...e, id: `${e.id}.row`, weight: st === 'normal' ? e.weight : 'bold' }, str, { x: n.x + iconW, y: y + (rh - rsD) / 2, w: tw, h: h - (rh - rsD) }, { size: rs, color: tcol, wrap: true, glow: false });
      y += h;
      void box;
    }
  },
  portrait(ctx, n) {
    const { e } = n, S = ctx.S, lw = (e.line ?? ctx.theme.line) * S, miss = ctx.report.missing;
    const outline = boxOutline(ctx, e, n, lw);
    const fc = panelFillColor(ctx, e); if (fc) fill(ctx, [outline], fc);
    const pad = (e.pad ?? 8) * S, tagH = (e.tagH ?? 30) * S;
    const ix = n.x + pad, iy = n.y + pad, iw = n.w - 2 * pad, ih = n.h - 2 * pad - tagH;
    if (e.image) { ctx.dl.push({ t: 'image', src: String(e.image), x: ix, y: iy, w: iw, h: ih, ...(flat(ctx) ? {} : { quad: tp(ctx, rectPoly(ix, iy, iw, ih)) }) }); ctx.report.images.push(String(e.image)); }
    else { // placeholder: dim bust silhouette + diagonal hatch (an image slot the game fills)
      const cx = ix + iw / 2, hr = Math.min(iw, ih) * 0.2;
      const bust = [[ix + iw * 0.12, iy + ih], [ix + iw * 0.2, iy + ih * 0.72], [cx - hr * 0.5, iy + ih * 0.62], [cx + hr * 0.5, iy + ih * 0.62], [ix + iw * 0.8, iy + ih * 0.72], [ix + iw * 0.88, iy + ih]];
      const dc = col(ctx, '$dim/0.35');
      fill(ctx, [bust, ellipse(cx, iy + ih * 0.36, hr, hr * 1.15, 18)], dc);
      stroke(ctx, [line(rectPoly(ix, iy, iw, ih), true)], col(ctx, '$dim/0.5'), Math.max(1, S));
    }
    const tag = { x: n.x + pad, y: n.y + n.h - pad - tagH, w: n.w - 2 * pad, h: tagH };
    fill(ctx, [panelOutline(tag.w, tag.h, [0, 0, tagH * 0.4, 0]).map(([px, py]) => [tag.x + px, tag.y + py])], col(ctx, e.tagFill, '$bg/0.85'));
    drawText(ctx, { ...e, id: `${e.id}.name`, weight: e.weight ?? 'bold' }, interp(e.name ?? '', ctx.data, miss), { x: tag.x + 8 * S, y: tag.y, w: tag.w - 16 * S, h: tag.h }, { size: e.nameSize ?? 17, valign: 'middle', align: e.nameAlign || 'left', glow: false, color: '$text' });
    stroke(ctx, [line([[tag.x, tag.y + tag.h - S], [tag.x + tag.w * 0.45, tag.y + tag.h - S]])], col(ctx, '$accent'), Math.max(2, 2 * S));
    if (e.border !== false) stroke(ctx, [line(outline, true)], col(ctx, e.border === true ? undefined : e.border, '$line'), lw, { glow: glowOf(ctx, e) });
  },
  compass(ctx, n) {
    const { e } = n, S = ctx.S, theme = ctx.theme, miss = ctx.report.missing;
    const heading = numOf(e.bind ?? e.value, ctx.data, miss) ?? 0, fov = e.fov ?? 180, k = n.w / fov, tick = e.tick ?? 5;
    const lw = Math.max(1, (e.line ?? theme.line * 0.6) * S), clip = [n.x, n.y - n.h, n.x + n.w, n.y + n.h * 2];
    const baseC = col(ctx, e.color, '$line'), tc = col(ctx, e.textColor, '$text');
    const fade = (dx) => { const t = 1 - Math.abs(dx) / (n.w / 2); return clamp(t / 0.22, 0, 1); };
    const labelSize = e.labelSize ?? 17;
    const cardinal = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
    const ticksByAlpha = new Map();
    for (let d = 0; d < 360; d += tick) {
      let delta = ((d - heading + 540) % 360 + 360) % 360 - 180;
      if (Math.abs(delta) > fov / 2) continue;
      const x = n.x + n.w / 2 + delta * k, f = fade(x - (n.x + n.w / 2));
      if (f <= 0.02) continue;
      const major = d % 90 === 0, mid = d % 45 === 0, small = d % 15 === 0;
      const len = n.h * (major ? 0.5 : mid ? 0.38 : small ? 0.3 : 0.18);
      const key = Math.round(f * 20) / 20;
      if (!ticksByAlpha.has(key)) ticksByAlpha.set(key, []);
      ticksByAlpha.get(key).push(line([[x, n.y + n.h], [x, n.y + n.h - len]]));
      if ((major || mid || (small && e.degrees)) && e.labels !== false) {
        const str = cardinal[d] ?? String(d), bold = major;
        const lc = mulAlpha(d === 0 ? col(ctx, '$accent') : tc, f);
        drawText(ctx, { ...e, id: `${e.id}.label`, weight: bold ? 'bold' : 'regular', glow: false, fit: undefined }, str, { x: x - 30 * S, y: n.y, w: 60 * S, h: n.h * 0.45 }, { size: bold ? labelSize : labelSize * 0.8, align: 'center', valign: 'middle', color: [lc[0], lc[1], lc[2], lc[3]], glow: false, decor: f < 0.9 });
      }
    }
    for (const [a, paths] of ticksByAlpha) stroke(ctx, paths, mulAlpha(baseC, a), lw, { clip, glow: glowOf(ctx, e) });
    for (const m of e.markers || []) {
      const b = numOf(m.bearing ?? m.bind, ctx.data, miss); if (!isNum(b)) continue;
      const delta = ((b - heading + 540) % 360 + 360) % 360 - 180, cx = n.x + n.w / 2 + clamp(delta, -fov / 2, fov / 2) * k, s = n.h * 0.5;
      drawIcon(ctx, e, m.icon || 'diamond', { x: cx - s / 2, y: n.y - s * 0.25, w: s, h: s }, { color: m.color ?? '$accent', filled: true });
    }
    // centre marker (points at the heading) and an optional numeric readout
    const cx = n.x + n.w / 2, mh = n.h * 0.22;
    fill(ctx, [[[cx - mh * 0.7, n.y + n.h + mh * 1.1], [cx + mh * 0.7, n.y + n.h + mh * 1.1], [cx, n.y + n.h + 0.05 * mh]]], col(ctx, e.marker, '$accent'));
    if (e.readout) drawText(ctx, { ...e, id: `${e.id}.readout`, weight: 'bold' }, String(Math.round(((heading % 360) + 360) % 360)).padStart(3, '0'), { x: cx - 40 * S, y: n.y + n.h + mh * 1.3, w: 80 * S, h: 20 * S }, { size: 15, align: 'center', color: e.textColor ?? '$accent', glow: false });
  },
  crosshair(ctx, n) {
    const { e } = n, S = ctx.S, size = (isNum(e.size) ? e.size : 48) * S, th = (e.thickness ?? 3) * S, gap = (e.gap ?? 8) * S, cx = n.x + n.w / 2, cy = n.y + n.h / 2, r = size / 2;
    const c = col(ctx, e.color, '$text'), style = e.style || 'cross';
    const paths = [], dots = [];
    const arms = () => [[[cx, cy - gap], [cx, cy - r]], [[cx, cy + gap], [cx, cy + r]], [[cx - gap, cy], [cx - r, cy]], [[cx + gap, cy], [cx + r, cy]]].map((p) => line(p));
    if (style === 'cross' || style === 'cross_dot') paths.push(...arms());
    if (style === 'dot' || style === 'cross_dot' || style === 'circle') dots.push(ellipse(cx, cy, th * 0.9, th * 0.9, 12));
    if (style === 'circle') paths.push({ pts: ellipse(cx, cy, r * 0.7, r * 0.7, 36), closed: true });
    if (style === 'brackets') { const q = r * 0.9, l = r * 0.45; paths.push(line([[cx - q, cy - q + l], [cx - q, cy - q], [cx - q + l, cy - q]]), line([[cx + q - l, cy - q], [cx + q, cy - q], [cx + q, cy - q + l]]), line([[cx + q, cy + q - l], [cx + q, cy + q], [cx + q - l, cy + q]]), line([[cx - q + l, cy + q], [cx - q, cy + q], [cx - q, cy + q - l]])); }
    if (style === 'chevron') paths.push(line([[cx - r * 0.6, cy + r * 0.35], [cx, cy - r * 0.1], [cx + r * 0.6, cy + r * 0.35]]));
    if (e.shadow !== false) { const sc = col(ctx, '$bg/0.7'); stroke(ctx, paths, sc, th + 2.5 * S); fill(ctx, dots.map((d) => d.map(([x, y]) => [cx + (x - cx) * 1.5, cy + (y - cy) * 1.5])), sc); }
    stroke(ctx, paths, c, th, { glow: glowOf(ctx, e) }); fill(ctx, dots, c, { glow: glowOf(ctx, e) });
  },
};
export const ELEMENT_TYPES = Object.keys(DRAW);

function debugOverlay(ctx, layout) {
  const S = ctx.S, mag = [255, 60, 220, 1];
  ctx.m = IDENT; ctx.alpha = 1;
  const { safe } = layout;
  stroke(ctx, [line(rectPoly(safe.x, safe.y, safe.w, safe.h), true)], [60, 255, 160, 0.9], Math.max(1, S), {});
  for (const n of layout.all) {
    stroke(ctx, [line(rectPoly(n.x, n.y, n.w, n.h), true)], [mag[0], mag[1], mag[2], 0.8], Math.max(1, S));
    drawText(ctx, { id: '', weight: 'regular', glow: false }, n.id, { x: n.x + 2 * S, y: n.y + 2 * S, w: 300 * S, h: 10 * S }, { size: 8, color: [255, 255, 255, 1], glow: false });
    ctx.report.texts.pop();
  }
}
export { getPath };
