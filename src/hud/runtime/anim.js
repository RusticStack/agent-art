// HUD runtime: transitions. An element carries anim:{<prop>: [[t, value, ease?], ...]} (t in seconds; ease is the
// curve of the segment that ARRIVES at that key). applyTime(doc, t) returns the document as it stands at time t;
// buildHud / drawHud take {time} and call it, so a game replays the same curves the preview drew. Deterministic.
import { parseColor } from './util.js';

const bez = (x1, y1, x2, y2) => (t) => { // cubic-bezier timing function: solve x(u) = t by bisection, return y(u)
  const f = (u, a, b) => 3 * (1 - u) * (1 - u) * u * a + 3 * (1 - u) * u * u * b + u * u * u;
  let lo = 0, hi = 1;
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (f(m, x1, x2) < t) lo = m; else hi = m; }
  return f((lo + hi) / 2, y1, y2);
};
const NAMED = {
  linear: (t) => t, ease: bez(0.25, 0.1, 0.25, 1), ease_in: bez(0.42, 0, 1, 1), ease_out: bez(0, 0, 0.58, 1), ease_in_out: bez(0.42, 0, 0.58, 1),
  spring: (t) => 1 - Math.exp(-7 * t) * Math.cos(4.5 * Math.PI * t), // damped: passes 1, swings back, ends at exactly 1
  overshoot: (t) => 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2, // goes about 10% past the value, then settles
  hold: (t) => (t >= 1 ? 1 : 0),
};
export const EASINGS = [...Object.keys(NAMED), 'cubic-bezier(x1,y1,x2,y2)', 'steps(n)'];
/** Animated properties: numbers, number lists and colours. */
export const ANIM_PROPS = ['at', 'size', 'box', 'opacity', 'scale', 'rotate', 'skew', 'tilt', 'blur', 'alpha', 'glow', 'line', 'value', 'color', 'fill', 'border'];
const COLOR_PROPS = new Set(['color', 'fill', 'border']);

/** Easing function for a name, "cubic-bezier(a,b,c,d)", [a,b,c,d] or "steps(n)"; null when unknown. */
export function easing(e) {
  if (e === undefined || e === null) return NAMED.linear;
  if (Array.isArray(e) && e.length === 4 && e.every(Number.isFinite)) return bez(...e);
  if (typeof e !== 'string') return null;
  const k = e.replace(/-/g, '_');
  if (NAMED[k]) return NAMED[k];
  let m = /^cubic[-_]bezier\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)$/.exec(e);
  if (m) return bez(+m[1], +m[2], +m[3], +m[4]);
  m = /^steps\(\s*(\d+)\s*\)$/.exec(e);
  if (m && +m[1] > 0) { const n = +m[1]; return (t) => Math.min(1, Math.floor(t * n + 1e-9) / n); }
  return null;
}

const tiltPair = (v) => (Array.isArray(v) ? v : v && typeof v === 'object' ? [v.x || 0, v.y || 0] : v);
const lerp = (a, b, k) => {
  if (typeof a === 'number' && typeof b === 'number') return a + (b - a) * k;
  if (Array.isArray(a) && Array.isArray(b)) return a.map((v, i) => (typeof v === 'number' && typeof b[i] === 'number' ? v + (b[i] - v) * k : k < 1 ? v : b[i]));
  return k < 1 ? a : b;
};
/** Value of one track [[t, v, ease?], ...] at time t (held before the first key and after the last). */
export function trackValue(keys, t, prop, palette = {}) {
  const ks = keys;
  if (t <= ks[0][0]) return ks[0][1];
  const last = ks[ks.length - 1];
  if (t >= last[0]) return last[1];
  let i = 1;
  while (ks[i][0] < t) i++;
  const a = ks[i - 1], b = ks[i], k = (easing(b[2]) || NAMED.linear)((t - a[0]) / (b[0] - a[0] || 1));
  if (COLOR_PROPS.has(prop)) {
    const ca = parseColor(a[1], palette), cb = parseColor(b[1], palette);
    if (!ca || !cb) return k < 1 ? a[1] : b[1];
    const c = ca.map((v, j) => v + (cb[j] - v) * k);
    return `rgba(${Math.round(Math.min(255, Math.max(0, c[0])))},${Math.round(Math.min(255, Math.max(0, c[1])))},${Math.round(Math.min(255, Math.max(0, c[2])))},${+Math.min(1, Math.max(0, c[3])).toFixed(4)})`;
  }
  if (prop === 'tilt') return lerp(tiltPair(a[1]), tiltPair(b[1]), k);
  return lerp(a[1], b[1], k);
}

/** Every track of a document: {duration (s, the last key), tracks: [{id, prop, keys}]}. */
export function timelineOf(doc) {
  const tracks = [];
  let duration = 0;
  const walk = (els) => { for (const e of els || []) { if (e && e.anim && typeof e.anim === 'object') for (const [prop, keys] of Object.entries(e.anim)) if (Array.isArray(keys) && keys.length) { tracks.push({ id: e.id, prop, keys }); duration = Math.max(duration, keys[keys.length - 1][0]); } walk(e && e.children); } };
  walk(doc.elements);
  return { duration, tracks };
}

/** The document at time t (seconds). opts.loop: wrap t over the duration. Elements without anim are shared, not copied. */
export function applyTime(doc, t, opts = {}) {
  const tl = timelineOf(doc);
  if (!tl.tracks.length) return doc;
  if (opts.loop && tl.duration > 0) t = ((t % tl.duration) + tl.duration) % tl.duration;
  const palette = opts.palette || (doc.theme && doc.theme.palette) || {};
  const walk = (els) => (els || []).map((e) => {
    if (!e) return e;
    let out = e;
    if (e.anim && typeof e.anim === 'object') {
      out = { ...e };
      for (const [prop, keys] of Object.entries(e.anim)) if (Array.isArray(keys) && keys.length) { const v = trackValue(keys, t, prop, palette); out[prop === 'value' && e.bind !== undefined ? 'bind' : prop] = v; }
    }
    if (e.children) { if (out === e) out = { ...e }; out.children = walk(e.children); }
    return out;
  });
  return { ...doc, elements: walk(doc.elements) };
}
