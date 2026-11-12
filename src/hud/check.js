// HUD review: text overflow, overlap, safe margins, contrast, text size, inconsistent sizes / weights /
// colours, unknown names, missing data. Findings are short and carry a concrete fix.
import { buildHud } from './runtime/build.js';
import { ANCHORS, TYPES } from './runtime/layout.js';
import { ICON_NAMES } from './runtime/icons.js';
import { contrast, over, parseColor } from './runtime/util.js';

const r1 = (v) => Math.round(v * 10) / 10;
const round = (v) => Math.round(v);
const NO_OVERLAP = new Set(['frame', 'line', 'rule', 'group', 'path']);
const TOKEN = /^\$[a-z]+(\/[\d.]+)?$/i;

/** Luminance percentiles and mean colour of a backdrop region (RGBA, W wide). */
function sample(bg, W, H, x, y, w, h) {
  const x0 = Math.max(0, Math.floor(x)), y0 = Math.max(0, Math.floor(y)), x1 = Math.min(W, Math.ceil(x + w)), y1 = Math.min(H, Math.ceil(y + h));
  if (x1 <= x0 || y1 <= y0) return null;
  const step = Math.max(1, Math.floor(Math.sqrt(((x1 - x0) * (y1 - y0)) / 400))), lums = [];
  let r = 0, g = 0, b = 0, n = 0;
  for (let yy = y0; yy < y1; yy += step) for (let xx = x0; xx < x1; xx += step) { const o = (yy * W + xx) * 4; r += bg[o]; g += bg[o + 1]; b += bg[o + 2]; n++; lums.push(0.2126 * bg[o] + 0.7152 * bg[o + 1] + 0.0722 * bg[o + 2]); }
  lums.sort((p, q) => p - q);
  const grey = (v) => [v, v, v, 1];
  return { mean: [r / n, g / n, b / n, 1], lo: grey(lums[Math.floor(lums.length * 0.1)]), hi: grey(lums[Math.floor(lums.length * 0.9)]) };
}

/**
 * Check a HUD document. opts: {width, height, data, backdrop (RGBA of the preview backdrop / screenshot, width*height*4)}.
 * Returns {ok, errors, warnings, findings: [{sev, kind, id, msg, fix}], stats}.
 */
export function checkHud(doc, opts = {}) {
  const r = buildHud(doc, { width: opts.width, height: opts.height, data: opts.data, cssFonts: false });
  const { layout, report, nd, W, H } = r, S = layout.S, F = [];
  const add = (sev, kind, id, msg, fix) => F.push({ sev, kind, id, msg, ...(fix ? { fix } : {}) });
  const byId = new Map(layout.all.map((n) => [n.id, n]));
  const ref = (v) => r1(v / S);

  // names, ids, bindings
  const seen = new Set(), dup = new Set();
  const walk = (list) => { for (const e of list || []) { if (seen.has(e.id)) dup.add(e.id); seen.add(e.id); walk(e.children); } };
  walk(nd.elements);
  for (const id of dup) add('error', 'duplicate_id', id, `two elements share the id "${id}"`, 'give each element its own id (art_hud put with a new id, or remove one)');
  for (const t of report.unknownTypes) add('error', 'unknown_type', t, `no element type "${t}"`, `use one of: ${TYPES.join(', ')}`);
  for (const i of report.unknownIcons) add('error', 'unknown_icon', i, `no icon "${i}"`, `use one of: ${ICON_NAMES.join(', ')}, or define it in the document: icons:{"${i}":{d:"M.. Z"}}`);
  for (const c of report.unsupported) add('warn', 'glyph', c, `the built-in font cannot draw "${c}" (shown as a box)`, 'replace the character, or set the element font to a CSS family (canvas / DOM only; the PNG preview still shows boxes)');
  for (const m of report.missing) add('warn', 'binding', m, `binding "${m}" has no sample value (the preview shows it empty)`, `add data.${m} = <sample value>`);

  // text size and overflow
  for (const t of report.texts) {
    if (t.css) continue;
    const id = t.id;
    if (t.w > t.boxW + 1) add('warn', 'text_overflow', id, `"${t.text.slice(0, 28)}" is ${ref(t.w)} px wide in a ${ref(t.boxW)} px box (size ${r1(t.size)})`, `shorten it, widen the box to >= ${Math.ceil(ref(t.w))} px, set fit:"shrink" (or wrap:true), or lower the size to <= ${Math.floor(t.size * t.boxW / t.w)}`);
    else if (t.h > t.boxH + 1 && t.boxH > 0) add('warn', 'text_overflow', id, `${t.lines} line(s) of "${t.text.slice(0, 24)}" need ${ref(t.h)} px but the box is ${ref(t.boxH)} px high`, `make the box >= ${Math.ceil(ref(t.h))} px high, shorten the text, or lower the size`);
    if (t.size * (1080 / nd.canvas[1]) < 14 && !String(id).endsWith('.label') && !t.shrunk) add('warn', 'text_small', id, `text "${t.text.slice(0, 20)}" is ${r1(t.size)} px tall (capital height) on a ${nd.canvas[1]} px high canvas (about ${r1(t.size * 1080 / nd.canvas[1])} px at 1080p): hard to read`, 'use size >= 14 (>= 18 for body text, >= 24 for key readouts)');
  }
  // children that stick out of their panel
  for (const n of layout.all) {
    if (!n.parent || n.parent.e.stack || NO_OVERLAP.has(n.type)) continue;
    const p = n.parent.inner, ex = Math.max(p.x - n.x, n.x + n.w - (p.x + p.w), p.y - n.y, n.y + n.h - (p.y + p.h));
    if (ex > 2) add('warn', 'outside_parent', n.id, `"${n.id}" sticks out of "${n.parent.id}" by ${round(ex / S)} px`, `enlarge "${n.parent.id}" (size or pad) or move/shrink "${n.id}"`);
  }
  // safe margins (root elements)
  const sf = layout.safe;
  for (const n of layout.tree) {
    if (n.e.bleed) continue;
    const out = Math.max(-n.x, -n.y, n.x + n.w - W, n.y + n.h - H), outS = Math.max(sf.x - n.x, sf.y - n.y, n.x + n.w - (sf.x + sf.w), n.y + n.h - (sf.y + sf.h));
    if (out > 1) add('error', 'off_screen', n.id, `"${n.id}" is ${round(out / S)} px off the screen`, `move it inward (at:[x,y] is the distance from the ${n.e.anchor || 'tl'} edge) or shrink it`);
    else if (outS > 1) {
      const a = ANCHORS[n.e.anchor] || ANCHORS.tl, at = n.e.at || [0, 0];
      const dx = Math.max(0, sf.x - n.x) - Math.max(0, n.x + n.w - (sf.x + sf.w)), dy = Math.max(0, sf.y - n.y) - Math.max(0, n.y + n.h - (sf.y + sf.h));
      const nat = [at[0] + (a[0] === 1 ? -dx : dx) / S, at[1] + (a[1] === 1 ? -dy : dy) / S].map(round);
      add('warn', 'safe_margin', n.id, `"${n.id}" is ${round(outS / S)} px outside the safe margin (${nd.safe[0]} x ${nd.safe[1]} px)`, `set at:[${nat[0]}, ${nat[1]}] (or bleed:true if it should reach the edge)`);
    }
  }
  // overlap between siblings
  const groups = new Map();
  for (const n of layout.all) { const k = n.parent ? n.parent.id : ''; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(n); }
  for (const [k, list] of groups) {
    if (k && byId.get(k)?.e.stack) continue;
    const L = list.filter((n) => !NO_OVERLAP.has(n.type) && n.w > 0 && n.h > 0);
    for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) {
      const a = L[i], b = L[j];
      const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (ox <= 2 || oy <= 2) continue;
      if (ox * oy < 0.03 * Math.min(a.w * a.h, b.w * b.h)) continue;
      const moveX = ox <= oy, d = moveX ? ox : oy, bAt = b.e.at || [0, 0], an = ANCHORS[b.e.anchor] || ANCHORS.tl;
      const sign = moveX ? (b.x + b.w / 2 >= a.x + a.w / 2 ? 1 : -1) : (b.y + b.h / 2 >= a.y + a.h / 2 ? 1 : -1);
      const shift = (sign * (d + 4 * S)) / S, inward = moveX ? (an[0] === 1 ? -1 : 1) : (an[1] === 1 ? -1 : 1);
      const nat = moveX ? [round(bAt[0] + shift * inward), bAt[1] ?? 0] : [bAt[0] ?? 0, round(bAt[1] + shift * inward)];
      add('warn', 'overlap', `${a.id} + ${b.id}`, `"${a.id}" and "${b.id}" overlap by ${round(ox / S)} x ${round(oy / S)} px`, `move "${b.id}" ${moveX ? (sign > 0 ? 'right' : 'left') : (sign > 0 ? 'down' : 'up')} ${round(d / S + 4)} px: at:[${nat[0]}, ${nat[1]}] (or resize one of them)`);
    }
  }

  // contrast (text and icons against what is behind them)
  const bgOf = (n) => { // stacked fills behind a node, outermost first
    const fills = [];
    for (let p = n; p; p = p.parent) {
      const e = p.e;
      if ((p.type === 'panel' || p.type === 'portrait') && e.fill !== false) {
        const c = e.fill === undefined ? parseColor('$panel', nd.theme.palette) : parseColor(e.fill, nd.theme.palette);
        if (c) fills.unshift([c[0], c[1], c[2], c[3] * (e.fill === undefined ? e.alpha ?? nd.theme.panelAlpha : e.alpha ?? 1)]);
      }
    }
    return fills;
  };
  const owner = (id) => { let k = id; while (k && !byId.has(k)) { const i = k.lastIndexOf('.'); k = i < 0 ? '' : k.slice(0, i); } return byId.get(k); };
  let bare = 0;
  const items = [
    ...report.texts.filter((t) => !t.css && !t.decor).map((t) => ({ id: t.id, color: t.color, x: t.x, y: t.y, w: t.w, h: t.h, big: t.size >= 22, what: `text "${t.text.slice(0, 18)}"` })),
    ...report.icons.map((t) => ({ id: t.id, color: t.color, x: t.x, y: t.y, w: t.w, h: t.h, big: true, what: `icon ${t.icon}` })),
  ];
  const worst = new Map();
  for (const it of items) {
    const n = owner(it.id); if (!n) continue;
    const fills = bgOf(n);
    let bases;
    const smp = opts.backdrop ? sample(opts.backdrop, W, H, it.x, it.y, it.w, it.h) : null;
    if (smp) bases = [smp.lo, smp.mean, smp.hi]; else bases = [[120, 120, 120, 1]];
    if (!fills.length && !smp) bare++;
    let low = Infinity;
    for (const b of bases) { let bg = b; for (const f of fills) bg = over(f, bg); const fg = over(it.color, bg); low = Math.min(low, contrast(fg, bg)); }
    const need = it.big ? 3 : 4.5;
    if (low < need && it.color[3] > 0.05) {
      const key = n.id;
      const prev = worst.get(key);
      if (!prev || low < prev.low) worst.set(key, { low, need, what: it.what, id: it.id, filled: fills.length > 0 });
    }
  }
  for (const w of worst.values()) add('warn', 'contrast', w.id, `${w.what} has contrast ${r1(w.low)}:1 (needs ${w.need}:1)${opts.backdrop ? ' over the backdrop' : ''}`, w.filled ? 'use a lighter text colour ($text), a darker panel (fill / alpha), or a bolder weight' : 'put it on a panel (type:"panel", alpha .5+), or use a lighter / darker colour');
  if (bare && !opts.backdrop) add('info', 'contrast_scene', '', `${bare} text / icon item(s) sit directly on the scene, judged against a neutral grey only`, 'render with over:"<screenshot.png>" and check again to test them on the real scene');

  // consistency
  const sizes = [...new Set(report.texts.filter((t) => !t.css && !t.shrunk && !t.decor && !String(t.id).endsWith('.label')).map((t) => Math.round(t.size * 2) / 2))].sort((a, b) => a - b);
  if (sizes.length > 6) add('warn', 'sizes', '', `${sizes.length} different text sizes in use (${sizes.join(', ')})`, 'pick a scale of 4-5 sizes (for example 16 / 20 / 26 / 40 / 64)');
  const near = [];
  for (let i = 0; i + 1 < sizes.length; i++) if (sizes[i + 1] / sizes[i] < 1.1) near.push(`${sizes[i]} / ${sizes[i + 1]}`);
  if (near.length) add('warn', 'sizes_close', '', `text sizes ${near.slice(0, 4).join(', ')} are within 10% of each other (looks like a mistake)`, 'use one size for each pair, or separate sizes clearly (at least 20% apart)');
  const weights = [...new Set(report.texts.map((t) => (typeof t.weight === 'number' ? 'custom' : t.weight)))];
  if (weights.length > 2) add('warn', 'weights', '', `${weights.length} text weights in use (${weights.join(', ')})`, 'keep to two: regular for body text and bold for titles and readouts');
  const lines = new Map();
  for (const n of layout.all) { const e = n.e; if (['panel', 'frame', 'line', 'rule', 'portrait'].includes(n.type) && typeof e.line === 'number' && e.line !== nd.theme.line) lines.set(e.line, [...(lines.get(e.line) || []), n.id]); }
  for (const [w, ids] of lines) add('info', 'line_weight', ids[0], `line weight ${w} on ${ids.slice(0, 3).join(', ')} differs from the theme line weight ${nd.theme.line}`, 'drop the per-element line, or change theme.line so every border matches');
  const cuts = new Map();
  for (const n of layout.all) { const c = n.e.cut; if (n.type === 'panel' && typeof c === 'number' && c !== nd.theme.cut) cuts.set(c, [...(cuts.get(c) || []), n.id]); }
  for (const [c, ids] of cuts) add('info', 'corner_cut', ids[0], `corner cut ${c} on ${ids.slice(0, 3).join(', ')} differs from the theme cut ${nd.theme.cut}`, 'drop the per-element cut or set theme.cut');
  const raw = new Set();
  const scan = (e) => { for (const k of ['color', 'fill', 'border', 'track', 'accentColor', 'off', 'ghost']) if (typeof e[k] === 'string' && !TOKEN.test(e[k])) raw.add(e[k]); for (const c of e.children || []) scan(c); };
  for (const e of nd.elements) scan(e);
  const palette = new Set(Object.values(nd.theme.palette).map((v) => String(v).toLowerCase()));
  const off = [...raw].filter((c) => !palette.has(c.toLowerCase()));
  if (off.length > 2) add('info', 'palette', '', `${off.length} colours outside the palette (${off.slice(0, 4).join(', ')})`, 'add them to theme.palette and use $name, so one edit restyles the whole HUD');

  for (const n of layout.all) if ((n.w <= 0 || n.h <= 0) && !['group'].includes(n.type)) add('warn', 'empty', n.id, `"${n.id}" has no size`, 'give it a size:[w,h] (or content it can fit)');
  const order = { error: 0, warn: 1, info: 2 };
  F.sort((a, b) => order[a.sev] - order[b.sev]);
  const errors = F.filter((f) => f.sev === 'error').length, warnings = F.filter((f) => f.sev === 'warn').length;
  return { ok: !errors && !warnings, errors, warnings, findings: F, stats: { elements: layout.all.length, size: `${W}x${H}`, scale: r1(S), text_sizes: sizes, safe: `${nd.safe[0]}x${nd.safe[1]} px` }, r };
}
